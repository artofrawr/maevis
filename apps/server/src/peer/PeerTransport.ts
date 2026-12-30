import { machineIdFromUrl, machineOrigin, RelayClient } from "@maevis/relay-link";
import { type HostState, peerState } from "@maevis/relay-link/host";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { readHostState } from "../machineRelay/hostState.ts";

export interface PeerMachine {
  readonly name: string;
  readonly url: string;
}

/**
 * How this machine reaches the others on its relay: through an encrypted channel opened with its
 * own key. The other machine lets it in only while both are on the device list, and still asks
 * every request for a credential of its own. Works from the command line without a running server.
 */
export class PeerTransport extends Context.Service<
  PeerTransport,
  {
    /** Machine addresses go through the relay, the rest straight out. */
    readonly fetch: typeof globalThis.fetch;
    /** The other machines on the device list. */
    readonly machines: Effect.Effect<ReadonlyArray<PeerMachine>>;
    /** The relay, its token or the machines on the list changed. */
    readonly reload: Effect.Effect<void>;
  }
>()("maevis/peer/PeerTransport") {}

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  const clock = yield* Clock.Clock;
  const read = readHostState(secrets).pipe(
    Effect.map(Option.getOrNull),
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read this machine's place on its relay", { cause }).pipe(
        Effect.as(null),
      ),
    ),
  );
  let reachable: ReadonlySet<string> = new Set();
  const stateOf = (host: HostState | null) =>
    host === null ? { v: 1 as const, key: "", signKey: "", relays: [] } : peerState(host);
  const machinesOf = (host: HostState | null) =>
    stateOf(host).relays.flatMap((relay) => relay.paired);

  const client = new RelayClient({
    store: {
      load: () =>
        runPromise(
          read.pipe(
            Effect.map((host) => {
              const ids = new Set(machinesOf(host).map((machine) => machine.id));
              for (const id of reachable) if (!ids.has(id)) client.dropLink(id);
              reachable = ids;
              return stateOf(host);
            }),
          ),
        ),
      // All of it comes from what `MachineRelay` stores.
      save: async () => {},
    },
    // oxlint-disable-next-line effecttsgo/global-fetch -- the link package takes a plain fetch.
    fetch: (input, init) => globalThis.fetch(input, init),
    WebSocket: globalThis.WebSocket,
    now: () => clock.currentTimeMillisUnsafe(),
  });

  return PeerTransport.of({
    fetch: client.fetch,
    machines: read.pipe(
      Effect.map((host) =>
        machinesOf(host).map(({ id, name }) => ({ name, url: machineOrigin(id) })),
      ),
    ),
    reload: Effect.promise(() => {
      client.reload();
      return client.ready().then(
        () => {},
        () => {},
      );
    }),
  });
});

export const layer = Layer.effect(PeerTransport, make);

/** Whether `url` is a machine's address on the relay. */
export const isMachineUrl = (url: string): boolean => machineIdFromUrl(url) !== null;

/** Sends what is built on it through `PeerTransport`, and never follows a redirect elsewhere. */
export const layerHttpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const { fetch } = yield* PeerTransport;
    const httpClient = yield* HttpClient.HttpClient;
    return HttpClient.transform(httpClient, (response, request) =>
      (isMachineUrl(request.url)
        ? Effect.provideService(response, FetchHttpClient.Fetch, fetch)
        : response
      ).pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" })),
    );
  }),
);

/** The running server's one instance, so a change to this machine's relay reaches every link. */
export const layerServer = layer.pipe(Layer.provide(ServerSecretStore.layer));

/**
 * What every build site of a peer service in the server must provide: layers memoize by
 * reference, so one built with the plain client is the one all the others get.
 */
export const layerServerHttpClient = layerHttpClient.pipe(Layer.provide(layerServer));
