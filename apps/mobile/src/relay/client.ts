import { installTunnel, RelayClient, type RelayState } from "@maevis/relay-link";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

import { whenProtectedDataAvailable } from "../lib/protectedData";
import { directWebSocket } from "../native/nativeWebSocket";
import { makeTunnelResponse } from "./tunnelResponse";

const STORAGE_KEY = "maevis.relay-device.v1";

// Hermes has no `crypto`; the link's keys and nonces need its random numbers.
if (typeof globalThis.crypto?.getRandomValues !== "function") {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: Object.assign(globalThis.crypto ?? {}, {
      getRandomValues: Crypto.getRandomValues,
      randomUUID: Crypto.randomUUID,
    }),
  });
}

/** This phone's identity on relays, and its connections through them. */
export const relayClient = new RelayClient({
  store: {
    load: async () => {
      // A locked keychain must not read as "no identity yet", which would replace it.
      await whenProtectedDataAvailable();
      const stored = await SecureStore.getItemAsync(STORAGE_KEY);
      return stored === null ? null : (JSON.parse(stored) as RelayState);
    },
    save: (state) => SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(state)),
  },
  fetch: globalThis.fetch.bind(globalThis),
  WebSocket: directWebSocket,
  now: () => Date.now(),
  makeResponse: makeTunnelResponse,
});

installTunnel(relayClient);
