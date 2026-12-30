import { EnvironmentRegistry } from "@maevis/client-runtime/connection";
import { relayMachineRegistration } from "@maevis/client-runtime/relay-machines";
import { createRelaySetupAtoms } from "@maevis/client-runtime/state/relay-setup";
import { createRuntimeCommand } from "@maevis/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";

export const relaySetup = createRelaySetupAtoms(connectionAtomRuntime);

/** Puts a computer on the relay's list back into this app after it was taken out here. */
export const addRelayComputer = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:relay:add-computer",
  concurrency: { mode: "singleFlight", key: (input: { readonly id: string }) => input.id },
  execute: Effect.fn("mobile.relay.addComputer")(function* (input: { readonly id: string }) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.register(yield* relayMachineRegistration(input));
  }),
});
