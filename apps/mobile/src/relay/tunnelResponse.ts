import type { RelayClientOptions } from "@maevis/relay-link";

type MakeResponse = NonNullable<RelayClientOptions["makeResponse"]>;
type Body = ReadableStream<Uint8Array<ArrayBuffer>>;

/** React Native's `Response` cannot take a stream, so relayed answers use this one. */
class TunnelResponse {
  readonly status: number;
  readonly statusText = "";
  readonly headers: Headers;
  readonly url: string;
  readonly redirected = false;
  readonly type = "default";
  private stream: Body | null;
  private used = false;

  constructor(stream: Body | null, init: Parameters<MakeResponse>[1]) {
    this.stream = stream;
    this.status = init.status;
    this.headers = new Headers();
    for (const [name, value] of init.headers) this.headers.append(name, value);
    this.url = init.url;
  }

  get ok() {
    return this.status >= 200 && this.status < 300;
  }

  get body() {
    return this.stream;
  }

  get bodyUsed() {
    return this.used || this.stream?.locked === true;
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    if (this.bodyUsed) throw new TypeError("The response body was already read.");
    this.used = true;
    if (this.stream === null) return new Uint8Array(0);
    const reader = this.stream.getReader();
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      all.set(chunk, at);
      at += chunk.length;
    }
    return all;
  }

  async arrayBuffer() {
    return (await this.bytes()).buffer;
  }

  async text() {
    return new TextDecoder().decode(await this.bytes());
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  async blob() {
    return new Blob([await this.arrayBuffer()], { type: this.headers.get("content-type") ?? "" });
  }

  clone() {
    if (this.bodyUsed) throw new TypeError("The response body was already read.");
    const init = { status: this.status, headers: Array.from(this.headers), url: this.url };
    if (this.stream === null) return new TunnelResponse(null, init);
    const [mine, theirs] = this.stream.tee();
    this.stream = mine;
    return new TunnelResponse(theirs, init);
  }
}

export const makeTunnelResponse: MakeResponse = (body, init) =>
  new TunnelResponse(body as Body | null, init) as unknown as Response;
