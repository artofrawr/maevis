import { msg } from "gt-i18n";
import { detailFromError, translatableDetail } from "../errors/translatable.ts";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { readPairingLink } from "@maevis/relay-link";
import { readPairingAppLink, resolveRemotePairingTarget } from "@maevis/shared/remote";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";

import {
  bootstrapRemoteBearerSession,
  exchangeRemoteDpopAccessToken,
} from "../authorization/remote.ts";
import { environmentEndpointUrl } from "../environment/endpoint.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as DpopSigner from "../authorization/dpopSigner.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  DpopConnectionCredential,
} from "./catalog.ts";
import { mapRemoteDpopEnvironmentError, mapRemoteEnvironmentError } from "./errors.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  type ConnectionAttemptError,
} from "./model.ts";
import * as Persistence from "../platform/persistence.ts";
import { pairRelayMachine } from "../relayMachines.ts";
import * as EnvironmentRegistry from "./registry.ts";
import { orchestrationProtocolCompatibilityError } from "./compatibility.ts";
import { isSavableAddress } from "./routes.ts";

export interface PairingConnectionInput {
  /** A relay pairing link, or the pairing URL of a server on this computer. */
  readonly pairingUrl: string;
  /** What the user's other devices call this one; its model or browser when absent. */
  readonly deviceName?: string;
}

export class ConnectionOnboarding extends Context.Service<
  ConnectionOnboarding,
  {
    readonly registerPairing: (
      input: PairingConnectionInput,
    ) => Effect.Effect<
      EnvironmentId,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
  }
>()("@maevis/client-runtime/connection/onboarding/ConnectionOnboarding") {}

const resolvePairingTarget = Effect.fn("clientRuntime.connection.onboarding.resolvePairingTarget")(
  function* (input: PairingConnectionInput) {
    const pairingUrl = readPairingAppLink(input.pairingUrl) ?? input.pairingUrl;
    const target = yield* Effect.try({
      try: () => resolveRemotePairingTarget({ pairingUrl }),
      catch: (cause) =>
        new ConnectionBlockedError({
          reason: "configuration",
          ...(cause instanceof Error
            ? detailFromError(cause)
            : translatableDetail(msg("The pairing details are invalid."))),
        }),
    });
    if (!isSavableAddress(target.httpBaseUrl)) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(
          msg(
            "That address is not on this computer. Add the other computer to your relay instead: run maevis up there.",
          ),
        ),
      });
    }
    return target;
  },
);

function bearerConnectionId(environmentId: EnvironmentId, httpBaseUrl: string): string {
  return `bearer:${environmentId}:${new URL(httpBaseUrl).origin}`;
}

const preparePairingRegistration = Effect.fn(
  "clientRuntime.connection.onboarding.preparePairingRegistration",
)(function* (input: PairingConnectionInput) {
  const target = yield* resolvePairingTarget(input);
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const descriptor = yield* fetchRemoteEnvironmentDescriptor({
    httpBaseUrl: target.httpBaseUrl,
  }).pipe(Effect.mapError(mapRemoteEnvironmentError));
  const connectionId = bearerConnectionId(descriptor.environmentId, target.httpBaseUrl);
  const route = {
    target: new BearerConnectionTarget({
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      connectionId,
    }),
    profile: new BearerConnectionProfile({
      connectionId,
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      httpBaseUrl: target.httpBaseUrl,
      wsBaseUrl: target.wsBaseUrl,
    }),
  };
  // The registry checks again under its lease; this early check keeps a refused code unspent.
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  yield* registry.assertKnownAddress({ ...route, profile: Option.some(route.profile) });
  const compatibilityError = orchestrationProtocolCompatibilityError(descriptor);
  // An outdated server is still saved so it can be updated from this client.
  if (compatibilityError !== null && compatibilityError.serverUpdateRequired !== true) {
    return yield* compatibilityError;
  }
  // A key-bound session renews itself, but only on a host that can renew it. The proof is made
  // before the one-time code is sent, so a device that cannot sign keeps the code for bearer.
  const signer = yield* Effect.serviceOption(DpopSigner.DpopSigner);
  const dpopProof =
    descriptor.capabilities.accessTokenRenewal === true && Option.isSome(signer)
      ? yield* signer.value
          .createProof({
            method: "POST",
            url: environmentEndpointUrl(target.httpBaseUrl, "/oauth/token"),
          })
          .pipe(Effect.option)
      : Option.none<string>();
  if (Option.isSome(dpopProof)) {
    const access = yield* exchangeRemoteDpopAccessToken({
      httpBaseUrl: target.httpBaseUrl,
      credential: target.credential,
      clientMetadata: presentation.metadata,
      dpopProof: dpopProof.value,
    }).pipe(
      // A rejected pairing code carries no DPoP reason; only a reported DPoP failure gets its hint.
      Effect.mapError((error) =>
        error._tag === "EnvironmentAuthInvalidError" && error.dpopFailureReason !== undefined
          ? mapRemoteDpopEnvironmentError(error)
          : mapRemoteEnvironmentError(error),
      ),
    );
    return new BearerConnectionRegistration({
      ...route,
      credential: new DpopConnectionCredential({
        accessToken: access.access_token,
        expiresAtEpochMs: (yield* Clock.currentTimeMillis) + access.expires_in * 1_000,
      }),
    });
  }
  const access = yield* bootstrapRemoteBearerSession({
    httpBaseUrl: target.httpBaseUrl,
    credential: target.credential,
    clientMetadata: presentation.metadata,
  }).pipe(Effect.mapError(mapRemoteEnvironmentError));

  return new BearerConnectionRegistration({
    ...route,
    credential: new BearerConnectionCredential({
      token: access.access_token,
    }),
  });
});

const registerPairingConnection = Effect.fn(
  "clientRuntime.connection.onboarding.registerPairingConnection",
)(function* (input: PairingConnectionInput) {
  const relayLink = readPairingLink(input.pairingUrl);
  const registration =
    relayLink === null
      ? yield* preparePairingRegistration(input)
      : yield* pairRelayMachine(relayLink, input.deviceName);
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  // A relay link names the machine by its key, so its address can join a saved environment.
  const knownAddressOnly = relayLink === null;
  if (!(yield* registry.register(registration, { knownAddressOnly }))) {
    return registration.target.environmentId;
  }
  yield* registry.setCompatibility(registration.target.environmentId, null);
  yield* registry
    .setEnabled(registration.target.environmentId, true)
    .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
  return registration.target.environmentId;
});

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const httpClient = yield* HttpClient.HttpClient;

  // Provisioning retains the delegated onboarding operation spans.
  return ConnectionOnboarding.of({
    registerPairing: Effect.fnUntraced(
      function* (input) {
        return yield* registerPairingConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.ClientPresentation, presentation),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    ),
  });
});

export const layer = Layer.effect(ConnectionOnboarding, make);
