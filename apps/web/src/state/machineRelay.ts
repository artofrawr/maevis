import { EnvironmentRegistry } from "@maevis/client-runtime/connection";
import { relayMachineRegistration } from "@maevis/client-runtime/relay-machines";
import { createMachineRelayAtoms } from "@maevis/client-runtime/state/machine-relay";
import { createRelaySetupAtoms } from "@maevis/client-runtime/state/relay-setup";
import { createRuntimeCommand } from "@maevis/client-runtime/state/runtime";
import type { MachineRelayStatus } from "@maevis/contracts/environmentHttp";
import { machineOrigin } from "@maevis/relay-link";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { usePrimaryEnvironmentId } from "./environments";
import { useEnvironmentQuery } from "./query";

/** The relay a computer is on, managed with this app's session there. */
export const machineRelayEnvironment = createMachineRelayAtoms(connectionAtomRuntime);

/** This app's own place on the user's relay. */
export const relaySetup = createRelaySetupAtoms(connectionAtomRuntime);

/** Puts a computer on the relay's list back into this app after it was taken out here. */
export const addRelayComputer = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:relay:add-computer",
  concurrency: { mode: "singleFlight", key: (input: { readonly id: string }) => input.id },
  execute: Effect.fn("web.relay.addComputer")(function* (input: { readonly id: string }) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.register(yield* relayMachineRegistration(input));
  }),
});

/** Where the computer behind this page stands with the relay. Null without one, or until it says. */
export function useOwnRelayStatus() {
  const environmentId = usePrimaryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null ? null : machineRelayEnvironment.status({ environmentId, input: {} }),
  );
  return { status: query.data as MachineRelayStatus | null, refresh: query.refresh };
}

/** Where other machines reach the computer behind this page. Null while it is on no relay. */
export function useOwnRelayAddress() {
  const environmentId = usePrimaryEnvironmentId();
  const machineId = useOwnRelayStatus().status?.machineId;
  return environmentId === null || machineId === undefined
    ? null
    : { environmentId, url: machineOrigin(machineId) };
}
