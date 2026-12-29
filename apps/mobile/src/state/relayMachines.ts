import { syncRelayMachines } from "@maevis/client-runtime/relay-machines";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
} from "@maevis/client-runtime/state/runtime";
import type { RelayView } from "@maevis/relay-link";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";

/** Adds and drops machines to match the relays' device lists; returns what they show. */
export const syncRelays = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:relay:sync",
  scheduler: createAtomCommandScheduler(),
  concurrency: { mode: "singleFlight", key: () => "sync" },
  execute: (_input: Record<never, never>) => syncRelayMachines(),
});

/** What each relay last showed this phone. Null until the first answer. */
export const relayViewsAtom = Atom.make<ReadonlyArray<RelayView> | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:relay:views"),
);
