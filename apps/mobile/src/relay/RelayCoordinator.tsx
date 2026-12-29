import { runAtomCommand } from "@maevis/client-runtime/state/runtime";
import { getMessages, msg } from "gt-react-native";
import { useEffect } from "react";

import * as Dialog from "../components/ui/Dialog";
import { openSettings } from "../features/settings/settings-navigation";
import { isAppActive, subscribeAppActive } from "../lib/appState";
import { rootNavigationRef, whenRootNavigationReady } from "../lib/rootNavigation";
import { appAtomRegistry } from "../state/atom-registry";
import { relayViewsAtom, syncRelays } from "../state/relayMachines";
import { relayClient } from "./client";
import { newlyWaitingDevices } from "./relayDevices";

const SYNC_EVERY_MS = 60_000;

const announced = new Set<string>();

async function sync() {
  if (!isAppActive()) return;
  const result = await runAtomCommand(appAtomRegistry, syncRelays, {}, { reportFailure: false });
  if (result._tag !== "Success") return;
  appAtomRegistry.set(relayViewsAtom, result.value);
  const [device] = newlyWaitingDevices(result.value, announced);
  if (device === undefined) return;
  const m = await getMessages();
  Dialog.alert(
    m(msg("A new device joined your relay")),
    m(msg`${{ device: device.name }} is waiting for approval in Settings → Environments.`),
    [
      { text: m(msg("Not now")), style: "cancel" },
      {
        text: m(msg({ context: "button, look at a device before deciding about it" })`Review`),
        onPress: () =>
          whenRootNavigationReady(() => openSettings(rootNavigationRef, "SettingsEnvironments")),
      },
    ],
  );
}

/** Keeps the saved machines matching the relays' device lists while the app is open. */
export function RelayCoordinator() {
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- polls relays, which are outside React, and follows the app's foreground state
  useEffect(() => {
    void sync();
    const timer = setInterval(() => void sync(), SYNC_EVERY_MS);
    const stopWatching = subscribeAppActive(() => {
      relayClient.wake();
      void sync();
    });
    const unsubscribe = relayClient.subscribe(() => void sync());
    return () => {
      clearInterval(timer);
      stopWatching();
      unsubscribe();
    };
  }, []);

  return null;
}
