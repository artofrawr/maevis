import type { AuthClientPresentationMetadata } from "@maevis/contracts/auth";
import { BearerConnectionTarget } from "./connection/model.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "./connection/model.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "./connection/catalog.ts";
import { mapRemoteEnvironmentError } from "./connection/errors.ts";
import { connectionRouteId, connectionRoutes, routeHttpBaseUrl } from "./connection/routes.ts";
import * as EnvironmentRegistry from "./connection/registry.ts";
import { fetchRemoteEnvironmentDescriptor } from "./environment/descriptor.ts";
import * as ClientCapabilities from "./platform/capabilities.ts";
import {
  LinkError,
  machineIdFromUrl,
  machineOrigin,
  type MachineView,
  type PairingLink,
  type RelayClient,
  type RelayView,
} from "@maevis/relay-link";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

/** This device's place on relays; null where the platform has none. */
export class RelayTunnel extends Context.Reference<RelayClient | null>(
  "@maevis/client-runtime/relayMachines/RelayTunnel",
  { defaultValue: () => null },
) {}

// The channel already proves which device this is, and the machine ignores any credential sent
// through it. The connection model still wants one.
const CHANNEL_CREDENTIAL = new BearerConnectionCredential({ token: "relay-channel" });

const RETRYABLE = new Set(["offline", "disconnected", "timeout", "closed"]);

const linkError = (cause: unknown) => {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return cause instanceof LinkError && RETRYABLE.has(cause.code)
    ? new ConnectionTransientError({ reason: "remote-unavailable", detail })
    : new ConnectionBlockedError({ reason: "authentication", detail });
};

export const relayMachineRegistration = Effect.fn("clientRuntime.relayMachines.registration")(
  function* (machine: Pick<MachineView, "id">) {
    const origin = machineOrigin(machine.id);
    const descriptor = yield* fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: `${origin}/`,
    }).pipe(Effect.mapError(mapRemoteEnvironmentError));
    const connectionId = `bearer:${descriptor.environmentId}:${origin}`;
    const shared = {
      connectionId,
      environmentId: descriptor.environmentId,
      label: descriptor.label,
    };
    return new BearerConnectionRegistration({
      target: new BearerConnectionTarget(shared),
      profile: new BearerConnectionProfile({
        ...shared,
        httpBaseUrl: `${origin}/`,
        wsBaseUrl: `${origin.replace("https:", "wss:")}/`,
      }),
      credential: CHANNEL_CREDENTIAL,
    });
  },
);

/** What the user's other devices show for this one: "Pixel 11", or "Chrome, macOS". */
function deviceNameOf(metadata: AuthClientPresentationMetadata): string {
  const browser = [metadata.browser, metadata.os].filter(
    (part) => part !== undefined && part !== "unknown" && part !== "other",
  );
  return (
    metadata.deviceModel ??
    (metadata.browser !== undefined && browser.length > 0 ? browser.join(", ") : null) ??
    metadata.label ??
    "maevis"
  );
}

/** Pairs this device with the machine that showed `link`. */
export const pairRelayMachine = Effect.fn("clientRuntime.relayMachines.pair")(function* (
  link: PairingLink,
  deviceName?: string,
) {
  const client = yield* RelayTunnel;
  if (client === null) {
    return yield* new ConnectionBlockedError({
      reason: "unsupported",
      detail: "This app cannot connect through a relay.",
    });
  }
  const { metadata } = yield* ClientCapabilities.ClientPresentation;
  const machine = yield* Effect.tryPromise({
    try: () => client.pair(link, deviceName ?? deviceNameOf(metadata)),
    catch: linkError,
  });
  const registration = yield* relayMachineRegistration(machine);
  yield* Effect.tryPromise({ try: () => client.markAdded(machine), catch: linkError });
  return registration;
});

/**
 * Adds machines another device put on the list, and drops routes to ones no longer on it.
 * Nothing is dropped while a relay does not answer.
 */
export const syncRelayMachines = Effect.fn("clientRuntime.relayMachines.sync")(function* () {
  const client = yield* RelayTunnel;
  if (client === null) return [] as ReadonlyArray<RelayView>;
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const views = yield* Effect.tryPromise({ try: () => client.overview(), catch: linkError });
  const fresh = yield* Effect.tryPromise({ try: () => client.unadded(views), catch: linkError });
  yield* Effect.forEach(
    fresh.filter((machine) => machine.online),
    (machine) =>
      relayMachineRegistration(machine).pipe(
        Effect.flatMap((registration) => registry.register(registration)),
        Effect.andThen(Effect.promise(() => client.markAdded(machine))),
        Effect.ignore({ log: "Warn" }),
      ),
    { concurrency: 4, discard: true },
  );
  if (views.some((view) => view.problem !== null)) return views;
  const listed = new Set(views.flatMap((view) => view.machines.map((machine) => machine.id)));
  for (const [environmentId, entry] of yield* SubscriptionRef.get(registry.entries)) {
    for (const route of connectionRoutes(entry)) {
      const machine = machineIdFromUrl(routeHttpBaseUrl(route) ?? "");
      if (machine === null || listed.has(machine)) continue;
      yield* registry
        .removeRoute(environmentId, connectionRouteId(route.target))
        .pipe(Effect.ignore({ log: "Warn" }));
    }
  }
  return views;
});
