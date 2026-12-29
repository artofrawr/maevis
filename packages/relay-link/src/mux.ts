// oxlint-disable effecttsgo/extends-native-error -- Callers outside Effect catch these as ordinary errors.
// Carries many HTTP requests and WebSockets over one encrypted channel. Each
// stream has its own flow-control window, so a large download can't fill
// memory on either side or hold up a terminal.

import { concat, text, utf8 } from "./bytes.ts";
import { MAX_PLAINTEXT, type Session } from "./noise.ts";

const T = {
  Http: 1,
  Ws: 2,
  Head: 3,
  Data: 4,
  End: 5,
  Reset: 6,
  Window: 7,
  Roster: 8,
  Ping: 9,
  Pong: 10,
} as const;

/** Flags on a Data frame; only WebSocket streams use them. */
export const FLAG_TEXT = 1;
export const FLAG_FINAL = 2;

const HEADER = 5;
const CHUNK = 32 * 1024;
export const WINDOW = 1024 * 1024;
const MAX_STREAMS = 1024;

export type HeaderList = ReadonlyArray<readonly [string, string]>;

export interface HttpOpen {
  readonly method: string;
  /** Path and query. */
  readonly path: string;
  readonly headers: HeaderList;
}

export interface WsOpen {
  readonly path: string;
  readonly headers: HeaderList;
  readonly protocols: ReadonlyArray<string>;
}

export interface Head {
  readonly status: number;
  readonly headers: HeaderList;
  /** The WebSocket subprotocol the machine chose. */
  readonly protocol?: string;
}

export interface Chunk {
  readonly flags: number;
  readonly bytes: Uint8Array;
}

export interface CloseInfo {
  readonly code: number;
  readonly reason: string;
}

export class LinkError extends Error {
  override readonly name = "LinkError";
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** One request or WebSocket. */
export class MuxStream {
  readonly id: number;
  private readonly mux: Mux;
  private credit = WINDOW;
  private granted = WINDOW;
  private consumed = 0;
  private readonly inbox: Array<Chunk> = [];
  private inboundEnd: { readonly close: CloseInfo | null } | null = null;
  private outboundEnded = false;
  private failure: LinkError | null = null;
  private readonly wakers = new Set<() => void>();
  private writing: Promise<void> = Promise.resolve();
  /** Called once, when the stream fails or the other side abandons it. */
  onFail: ((error: LinkError) => void) | null = null;
  readonly head: Promise<Head>;
  private resolveHead!: (head: Head) => void;
  private rejectHead!: (error: LinkError) => void;

  constructor(mux: Mux, id: number) {
    this.mux = mux;
    this.id = id;
    this.head = new Promise((resolve, reject) => {
      this.resolveHead = resolve;
      this.rejectHead = reject;
    });
    this.head.catch(() => {});
  }

  get error(): LinkError | null {
    return this.failure;
  }

  private wake() {
    const wakers = [...this.wakers];
    this.wakers.clear();
    for (const waker of wakers) waker();
  }

  private wait(): Promise<void> {
    return new Promise((resolve) => this.wakers.add(resolve));
  }

  sendHead(head: Head) {
    if (this.failure === null) this.mux.sendJson(T.Head, this.id, head);
  }

  /** Resolves once the bytes are handed over, which waits while the reader is behind. */
  write(bytes: Uint8Array, flags = 0): Promise<void> {
    const next = this.writing.then(() => this.writeNow(bytes, flags));
    this.writing = next.catch(() => {});
    return next;
  }

  private async writeNow(bytes: Uint8Array, flags: number): Promise<void> {
    let at = 0;
    do {
      while (this.failure === null && this.credit <= 0) await this.wait();
      if (this.failure !== null) throw this.failure;
      if (this.outboundEnded) throw new LinkError("ended", "stream already ended");
      const size = Math.min(CHUNK, this.credit, bytes.length - at);
      const last = at + size >= bytes.length;
      this.credit -= size;
      this.mux.send(
        T.Data,
        this.id,
        concat(Uint8Array.of(last ? flags : flags & ~FLAG_FINAL), bytes.subarray(at, at + size)),
      );
      at += size;
    } while (at < bytes.length);
  }

  /** Ends this side after everything already written. */
  end(close: CloseInfo | null = null): Promise<void> {
    const next = this.writing.then(() => {
      if (this.failure !== null || this.outboundEnded) return;
      this.outboundEnded = true;
      if (close === null) this.mux.send(T.End, this.id, new Uint8Array(0));
      else this.mux.sendJson(T.End, this.id, close);
      this.settle();
    });
    this.writing = next;
    return next;
  }

  reset(reason: string) {
    if (this.failure !== null) return;
    if (!(this.outboundEnded && this.inboundEnd !== null)) {
      this.mux.send(T.Reset, this.id, utf8(reason.slice(0, 200)));
    }
    this.fail(new LinkError("reset", reason));
  }

  /** The next chunk, or null at the end. Reading is what lets the sender continue. */
  async read(): Promise<Chunk | null> {
    for (;;) {
      const chunk = this.inbox.shift();
      if (chunk !== undefined) {
        this.consumed += chunk.bytes.length;
        if (this.consumed >= WINDOW / 4 && this.inboundEnd === null && this.failure === null) {
          const grant = new Uint8Array(4);
          new DataView(grant.buffer).setUint32(0, this.consumed);
          this.granted += this.consumed;
          this.consumed = 0;
          this.mux.send(T.Window, this.id, grant);
        }
        return chunk;
      }
      if (this.failure !== null) throw this.failure;
      if (this.inboundEnd !== null) return null;
      await this.wait();
    }
  }

  /** How the other side closed, once `read` has returned null. */
  get closeInfo(): CloseInfo | null {
    return this.inboundEnd?.close ?? null;
  }

  receive(type: number, payload: Uint8Array) {
    switch (type) {
      case T.Head:
        this.resolveHead(JSON.parse(text(payload)) as Head);
        return;
      case T.Data: {
        if (payload.length < 1 || this.inboundEnd !== null) {
          throw new LinkError("protocol", "unexpected data");
        }
        this.granted -= payload.length - 1;
        if (this.granted < 0) throw new LinkError("protocol", "flow control exceeded");
        this.inbox.push({ flags: payload[0]!, bytes: payload.subarray(1) });
        break;
      }
      case T.End:
        this.inboundEnd = {
          close: payload.length === 0 ? null : (JSON.parse(text(payload)) as CloseInfo),
        };
        this.settle();
        break;
      case T.Reset:
        this.fail(new LinkError("reset", text(payload) || "the other side gave up"));
        return;
      case T.Window:
        this.credit += new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(
          0,
        );
        break;
      default:
        throw new LinkError("protocol", "unknown frame");
    }
    this.wake();
  }

  private settle() {
    if (this.outboundEnded && this.inboundEnd !== null) this.mux.forget(this.id);
  }

  fail(error: LinkError) {
    if (this.failure !== null) return;
    this.failure = error;
    this.inbox.length = 0;
    this.mux.forget(this.id);
    this.rejectHead(error);
    this.wake();
    this.onFail?.(error);
  }
}

export interface MuxHandlers {
  /** Sends one sealed message to the peer. */
  readonly send: (message: Uint8Array) => void;
  readonly onHttp?: (open: HttpOpen, stream: MuxStream) => void;
  readonly onWs?: (open: WsOpen, stream: MuxStream) => void;
  readonly onRoster?: (payload: unknown) => void;
  readonly onClosed?: (error: LinkError) => void;
}

export class Mux {
  private readonly session: Session;
  private readonly handlers: MuxHandlers;
  private readonly streams = new Map<number, MuxStream>();
  private nextId = 1;
  private lastRemoteId = 0;
  private dead: LinkError | null = null;
  private pongs: Array<() => void> = [];

  constructor(session: Session, handlers: MuxHandlers) {
    this.session = session;
    this.handlers = handlers;
  }

  get size(): number {
    return this.streams.size;
  }

  get closed(): LinkError | null {
    return this.dead;
  }

  openHttp(open: HttpOpen): MuxStream {
    return this.open(T.Http, open);
  }

  openWs(open: WsOpen): MuxStream {
    return this.open(T.Ws, open);
  }

  private open(type: number, payload: HttpOpen | WsOpen): MuxStream {
    if (this.dead !== null) throw this.dead;
    const stream = new MuxStream(this, this.nextId++);
    this.streams.set(stream.id, stream);
    try {
      this.sendJson(type, stream.id, payload);
    } catch (error) {
      this.streams.delete(stream.id);
      throw error;
    }
    return stream;
  }

  sendRoster(payload: unknown) {
    this.sendJson(T.Roster, 0, payload);
  }

  /** Resolves when the peer answers, which proves the whole path works. */
  ping(): Promise<void> {
    return new Promise((resolve) => {
      this.pongs.push(resolve);
      this.send(T.Ping, 0, new Uint8Array(0));
    });
  }

  sendJson(type: number, id: number, value: unknown) {
    this.send(type, id, utf8(JSON.stringify(value)));
  }

  send(type: number, id: number, payload: Uint8Array) {
    if (this.dead !== null) return;
    if (payload.length + HEADER > MAX_PLAINTEXT) {
      throw new LinkError("too-large", "headers are too large");
    }
    const frame = new Uint8Array(HEADER + payload.length);
    frame[0] = type;
    new DataView(frame.buffer).setUint32(1, id);
    frame.set(payload, HEADER);
    this.handlers.send(this.session.seal(frame));
  }

  /** Feeds one sealed message from the peer. Any violation ends the whole link. */
  receive(message: Uint8Array) {
    if (this.dead !== null) return;
    try {
      this.dispatch(this.session.open(message));
    } catch (error) {
      this.close(
        error instanceof LinkError
          ? error
          : new LinkError("protocol", "a message failed its integrity check"),
      );
    }
  }

  private dispatch(frame: Uint8Array) {
    if (frame.length < HEADER) throw new LinkError("protocol", "short frame");
    const type = frame[0]!;
    const id = new DataView(frame.buffer, frame.byteOffset, frame.length).getUint32(1);
    const payload = frame.subarray(HEADER);
    switch (type) {
      case T.Ping:
        this.send(T.Pong, 0, new Uint8Array(0));
        return;
      case T.Pong:
        this.pongs.shift()?.();
        return;
      case T.Roster:
        this.handlers.onRoster?.(JSON.parse(text(payload)));
        return;
      case T.Http:
      case T.Ws: {
        const accept = type === T.Http ? this.handlers.onHttp : this.handlers.onWs;
        if (accept === undefined || id <= this.lastRemoteId) {
          throw new LinkError("protocol", "unexpected open");
        }
        this.lastRemoteId = id;
        const stream = new MuxStream(this, id);
        this.streams.set(id, stream);
        if (this.streams.size > MAX_STREAMS) {
          stream.reset("too many requests at once");
          return;
        }
        (accept as (open: unknown, stream: MuxStream) => void)(JSON.parse(text(payload)), stream);
        return;
      }
      default:
        // Frames for a stream this side already dropped are expected; ignore them.
        this.streams.get(id)?.receive(type, payload);
    }
  }

  forget(id: number) {
    this.streams.delete(id);
  }

  close(error: LinkError) {
    if (this.dead !== null) return;
    this.dead = error;
    for (const stream of this.streams.values()) stream.fail(error);
    this.pongs = [];
    this.handlers.onClosed?.(error);
  }
}
