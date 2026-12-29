import type { MachineRelayNotificationsInput } from "@maevis/contracts/environmentHttp";
import { machineOrigin, type RelayView } from "@maevis/relay-link";
import { create } from "zustand";

import { isRelayHostedOrigin } from "~/pageOrigin";
import { relayClient } from "./client";

const STORAGE_KEY = "maevis:device-notifications:v1";

/** What this browser asked its machines for. `null` when it wants no notifications. */
export interface NotificationChoice {
  readonly completions: boolean;
  readonly quietHours: { readonly start: string; readonly end: string } | null;
}

function stored(): NotificationChoice | null {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as NotificationChoice | null;
  } catch {
    return null;
  }
}

export const useNotificationChoice = create<{ readonly choice: NotificationChoice | null }>(() => ({
  choice: typeof localStorage === "undefined" ? null : stored(),
}));

/**
 * A browser subscribes to one key, so only the relay that serves this page can notify it.
 * "install" is an iPhone or iPad, which allows it only from the Home Screen.
 */
export function notificationSupport(): "supported" | "install" | "none" {
  if (!isRelayHostedOrigin() || !("serviceWorker" in navigator)) return "none";
  if ("PushManager" in window) return "supported";
  return "standalone" in navigator && navigator.standalone !== true ? "install" : "none";
}

async function subscription(): Promise<PushSubscription> {
  const registration = await navigator.serviceWorker.ready;
  const key = await relayClient.pushKey(location.origin);
  const current = await registration.pushManager.getSubscription();
  const currentKey = current?.options.applicationServerKey;
  const wanted = Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
    char.charCodeAt(0),
  );
  if (current !== null) {
    const same =
      currentKey != null &&
      new Uint8Array(currentKey).every((byte, index) => byte === wanted[index]);
    if (same) return current;
    await current.unsubscribe();
  }
  return await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: wanted,
  });
}

async function tell(machineId: string, input: MachineRelayNotificationsInput | null) {
  const response = await relayClient.fetch(`${machineOrigin(machineId)}/api/relay/notifications`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ subscription: input }),
  });
  if (!response.ok) throw new Error(`The machine answered ${response.status}.`);
}

// Machines keep what they were told, so each page load says it once.
const informed = new Map<string, string>();

/** Tells every reachable machine what this browser wants. Machines that are off hear it later. */
export async function syncNotifications(views: ReadonlyArray<RelayView>): Promise<void> {
  const { choice } = useNotificationChoice.getState();
  if (choice === null || notificationSupport() !== "supported") return;
  if (Notification.permission !== "granted") return;
  const { endpoint, keys } = (await subscription()).toJSON();
  if (endpoint === undefined || keys?.p256dh === undefined || keys.auth === undefined) return;
  const input: MachineRelayNotificationsInput = {
    endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    completions: choice.completions,
    quietHours:
      choice.quietHours === null
        ? null
        : {
            ...choice.quietHours,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
  };
  const said = JSON.stringify(input);
  await Promise.allSettled(
    onlineMachines(views)
      .filter((id) => informed.get(id) !== said)
      .map((id) => tell(id, input).then(() => informed.set(id, said))),
  );
}

const onlineMachines = (views: ReadonlyArray<RelayView>): ReadonlyArray<string> =>
  views
    .filter((view) => view.url === location.origin)
    .flatMap((view) => view.machines.filter((machine) => machine.online).map(({ id }) => id));

/** Call from a click: browsers ask for permission only then. False when it was refused. */
export async function chooseNotifications(
  choice: NotificationChoice | null,
  views: ReadonlyArray<RelayView>,
): Promise<boolean> {
  if (choice !== null && (await Notification.requestPermission()) !== "granted") return false;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
  useNotificationChoice.setState({ choice });
  if (choice !== null) {
    await syncNotifications(views);
    return true;
  }
  // Ends them even for machines that are off: the push service then answers "gone".
  informed.clear();
  const registration = await navigator.serviceWorker.ready;
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  await Promise.allSettled(onlineMachines(views).map((id) => tell(id, null)));
  return true;
}
