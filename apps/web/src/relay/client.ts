import { installTunnel, RelayClient, type RelayState } from "@maevis/relay-link";

const STORAGE_KEY = "maevis:relay-device:v1";

const directFetch = globalThis.fetch.bind(globalThis);

/** This browser's or desktop app's identity on relays, and its connections through them. */
export const relayClient = new RelayClient({
  store: {
    load: async () => {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      return stored === null ? null : (JSON.parse(stored) as RelayState);
    },
    save: async (state) => window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)),
  },
  fetch: directFetch,
  WebSocket: globalThis.WebSocket,
  now: () => Date.now(),
});

installTunnel(relayClient);

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) relayClient.reload();
  });
}

interface WorkerRequest {
  readonly type: "maevis-relay-fetch";
  readonly url: string;
  readonly method: string;
  readonly headers: Array<[string, string]>;
  readonly body: ArrayBuffer | null;
}

async function answerWorker(request: WorkerRequest, port: MessagePort) {
  const abort = new AbortController();
  try {
    const response = await relayClient.fetch(request.url, {
      method: request.method,
      headers: request.headers,
      ...(request.body === null ? {} : { body: request.body }),
      signal: abort.signal,
    });
    const reader = response.body?.getReader() ?? null;
    port.onmessage = ({ data }) => {
      if (data === "cancel") {
        abort.abort();
        return;
      }
      void reader?.read().then(
        ({ done, value }) => {
          if (done) port.postMessage({ type: "end" });
          else port.postMessage({ type: "chunk", bytes: value });
        },
        () => port.postMessage({ type: "error" }),
      );
    };
    port.postMessage({
      type: "head",
      status: response.status,
      headers: [...response.headers],
      empty: reader === null,
    });
  } catch {
    port.postMessage({ type: "error" });
  }
}

// Only a secure context has service workers; over plain http to another machine, images from
// relayed machines stay blank and everything else works.
if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    const request = event.data as WorkerRequest | null;
    const port = event.ports[0];
    if (request?.type === "maevis-relay-fetch" && port !== undefined) {
      void answerWorker(request, port);
    }
  });
  void navigator.serviceWorker.register("/relay-worker.js").catch(() => undefined);
}
