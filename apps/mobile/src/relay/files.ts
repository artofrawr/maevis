import { machineIdFromUrl } from "@maevis/relay-link";
import type { File as ExpoFile } from "expo-file-system";

/** The native modules this uses, loaded on first need. */
export interface FilePlatform {
  readonly files: () => Promise<
    Pick<typeof import("expo-file-system"), "Directory" | "File" | "FileMode" | "Paths">
  >;
  readonly crypto: () => Promise<
    Pick<typeof import("expo-crypto"), "CryptoDigestAlgorithm" | "digestStringAsync" | "randomUUID">
  >;
  readonly fetch: typeof globalThis.fetch;
}

const CACHE_DIRECTORY = "relay-assets";
const DAY_MS = 24 * 60 * 60_000;
const UPLOAD_CHUNK_BYTES = 64 * 1024;

/** Keeps the extension, which native viewers go by. */
function assetFileName(url: string): string {
  const segment = new URL(url).pathname.split("/").at(-1) ?? "";
  let name = segment;
  try {
    name = decodeURIComponent(segment);
  } catch {
    // Not percent-encoded text; use it as it is.
  }
  const safe = name.replaceAll(/[^\w.-]+/g, "_").slice(-80);
  return /\w/.test(safe) ? safe : "file";
}

export function createRelayFiles(platform: FilePlatform) {
  let pruned = false;

  /**
   * Saves `url` to `file`. Native downloads know nothing of the relay, so what a machine behind one
   * serves comes through its channel instead.
   */
  async function downloadFile(
    url: string,
    file: ExpoFile,
    options: { readonly signal: AbortSignal | undefined; readonly idempotent?: boolean },
  ): Promise<ExpoFile> {
    const { signal, ...rest } = options;
    if (machineIdFromUrl(url) === null) {
      const { File } = await platform.files();
      if (!url.startsWith("file:")) {
        return await File.downloadFileAsync(url, file, { ...rest, ...(signal ? { signal } : {}) });
      }
      await new File(url).copy(file);
      return file;
    }
    const response = await platform.fetch(url, signal ? { signal } : {});
    if (!response.ok) {
      await response.body?.cancel();
      // `isFileResponseMismatch` knows this wording from the native downloader.
      throw new Error(`The response has status: ${response.status}`);
    }
    if (!file.exists) file.create();
    await response.body?.pipeTo(file.writableStream(), signal ? { signal } : {});
    return file;
  }

  /**
   * An address native views can load: a machine's file behind a relay is downloaded to the cache
   * first, and every other URL is returned as it is. `key` names the content, so a freshly signed
   * URL for the same file reuses the download.
   */
  async function localAssetUrl(
    url: string,
    options: { readonly signal?: AbortSignal; readonly key?: string } = {},
  ): Promise<string> {
    if (machineIdFromUrl(url) === null) return url;
    const [{ Directory, File, Paths }, Crypto] = await Promise.all([
      platform.files(),
      platform.crypto(),
    ]);
    const cache = new Directory(Paths.cache, CACHE_DIRECTORY);
    const today = Math.floor(Date.now() / DAY_MS);
    if (!pruned) {
      pruned = true;
      cache.create({ idempotent: true, intermediates: true });
      for (const entry of cache.list()) {
        if (entry instanceof Directory && Number(entry.name) < today - 1) entry.delete();
      }
    }
    const hash = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      options.key ?? url,
    );
    const name = assetFileName(url);
    for (const day of [today, today - 1]) {
      const cached = new File(cache, String(day), hash, name);
      if (cached.exists) return cached.uri;
    }
    const directory = new Directory(cache, String(today), hash);
    directory.create({ idempotent: true, intermediates: true });
    // Downloaded under its own name and then renamed, so a cut-off download is never served.
    const partialName = `${Crypto.randomUUID()}.part`;
    const partial = new File(directory, partialName);
    try {
      await downloadFile(url, partial, { signal: options.signal });
      const done = new File(directory, name);
      if (done.exists) return done.uri;
      await partial.move(done);
      return done.uri;
    } finally {
      const leftover = new File(directory, partialName);
      if (leftover.exists) leftover.delete();
    }
  }

  /** Sends a file's bytes to a machine behind a relay, where native uploads cannot reach. */
  async function uploadFileThroughRelay(
    file: ExpoFile,
    url: string,
    options: {
      readonly headers: Readonly<Record<string, string>>;
      readonly signal: AbortSignal;
      readonly onProgress: (progress: {
        readonly bytesSent: number;
        readonly totalBytes: number;
      }) => void;
    },
  ): Promise<{ readonly status: number }> {
    const { FileMode } = await platform.files();
    const totalBytes = file.size;
    const handle = file.open(FileMode.ReadOnly);
    let bytesSent = 0;
    try {
      const response = await platform.fetch(url, {
        method: "POST",
        headers: { ...options.headers, "Content-Length": String(totalBytes) },
        signal: options.signal,
        body: new ReadableStream<Uint8Array<ArrayBuffer>>(
          {
            pull: async (controller) => {
              const chunk = await handle.readBytes(UPLOAD_CHUNK_BYTES);
              if (chunk.length === 0) {
                controller.close();
                return;
              }
              controller.enqueue(chunk);
              bytesSent += chunk.length;
              options.onProgress({ bytesSent, totalBytes });
            },
          },
          { highWaterMark: 0 },
        ),
      });
      await response.body?.cancel();
      return { status: response.status };
    } finally {
      handle.close();
    }
  }

  return { downloadFile, localAssetUrl, uploadFileThroughRelay };
}

export const { downloadFile, localAssetUrl, uploadFileThroughRelay } = createRelayFiles({
  files: () => import("expo-file-system"),
  crypto: () => import("expo-crypto"),
  // Read at call time: the tunnel replaces the global one at startup.
  fetch: (input, init) => globalThis.fetch(input, init),
});
