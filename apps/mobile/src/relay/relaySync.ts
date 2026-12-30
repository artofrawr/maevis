import { relaySetupStateAtom } from "@maevis/client-runtime/state/relay-setup";
import { runAtomCommand } from "@maevis/client-runtime/state/runtime";
import { useFocusEffect } from "@react-navigation/native";
import { getMessages, msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { openSettings } from "../features/settings/settings-navigation";
import { isAppActive } from "../lib/appState";
import { rootNavigationRef, whenRootNavigationReady } from "../lib/rootNavigation";
import { appAtomRegistry } from "../state/atom-registry";
import { relaySetup } from "../state/relaySetup";
import { newlyWaitingDevices } from "./relayDevices";

const SYNC_EVERY_MS = 60_000;
/** Until this device is approved, which the user is waiting for. */
const SYNC_WAITING_EVERY_MS = 15_000;
const SYNC_WATCHED_EVERY_MS = 5_000;

const announced = new Set<string>();
let watching = 0;
let lastSyncAt = 0;

/** Asks the relays what changed, and tells the user about a device that waits for approval. */
export async function syncRelays(): Promise<void> {
  if (!isAppActive()) return;
  lastSyncAt = Date.now();
  const result = await runAtomCommand(
    appAtomRegistry,
    relaySetup.sync,
    {},
    { reportFailure: false },
  );
  if (result._tag !== "Success") return;
  const [device] = newlyWaitingDevices(result.value, announced);
  // A screen that lists the devices already shows it.
  if (device === undefined || watching > 0) return;
  const m = await getMessages();
  Dialog.alert(
    m(msg("A new device joined your relay")),
    m(msg`${{ device: device.name }} is waiting for your approval.`),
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

/** Starts the background check; it runs more often while this device waits for approval. */
export function startRelaySync(): () => void {
  void syncRelays();
  const timer = setInterval(() => {
    const waiting = appAtomRegistry.get(relaySetupStateAtom)?.kind === "waiting";
    const every = waiting ? SYNC_WAITING_EVERY_MS : SYNC_EVERY_MS;
    if (Date.now() - lastSyncAt >= every) void syncRelays();
  }, SYNC_WATCHED_EVERY_MS);
  return () => clearInterval(timer);
}

function watchRelays(): () => void {
  watching++;
  void syncRelays();
  const timer = setInterval(() => void syncRelays(), SYNC_WATCHED_EVERY_MS);
  return () => {
    watching--;
    clearInterval(timer);
  };
}

/** Keeps the relay's computers and devices current while the calling screen is in front. */
export function useWatchRelays(): void {
  useFocusEffect(watchRelays);
}
