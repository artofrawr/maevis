import { ConnectionOnboarding } from "@maevis/client-runtime/connection";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
} from "@maevis/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "./runtime";

export const connectPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:connect-pairing-url",
  scheduler: createAtomCommandScheduler(),
  concurrency: {
    mode: "singleFlight",
    key: (input: { readonly pairingUrl: string }) => input.pairingUrl,
  },
  execute: (input: { readonly pairingUrl: string }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.registerPairing(input)),
    ),
});
