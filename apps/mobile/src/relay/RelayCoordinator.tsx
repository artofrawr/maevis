import { useEffect } from "react";

import { subscribeAppActive } from "../lib/appState";
import { relayClient } from "./client";
import { startRelaySync, syncRelays } from "./relaySync";

/** Keeps the saved computers matching the relays' lists while the app is open. */
export function RelayCoordinator() {
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- polls relays, which are outside React, and follows the app's foreground state
  useEffect(() => {
    const stopSync = startRelaySync();
    const stopWatching = subscribeAppActive(() => {
      relayClient.wake();
      void syncRelays();
    });
    const unsubscribe = relayClient.subscribe(() => void syncRelays());
    return () => {
      stopSync();
      stopWatching();
      unsubscribe();
    };
  }, []);

  return null;
}
