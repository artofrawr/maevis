// oxlint-disable effecttsgo/node-builtin-import -- Requests run over a custom connection, which only Node's client supports.
// Hands requests from the relay's encrypted channels to this server's own HTTP stack.
import * as NodeHttp from "node:http";
import type * as NodeStream from "node:stream";

import {
  FLAG_FINAL,
  FLAG_TEXT,
  type HeaderList,
  type HttpOpen,
  type MuxStream,
  type WsOpen,
} from "@maevis/relay-link";
import * as Ws from "ws";

export interface Tunnel {
  readonly connect: () => NodeStream.Duplex;
  /** The machine's address inside the app, without a scheme. */
  readonly host: string;
}

/** From another machine, which has no session here: this server judges the credential it brings. */
export type SessionToken = string | null;

/**
 * Set or judged by this side. The device proved who it is in the handshake, so a credential,
 * cookie or claimed address it sends is dropped. Bodies stay unencoded because the device's
 * `fetch` stand-in does not decode them.
 */
const DROPPED_REQUEST_HEADERS =
  /^(?:host|connection|upgrade|keep-alive|proxy-.*|te|trailer|transfer-encoding|expect|authorization|dpop|cookie|origin|referer|forwarded|x-forwarded-.*|x-real-ip|cf-.*|accept-encoding|sec-websocket-.*)$/i;
const DROPPED_RESPONSE_HEADERS =
  /^(?:connection|keep-alive|transfer-encoding|upgrade|set-cookie|strict-transport-security)$/i;

const requestHeaders = (tunnel: Tunnel, token: SessionToken, headers: HeaderList) => {
  const out: Record<string, string> = {};
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (!DROPPED_REQUEST_HEADERS.test(key) || (token === null && key === "authorization")) {
      out[key] = value;
    }
  }
  out.host = tunnel.host;
  out["x-forwarded-proto"] = "https";
  if (token !== null) out.authorization = `Bearer ${token}`;
  return out;
};

const responseHeaders = (raw: ReadonlyArray<string>): HeaderList => {
  const out: Array<[string, string]> = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (!DROPPED_RESPONSE_HEADERS.test(raw[i]!)) out.push([raw[i]!, raw[i + 1]!]);
  }
  return out;
};

/** A path, never a full URL, so a request can only be for this server. */
const isPath = (path: unknown): path is string =>
  typeof path === "string" && path.startsWith("/") && !/[\s\p{Cc}]/u.test(path);

const refuse = (stream: MuxStream, status: number) => {
  stream.sendHead({ status, headers: [] });
  void stream.end();
};

export async function forwardHttp(
  tunnel: Tunnel,
  token: SessionToken,
  open: HttpOpen,
  stream: MuxStream,
): Promise<void> {
  if (!isPath(open.path) || !/^[A-Z]+$/.test(open.method) || open.method === "CONNECT") {
    refuse(stream, 400);
    return;
  }
  const request = NodeHttp.request({
    createConnection: () => tunnel.connect(),
    method: open.method,
    path: open.path,
    headers: requestHeaders(tunnel, token, open.headers),
  });
  stream.onFail = () => request.destroy();
  if (stream.error !== null) request.destroy();
  request.on("error", () => stream.reset("the machine could not answer"));
  request.on("response", (response) => {
    void (async () => {
      try {
        stream.sendHead({
          status: response.statusCode ?? 502,
          headers: responseHeaders(response.rawHeaders),
        });
        for await (const chunk of response) await stream.write(chunk as Uint8Array);
        await stream.end();
      } catch {
        response.destroy();
        stream.reset("the answer was cut short");
      }
    })();
  });
  try {
    for (let chunk = await stream.read(); chunk !== null; chunk = await stream.read()) {
      if (!request.write(chunk.bytes)) {
        await new Promise<void>((resolve) => {
          const done = () => {
            request.off("drain", done);
            request.off("close", done);
            resolve();
          };
          request.on("drain", done);
          request.on("close", done);
        });
      }
    }
    request.end();
  } catch {
    request.destroy();
  }
}

// Unread bytes from this server before it is asked to wait for the device.
const SOCKET_HIGH_WATER = 4 * 1024 * 1024;

export async function forwardWebSocket(
  tunnel: Tunnel,
  token: SessionToken,
  open: WsOpen,
  stream: MuxStream,
): Promise<void> {
  if (!isPath(open.path) || !Array.isArray(open.protocols)) {
    refuse(stream, 400);
    return;
  }
  let socket: Ws.WebSocket;
  try {
    socket = new Ws.WebSocket(`ws://${tunnel.host}${open.path}`, [...open.protocols], {
      createConnection: (() => tunnel.connect()) as never,
      perMessageDeflate: false,
      headers: requestHeaders(tunnel, token, open.headers),
    });
  } catch {
    refuse(stream, 400);
    return;
  }
  stream.onFail = () => socket.terminate();
  if (stream.error !== null) socket.terminate();
  let waiting = 0;
  const opened = new Promise<boolean>((resolve) => {
    socket.once("open", () => {
      stream.sendHead({ status: 101, headers: [], protocol: socket.protocol });
      resolve(true);
    });
    socket.once("unexpected-response", (request, response) => {
      request.destroy();
      refuse(stream, response.statusCode ?? 502);
      resolve(false);
    });
    socket.once("close", () => resolve(false));
  });
  socket.on("error", () => {});
  socket.on("message", (data: Buffer, isBinary) => {
    waiting += data.length;
    if (waiting > SOCKET_HIGH_WATER) socket.pause();
    const settled = () => {
      waiting -= data.length;
      if (waiting <= SOCKET_HIGH_WATER / 2 && socket.isPaused) socket.resume();
    };
    void stream.write(data, isBinary ? FLAG_FINAL : FLAG_FINAL | FLAG_TEXT).then(settled, settled);
  });
  socket.once("close", (code, reason) => void stream.end({ code, reason: reason.toString() }));
  if (!(await opened)) return;
  try {
    let parts: Array<Uint8Array> = [];
    for (let chunk = await stream.read(); chunk !== null; chunk = await stream.read()) {
      parts.push(chunk.bytes);
      if ((chunk.flags & FLAG_FINAL) === 0) continue;
      const message = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
      parts = [];
      const binary = (chunk.flags & FLAG_TEXT) === 0;
      await new Promise<void>((resolve) => socket.send(message, { binary }, () => resolve()));
    }
    const close = stream.closeInfo;
    const sendable =
      close !== null &&
      (close.code === 1000 || (close.code >= 3000 && close.code <= 4999)) &&
      Buffer.byteLength(close.reason) <= 123;
    if (sendable) socket.close(close.code, close.reason);
    else socket.close();
  } catch {
    socket.terminate();
  }
}
