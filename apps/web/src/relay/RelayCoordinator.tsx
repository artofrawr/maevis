import { relaySetupStateAtom } from "@maevis/client-runtime/state/relay-setup";
import { useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { relaySetup } from "../state/machineRelay";
import { useAtomCommand } from "../state/use-atom-command";
import { relayClient } from "./client";
import { syncNotifications } from "./notifications";

const SYNC_EVERY_MS = 60_000;
/** Until this device is approved, which the user is waiting for. */
const SYNC_WAITING_EVERY_MS = 15_000;
const SYNC_WATCHED_EVERY_MS = 5_000;

/** Keeps the saved computers matching the relays' device lists while the app is open. */
export function RelayCoordinator() {
  const m = useMessages();
  const router = useRouter();
  const sync = useAtomCommand(relaySetup.sync, { reportFailure: false });
  const announced = useRef(new Set<string>());
  const lastRunAt = useRef(0);

  const run = useEffectEvent(async () => {
    if (document.visibilityState === "hidden") return;
    lastRunAt.current = Date.now();
    const result = await sync({});
    if (result._tag !== "Success") return;
    void syncNotifications(result.value).catch(() => undefined);
    for (const view of result.value) {
      if (!view.approved) continue;
      for (const device of view.devices) {
        if (device.approved || announced.current.has(device.key)) continue;
        announced.current.add(device.key);
        // The page that lists the devices already shows it.
        if (router.state.location.pathname === "/settings/connections") continue;
        toastManager.add({
          type: "info",
          title: m(msg("A new device joined your relay")),
          description: m(
            msg`${{ device: device.name }} is waiting for approval in Settings → Environments.`,
          ),
        });
      }
    }
  });
  const runWhenDue = useEffectEvent(() => {
    const waiting = appAtomRegistry.get(relaySetupStateAtom)?.kind === "waiting";
    const every = waiting ? SYNC_WAITING_EVERY_MS : SYNC_EVERY_MS;
    if (Date.now() - lastRunAt.current >= every) void run();
  });

  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- the service worker reports a tapped notification
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const open = ({ data }: MessageEvent<{ readonly type?: string; readonly path?: string }>) => {
      if (data?.type === "maevis-open" && data.path?.startsWith("/")) {
        router.history.push(data.path);
      }
    };
    navigator.serviceWorker.addEventListener("message", open);
    return () => navigator.serviceWorker.removeEventListener("message", open);
  }, [router]);

  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- polls relays, which are outside React, and follows page visibility
  useEffect(() => {
    void run();
    const timer = setInterval(() => runWhenDue(), SYNC_WAITING_EVERY_MS);
    const onVisible = () => void run();
    document.addEventListener("visibilitychange", onVisible);
    const unsubscribe = relayClient.subscribe(() => void run());
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
  }, []);

  return null;
}

/** Keeps the relay's computers and devices current while the calling page is on screen. */
export function useWatchRelays(): void {
  const sync = useAtomCommand(relaySetup.sync, { reportFailure: false });
  const look = useEffectEvent(() => {
    if (document.visibilityState !== "hidden") void sync({});
  });
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- polls relays, which are outside React, while the page shows them
  useEffect(() => {
    look();
    const timer = setInterval(() => look(), SYNC_WATCHED_EVERY_MS);
    return () => clearInterval(timer);
  }, []);
}
