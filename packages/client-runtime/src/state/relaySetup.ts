import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import {
  LinkError,
  machineIdFromUrl,
  type MachineView,
  readJoinLink,
  readPairingLink,
  relayOrigin,
  RelayRequestError,
  type RelayView,
} from "@maevis/relay-link";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { relayAddress } from "../connection/routes.ts";
import { translatableDetail } from "../errors/translatable.ts";
import { RelayTunnel, syncRelayMachines } from "../relayMachines.ts";
import { createAtomCommandScheduler, createRuntimeCommand } from "./runtime.ts";

/** How long a relay takes a join link. */
const JOIN_LINK_LASTS_MS = 15 * 60_000;
const ARRIVAL_CHECK_EVERY = Duration.seconds(3);

/** Where this app stands with the user's relay. `problem` holds what the relay last answered. */
export type RelaySetupState =
  | { readonly kind: "none" }
  /** An approved device must let this one in; both show `code`. */
  | { readonly kind: "waiting"; readonly relayUrl: string; readonly code: string | null }
  | { readonly kind: "ready"; readonly relayUrl: string }
  | { readonly kind: "problem"; readonly relayUrl: string; readonly problem: string };

/** Null until the relays have answered once. With several relays, the one that works best counts. */
export function relaySetupState(views: ReadonlyArray<RelayView> | null): RelaySetupState | null {
  if (views === null) return null;
  const working = views.filter((view) => view.problem === null);
  const ready = working.find((view) => view.approved);
  if (ready !== undefined) return { kind: "ready", relayUrl: ready.url };
  const [waiting] = working;
  if (waiting !== undefined) {
    const code = waiting.devices.find((device) => device.current)?.code ?? null;
    return { kind: "waiting", relayUrl: waiting.url, code };
  }
  const [failed] = views;
  return failed === undefined
    ? { kind: "none" }
    : { kind: "problem", relayUrl: failed.url, problem: failed.problem ?? "" };
}

/** What the setup field "Relay address or join link" holds. Only an address needs the owner token. */
export type RelaySetupInput =
  | { readonly kind: "empty" }
  | { readonly kind: "join-link"; readonly link: string; readonly relayUrl: string }
  | { readonly kind: "address"; readonly relayUrl: string }
  | { readonly kind: "invalid"; readonly message: string };

export function readRelaySetupInput(text: string, resolve: M = mSource): RelaySetupInput {
  const typed = text.trim();
  if (typed === "") return { kind: "empty" };
  // The whole command is what the other device offers to copy.
  const value = /https?:\/\/[^\s'"]+/i.exec(typed)?.[0] ?? typed;
  const join = readJoinLink(value);
  if (join !== null) return { kind: "join-link", link: value, relayUrl: join.relayUrl };
  if (readPairingLink(value) !== null) {
    return {
      kind: "invalid",
      message: resolve(
        msg(
          "This link adds a phone or a browser. Choose Add a computer to get one for a computer.",
        ),
      ),
    };
  }
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    if (url.hash === "" && url.pathname === "/") {
      return { kind: "address", relayUrl: relayOrigin(value) };
    }
  } catch {
    return {
      kind: "invalid",
      message: resolve(msg("Enter your relay's address, such as relay.example.com.")),
    };
  }
  return {
    kind: "invalid",
    message: resolve(msg("This join link is not complete. Copy it again.")),
  };
}

/** An invitation for one new computer. The link is a credential: keep it in memory only. */
export interface ComputerJoin {
  readonly relayUrl: string;
  /** What to run on the new computer. */
  readonly command: string;
  readonly link: string;
  readonly expiresAtMs: number;
  /** The relay's machines from before, so the new one stands out. */
  readonly knownMachineIds: ReadonlyArray<string>;
}

const joinError = (cause: unknown) => {
  if (cause instanceof LinkError && cause.code === "outdated") {
    return new ConnectionBlockedError({
      reason: "unsupported",
      ...translatableDetail(
        msg("Your relay is too old to add a computer this way. Update the relay, then try again."),
      ),
    });
  }
  if (cause instanceof LinkError && cause.code === "not-approved") {
    return new ConnectionBlockedError({
      reason: "permission",
      ...translatableDetail(
        msg("This device is not approved yet. Approve it on a device you already use."),
      ),
    });
  }
  if (cause instanceof RelayRequestError && cause.status === 0) {
    return new ConnectionTransientError({
      reason: "remote-unavailable",
      ...translatableDetail(msg("Your relay does not answer. Check that it is running.")),
    });
  }
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: cause instanceof Error ? cause.message : String(cause),
  });
};

/** Invites one new computer to a relay on which this device is approved. */
export const createComputerJoin = Effect.fn("clientRuntime.relaySetup.createComputerJoin")(
  function* (relayUrl: string) {
    const client = yield* RelayTunnel;
    if (client === null) {
      return yield* new ConnectionBlockedError({
        reason: "unsupported",
        ...translatableDetail(msg("This app cannot connect through a relay.")),
      });
    }
    const now = yield* Clock.currentTimeMillis;
    const [views, link] = yield* Effect.tryPromise({
      try: async () => [await client.overview(), await client.createJoinLink(relayUrl)] as const,
      catch: joinError,
    });
    const machines = views.find((view) => view.url === relayUrl)?.machines ?? [];
    return {
      relayUrl,
      link,
      command: `maevis up '${link}'`,
      expiresAtMs: now + JOIN_LINK_LASTS_MS,
      knownMachineIds: machines.map((machine) => machine.id),
    } satisfies ComputerJoin;
  },
);

export type ComputerArrival =
  | { readonly kind: "arrived"; readonly environmentId: EnvironmentId; readonly label: string }
  /** Nobody used the link while it worked. */
  | { readonly kind: "expired" };

/** Looks for the invited computer until it is one of this app's environments, or the link ends. */
export const awaitComputer = Effect.fn("clientRuntime.relaySetup.awaitComputer")(function* (
  join: ComputerJoin,
  onViews: (views: ReadonlyArray<RelayView>) => void = () => {},
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const known = new Set(join.knownMachineIds);
  const look = Effect.gen(function* () {
    const views = yield* syncRelayMachines();
    onViews(views);
    const machines = views.find((view) => view.url === join.relayUrl)?.machines ?? [];
    const fresh = new Set(machines.flatMap(({ id }) => (known.has(id) ? [] : [id])));
    for (const [environmentId, entry] of yield* SubscriptionRef.get(registry.entries)) {
      const address = relayAddress(entry);
      const machineId = address === null ? null : machineIdFromUrl(address);
      if (machineId !== null && fresh.has(machineId)) {
        return Option.some<ComputerArrival>({
          kind: "arrived",
          environmentId,
          label: entry.target.label,
        });
      }
    }
    return Option.none<ComputerArrival>();
  }).pipe(
    // A relay that does not answer now is asked again.
    Effect.orElseSucceed(() => Option.none<ComputerArrival>()),
  );
  const left = Math.max(0, join.expiresAtMs - (yield* Clock.currentTimeMillis));
  return yield* look.pipe(
    Effect.repeat({ schedule: Schedule.spaced(ARRIVAL_CHECK_EVERY), until: Option.isSome }),
    Effect.timeoutOption(left),
    Effect.map((found): ComputerArrival =>
      Option.getOrElse(Option.flatten(found), () => ({ kind: "expired" as const })),
    ),
  );
});

export interface RelayComputers {
  /** Which relay lists each saved computer. */
  readonly listed: ReadonlyMap<EnvironmentId, { readonly relay: RelayView; readonly id: string }>;
  /** Computers a relay lists that this app does not hold: never reached yet, or removed here. */
  readonly missing: ReadonlyArray<{ readonly relay: RelayView; readonly machine: MachineView }>;
}

/** Matches the saved computers with the relays' lists. */
export function matchRelayComputers(
  entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
  views: ReadonlyArray<RelayView>,
): RelayComputers {
  const environmentByMachine = new Map<string, EnvironmentId>();
  for (const [environmentId, entry] of entries) {
    const address = relayAddress(entry);
    const id = address === null ? null : machineIdFromUrl(address);
    if (id !== null) environmentByMachine.set(id, environmentId);
  }
  const listed = new Map<EnvironmentId, { readonly relay: RelayView; readonly id: string }>();
  const missing: Array<{ readonly relay: RelayView; readonly machine: MachineView }> = [];
  for (const relay of views) {
    for (const machine of relay.machines) {
      const environmentId = environmentByMachine.get(machine.id);
      if (environmentId === undefined) missing.push({ relay, machine });
      else listed.set(environmentId, { relay, id: machine.id });
    }
  }
  return { listed, missing };
}

/** What each relay last showed this device. Null until the first answer. */
export const relayViewsAtom = Atom.make<ReadonlyArray<RelayView> | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("relay-setup:views"),
);

export const relaySetupStateAtom = Atom.map(relayViewsAtom, relaySetupState).pipe(
  Atom.withLabel("relay-setup:state"),
);

export function createRelaySetupAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  const keepViews = (registry: AtomRegistry.AtomRegistry) => (views: ReadonlyArray<RelayView>) =>
    registry.set(relayViewsAtom, views);
  return {
    /** Adds and drops machines to match the relays' device lists; returns what they show. */
    sync: createRuntimeCommand(runtime, {
      label: "relay-setup:sync",
      scheduler: createAtomCommandScheduler(),
      concurrency: { mode: "singleFlight", key: () => "sync" },
      execute: (_input: Record<never, never>, registry) =>
        syncRelayMachines().pipe(
          Effect.tap((views) => Effect.sync(() => keepViews(registry)(views))),
        ),
    }),
    createComputerJoin: createRuntimeCommand(runtime, {
      label: "relay-setup:create-computer-join",
      concurrency: { mode: "singleFlight", key: (relayUrl: string) => relayUrl },
      execute: (relayUrl: string) => createComputerJoin(relayUrl),
    }),
    /** Whether the computer has arrived. It looks only while a screen reads it. */
    computerArrival: Atom.family((join: ComputerJoin) =>
      runtime
        .atom((get) => awaitComputer(join, keepViews(get.registry)))
        .pipe(Atom.setIdleTTL(0), Atom.withLabel("relay-setup:computer-arrival")),
    ),
  };
}
