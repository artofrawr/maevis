import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";

import { layerRemoteHttpClient } from "@maevis/client-runtime/rpc";
import { machineIdFromUrl } from "@maevis/relay-link";
import * as Socket from "effect/socket/Socket";

import * as Dpop from "../connection/dpop";
import * as NativeWebSocket from "../native/nativeWebSocket";
import * as Persistence from "../persistence/layer";
import { relayClient } from "../relay/client";
import { disposeOnFoundationReplace, type FoundationHotModule } from "./foundation-fast-refresh";
import { isProtectedDataAvailableSync, whenProtectedDataAvailable } from "./protectedData";

declare const module: { readonly hot?: FoundationHotModule } | undefined;

const layerHttpClient = layerRemoteHttpClient(fetch);

// Machines behind a relay have no address the native socket could open.
const layerWebSocket = Layer.effect(
  Socket.WebSocketConstructor,
  Effect.gen(function* () {
    const direct = yield* Socket.WebSocketConstructor;
    const open: typeof direct = (url, options) =>
      machineIdFromUrl(url) === null
        ? direct(url, options)
        : (relayClient.openSocket(url, options as Array<string>) as Socket.WebSocketLike);
    return open;
  }),
).pipe(Layer.provide(NativeWebSocket.layer));

type RuntimeLayerSource =
  | typeof Dpop.layerSigner
  | typeof layerWebSocket
  | typeof Dpop.layer
  | typeof layerHttpClient
  | typeof Persistence.layer;

const layerRuntime = Layer.merge(Dpop.layerSigner, layerWebSocket).pipe(
  Layer.provideMerge(Dpop.layer),
  Layer.provideMerge(layerHttpClient),
  Layer.provideMerge(Persistence.layer),
  // These layers read the keychain and the database while they build, and a
  // failed build is kept for the life of the process.
  Layer.provide(
    Layer.effectDiscard(
      Effect.suspend(() =>
        isProtectedDataAvailableSync() ? Effect.void : Effect.promise(whenProtectedDataAvailable),
      ),
    ),
  ),
);

export const runtime: ManagedRuntime.ManagedRuntime<
  Layer.Success<RuntimeLayerSource>,
  Layer.Error<RuntimeLayerSource>
> = ManagedRuntime.make(layerRuntime);

export const layer: Layer.Layer<
  Layer.Success<RuntimeLayerSource>,
  Layer.Error<RuntimeLayerSource>
> = Layer.effectContext(runtime.contextEffect);

disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () =>
  runtime.dispose(),
);
