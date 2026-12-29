import type { File as ExpoFile } from "expo-file-system";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { createRelayFiles, type FilePlatform } from "./files";

const disk = new Map<string, Uint8Array>();
const join = (parts: ReadonlyArray<string | { readonly uri: string }>) =>
  parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
class Directory {
  readonly uri: string;
  constructor(...parts: Array<string | { readonly uri: string }>) {
    this.uri = join(parts);
  }
  create() {}
  list() {
    return [];
  }
}
class File {
  uri: string;
  constructor(...parts: Array<string | { readonly uri: string }>) {
    this.uri = join(parts);
  }
  get exists() {
    return disk.has(this.uri);
  }
  get size() {
    return disk.get(this.uri)?.length ?? 0;
  }
  create() {
    disk.set(this.uri, new Uint8Array(0));
  }
  delete() {
    disk.delete(this.uri);
  }
  async move(target: { readonly uri: string }) {
    disk.set(target.uri, disk.get(this.uri)!);
    disk.delete(this.uri);
    this.uri = target.uri;
  }
  writableStream() {
    return new WritableStream<Uint8Array>({
      write: (chunk) => {
        disk.set(this.uri, new Uint8Array([...(disk.get(this.uri) ?? []), ...chunk]));
      },
    });
  }
  open() {
    let at = 0;
    return {
      readBytes: async (length: number) => disk.get(this.uri)!.slice(at, (at += length)),
      close: () => {},
    };
  }
}

const tunnel = vi.fn<typeof globalThis.fetch>();
const { localAssetUrl, uploadFileThroughRelay } = createRelayFiles({
  files: async () =>
    ({
      Directory,
      File,
      FileMode: { ReadOnly: "r" },
      Paths: { cache: "file:///cache" },
    }) as unknown as Awaited<ReturnType<FilePlatform["files"]>>,
  crypto: async () =>
    ({
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      digestStringAsync: async (_algorithm: string, text: string) => `hash-${text.length}`,
      randomUUID: () => "unique",
    }) as unknown as Awaited<ReturnType<FilePlatform["crypto"]>>,
  fetch: tunnel,
});

const origin = "https://0123456789abcdef0123456789abcdef.machine.invalid";
beforeEach(() => {
  disk.clear();
  tunnel.mockReset();
});

it("leaves addresses the phone can load itself alone", async () => {
  expect(await localAssetUrl("https://host.test/a.png")).toBe("https://host.test/a.png");
  expect(tunnel).not.toHaveBeenCalled();
});

it("downloads a relayed asset once per content key and keeps its extension", async () => {
  tunnel.mockImplementation(async () => new Response("pixels"));
  const first = await localAssetUrl(`${origin}/assets/token-1/my%20shot.png`, { key: "shot" });
  expect(first).toMatch(/^file:.*\/my_shot\.png$/);
  expect(new TextDecoder().decode(disk.get(first))).toBe("pixels");
  expect(await localAssetUrl(`${origin}/assets/token-2/my%20shot.png`, { key: "shot" })).toBe(
    first,
  );
  expect(tunnel).toHaveBeenCalledTimes(1);
});

it("keeps nothing of a download that was refused or cut off", async () => {
  tunnel.mockResolvedValueOnce(new Response("no", { status: 403 }));
  await expect(localAssetUrl(`${origin}/a.png`)).rejects.toThrow("status: 403");
  tunnel.mockResolvedValueOnce(
    new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => controller.enqueue(new Uint8Array([1])),
        pull: (controller) => controller.error(new Error("cut off")),
      }),
    ),
  );
  await expect(localAssetUrl(`${origin}/a.png`)).rejects.toThrow("cut off");
  expect([...disk.keys()]).toEqual([]);
});

it("streams an upload with its length and progress", async () => {
  const bytes = new Uint8Array(150_000).map((_, index) => index % 251);
  disk.set("file:///doc/a.bin", bytes);
  let sent: Uint8Array | null = null;
  tunnel.mockImplementation(async (_url, init) => {
    sent = new Uint8Array(await new Response(init!.body as ReadableStream).arrayBuffer());
    return new Response("", { status: 201 });
  });
  const progress: Array<number> = [];
  const result = await uploadFileThroughRelay(
    new File("file:///doc/a.bin") as unknown as ExpoFile,
    `${origin}/upload`,
    {
      headers: { "Content-Type": "image/png" },
      signal: new AbortController().signal,
      onProgress: ({ bytesSent, totalBytes }) => progress.push(bytesSent / totalBytes),
    },
  );
  expect(result.status).toBe(201);
  expect(sent).toEqual(bytes);
  expect(progress.at(-1)).toBe(1);
  expect(tunnel.mock.calls[0]![1]!.headers).toMatchObject({ "Content-Length": "150000" });
});
