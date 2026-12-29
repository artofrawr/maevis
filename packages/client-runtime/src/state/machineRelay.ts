import type { MachineRelaySetupInput } from "@maevis/contracts/environmentHttp";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { executeConnectedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import { createEnvironmentCommand, createEnvironmentQueryAtomFamily } from "./runtime.ts";

const READ_TIMEOUT_MS = 8_000;
// Setting up and making a link both ask the relay first.
const RELAY_TIMEOUT_MS = 30_000;

/** The relay a chosen environment's machine is on, managed with this client's session there. */
export function createMachineRelayAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  return {
    status: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:machine-relay:status",
      staleTimeMs: 0,
      refreshIntervalMs: 5_000,
      execute: (_input: Record<never, never>) =>
        executeConnectedEnvironmentHttpRequest({
          group: "machineRelay",
          method: "GET",
          url: (urls) => urls.status(),
          timeoutMs: READ_TIMEOUT_MS,
          request: ({ client, headers }) => client.status({ headers }),
        }),
    }),
    setup: createEnvironmentCommand(runtime, {
      label: "environment-data:machine-relay:setup",
      execute: (input: MachineRelaySetupInput) =>
        executeConnectedEnvironmentHttpRequest({
          group: "machineRelay",
          method: "POST",
          url: (urls) => urls.setup(),
          timeoutMs: RELAY_TIMEOUT_MS,
          request: ({ client, headers }) => client.setup({ headers, payload: input }),
        }),
    }),
    pairingLink: createEnvironmentCommand(runtime, {
      label: "environment-data:machine-relay:pairing-link",
      execute: (_input: Record<never, never>) =>
        executeConnectedEnvironmentHttpRequest({
          group: "machineRelay",
          method: "POST",
          url: (urls) => urls.pairingLink(),
          timeoutMs: RELAY_TIMEOUT_MS,
          request: ({ client, headers }) => client.pairingLink({ headers }),
        }),
    }),
    unpair: createEnvironmentCommand(runtime, {
      label: "environment-data:machine-relay:unpair",
      execute: (input: { readonly key: string }) =>
        executeConnectedEnvironmentHttpRequest({
          group: "machineRelay",
          method: "POST",
          url: (urls) => urls.unpair(),
          timeoutMs: READ_TIMEOUT_MS,
          request: ({ client, headers }) => client.unpair({ headers, payload: input }),
        }),
    }),
    leave: createEnvironmentCommand(runtime, {
      label: "environment-data:machine-relay:leave",
      execute: (_input: Record<never, never>) =>
        executeConnectedEnvironmentHttpRequest({
          group: "machineRelay",
          method: "POST",
          url: (urls) => urls.leave(),
          timeoutMs: READ_TIMEOUT_MS,
          request: ({ client, headers }) => client.leave({ headers }),
        }),
    }),
  };
}
