import type { RelayClient } from "./client.ts";
import { machineIdFromUrl } from "./pairing.ts";

/**
 * Makes the global `fetch` and `WebSocket` reach machines behind a relay, so no caller has to
 * know. Other addresses go straight to the platform's own. Call it before anything captures them.
 */
export function installTunnel(client: RelayClient): void {
  const Direct = globalThis.WebSocket;
  globalThis.fetch = client.fetch;
  globalThis.WebSocket = new Proxy(Direct, {
    construct: (target, [url, protocols]: [string | URL, (string | Array<string>)?]) =>
      machineIdFromUrl(url) === null
        ? new target(url, protocols)
        : client.openSocket(String(url), protocols),
  });
}
