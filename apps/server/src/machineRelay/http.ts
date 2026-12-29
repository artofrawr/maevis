import { AuthAccessReadScope, AuthAccessWriteScope } from "@maevis/contracts/auth";
import { EnvironmentHttpBadRequestError } from "@maevis/contracts/environmentConnectHttp";
import { EnvironmentHttpApi } from "@maevis/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { annotateEnvironmentRequest, requireEnvironmentScope } from "../auth/http.ts";
import * as DeviceNotifications from "./DeviceNotifications.ts";
import * as MachineRelay from "./MachineRelay.ts";

const badRequest = <A>(effect: Effect.Effect<A, MachineRelay.MachineRelayError>) =>
  effect.pipe(
    Effect.mapError((error) => new EnvironmentHttpBadRequestError({ message: error.message })),
  );

// A pairing link is a credential.
const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
);

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "machineRelay",
  Effect.fnUntraced(function* (handlers) {
    const relay = yield* MachineRelay.MachineRelay;
    const notifications = yield* DeviceNotifications.DeviceNotifications;
    return handlers
      .handle(
        "status",
        Effect.fn("environment.machineRelay.status")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          yield* requireEnvironmentScope(AuthAccessReadScope);
          return yield* relay.status;
        }),
      )
      .handle(
        "setup",
        Effect.fn("environment.machineRelay.setup")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* relay.setup(args.payload).pipe(badRequest);
        }),
      )
      .handle(
        "pairingLink",
        Effect.fn("environment.machineRelay.pairingLink")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          yield* noStore;
          return yield* relay.createPairingLink.pipe(badRequest);
        }),
      )
      .handle(
        "unpair",
        Effect.fn("environment.machineRelay.unpair")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return { removed: yield* relay.unpair(args.payload.key).pipe(badRequest) };
        }),
      )
      .handle(
        "notify",
        Effect.fn("environment.machineRelay.notify")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          const session = yield* requireEnvironmentScope(AuthAccessReadScope);
          const { subscription } = args.payload;
          // Only a relay device has a removal that also ends its notifications.
          if (!session.subject.startsWith(MachineRelay.SUBJECT_PREFIX)) {
            return yield* new EnvironmentHttpBadRequestError({
              message: "Only a device paired through a relay can be notified.",
            });
          }
          yield* notifications.subscribe(
            session.subject.slice(MachineRelay.SUBJECT_PREFIX.length),
            subscription,
          );
          return { subscribed: subscription !== null };
        }),
      )
      .handle(
        "leave",
        Effect.fn("environment.machineRelay.leave")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          yield* relay.leave.pipe(badRequest);
          return yield* relay.status;
        }),
      );
  }),
);
