import { useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { toastManager } from "../components/ui/toast";
import { syncRelays } from "../state/machineRelay";
import { useAtomCommand } from "../state/use-atom-command";
import { relayClient } from "./client";
import { syncNotifications } from "./notifications";
import { useRelayViews } from "./relayViews";

const SYNC_EVERY_MS = 60_000;

/** Keeps the saved machines matching the relays' device lists while the app is open. */
export function RelayCoordinator() {
  const m = useMessages();
  const sync = useAtomCommand(syncRelays, { reportFailure: false });
  const announced = useRef(new Set<string>());

  const run = useEffectEvent(async () => {
    if (document.visibilityState === "hidden") return;
    const result = await sync({});
    if (result._tag !== "Success") return;
    useRelayViews.setState({ views: result.value });
    void syncNotifications(result.value).catch(() => undefined);
    for (const view of result.value) {
      if (!view.approved) continue;
      for (const device of view.devices) {
        if (device.approved || announced.current.has(device.key)) continue;
        announced.current.add(device.key);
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

  const router = useRouter();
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
    const timer = setInterval(() => void run(), SYNC_EVERY_MS);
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
