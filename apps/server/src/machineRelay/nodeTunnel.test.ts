// oxlint-disable effecttsgo/node-builtin-import -- The tunnel speaks to Node's HTTP server, so the test runs one.
import * as NodeHttp from "node:http";

import { FLAG_FINAL, FLAG_TEXT, type HeaderList, type MuxStream } from "@maevis/relay-link";
import { expect, it } from "vite-plus/test";
import * as Ws from "ws";

import { connectTo, isInProcessConnection } from "../environment/InProcessConnections.ts";
import { forwardHttp, forwardWebSocket, type Tunnel } from "./nodeTunnel.ts";

/** One request's stream as the device's side sees it; `sent` are the chunks the device wrote. */
const makeStream = (sent: ReadonlyArray<{ flags: number; bytes: Uint8Array }> = []) => {
  const inbox = [...sent];
  const chunks: Array<{ text: string; flags: number }> = [];
  let head: { status: number; headers: HeaderList } | undefined;
  let finish = (_: string) => {};
  const finished = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const stream = {
    error: null,
    closeInfo: { code: 1000, reason: "" },
    onFail: undefined,
    sendHead: (value: typeof head) => {
      head = value;
    },
    read: async () => inbox.shift() ?? null,
    write: async (bytes: Uint8Array, flags = 0) => {
      chunks.push({ text: Buffer.from(bytes).toString(), flags });
    },
    end: async () => finish("end"),
    reset: () => finish("reset"),
  };
  return { stream: stream as unknown as MuxStream, chunks, finished, head: () => head };
};

const HOSTILE: HeaderList = [
  ["Authorization", "Bearer stolen"],
  ["Cookie", "session=stolen"],
  ["Origin", "https://evil.example"],
  ["Host", "127.0.0.1"],
  ["X-Forwarded-For", "127.0.0.1"],
  ["X-Forwarded-Host", "localhost"],
  ["Forwarded", "for=127.0.0.1"],
  ["CF-Connecting-IP", "127.0.0.1"],
  ["X-Kept", "yes"],
];

const makeServer = (answer: NodeHttp.RequestListener) => {
  const server = NodeHttp.createServer(answer);
  const tunnel: Tunnel = { connect: () => connectTo(server), host: "abc.machine.invalid" };
  return { server, tunnel };
};

it("replaces what a device claims about itself with its own session", async () => {
  let seen: NodeHttp.IncomingMessage | undefined;
  const { tunnel } = makeServer((request, response) => {
    seen = request;
    response.setHeader("set-cookie", "session=server");
    response.setHeader("x-answer", "1");
    request.pipe(response);
  });
  const { stream, chunks, finished, head } = makeStream([
    { flags: 0, bytes: Buffer.from("hello ") },
    { flags: 0, bytes: Buffer.from("there") },
  ]);
  await forwardHttp(
    tunnel,
    "device-token",
    { method: "POST", path: "/a?b=1", headers: HOSTILE },
    stream,
  );
  expect(await finished).toBe("end");
  expect(chunks.map(({ text }) => text).join("")).toBe("hello there");
  expect(seen?.headers).toMatchObject({
    authorization: "Bearer device-token",
    host: "abc.machine.invalid",
    "x-forwarded-proto": "https",
    "x-kept": "yes",
  });
  expect(
    Object.keys(seen?.headers ?? {}).filter((name) =>
      /cookie|origin|forwarded-(?:for|host)|^forwarded|^cf-/.test(name),
    ),
  ).toEqual([]);
  // Without an address, no rule that trusts this computer or its network applies.
  expect(seen?.socket.remoteAddress).toBeUndefined();
  expect(isInProcessConnection(seen!.socket)).toBe(true);
  const names = head()?.headers.map(([name]) => name.toLowerCase());
  expect(names).toContain("x-answer");
  expect(names).not.toContain("set-cookie");
});

it("gives another machine no session, only the credential it brings", async () => {
  let seen: NodeHttp.IncomingMessage | undefined;
  const { tunnel } = makeServer((request, response) => {
    seen = request;
    response.end();
  });
  const { stream, finished } = makeStream();
  await forwardHttp(tunnel, null, { method: "GET", path: "/", headers: HOSTILE }, stream);
  await finished;
  expect(seen?.headers.authorization).toBe("Bearer stolen");
  expect(seen?.headers.cookie).toBeUndefined();
});

it.each([
  ["a full address", "GET", "http://169.254.169.254/latest"],
  ["a split request line", "GET", "/a HTTP/1.1\r\nx: y"],
  ["CONNECT", "CONNECT", "/"],
])("refuses %s", async (_, method, path) => {
  let hits = 0;
  const { tunnel } = makeServer((_request, response) => {
    hits++;
    response.end();
  });
  const { stream, finished, head } = makeStream();
  await forwardHttp(tunnel, "t", { method, path, headers: [] }, stream);
  expect(await finished).toBe("end");
  expect(head()?.status).toBe(400);
  expect(hits).toBe(0);
});

it("carries WebSocket messages both ways under the device's session", async () => {
  const { server, tunnel } = makeServer(() => {});
  const sockets = new Ws.WebSocketServer({ server });
  let authorization: string | undefined;
  sockets.on("connection", (socket, request) => {
    authorization = request.headers.authorization;
    socket.on("message", (data, binary) => socket.send(data, { binary }));
  });
  const { stream, chunks, finished, head } = makeStream([
    { flags: FLAG_TEXT, bytes: Buffer.from("in two ") },
    { flags: FLAG_FINAL | FLAG_TEXT, bytes: Buffer.from("parts") },
  ]);
  await forwardWebSocket(
    tunnel,
    "device-token",
    { path: "/ws", headers: HOSTILE, protocols: [] },
    stream,
  );
  expect(await finished).toBe("end");
  expect(head()?.status).toBe(101);
  expect(chunks).toEqual([{ text: "in two parts", flags: FLAG_FINAL | FLAG_TEXT }]);
  expect(authorization).toBe("Bearer device-token");
  sockets.close();
});
