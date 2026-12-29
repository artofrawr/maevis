import { syncRelayMachines } from "@maevis/client-runtime/relay-machines";
import { createMachineRelayAtoms } from "@maevis/client-runtime/state/machine-relay";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
} from "@maevis/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const machineRelayEnvironment = createMachineRelayAtoms(connectionAtomRuntime);

/** Adds and drops machines to match the relays' device lists; returns what they show. */
export const syncRelays = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:relay:sync",
  scheduler: createAtomCommandScheduler(),
  concurrency: { mode: "singleFlight", key: () => "sync" },
  execute: (_input: Record<never, never>) => syncRelayMachines(),
});
