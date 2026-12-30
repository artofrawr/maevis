import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import type {
  ConnectionAttemptError,
  ConnectionAttemptStage,
  PreparedConnection,
} from "./model.ts";
import { mapRemoteEnvironmentError } from "./errors.ts";
import * as ConnectionResolver from "./resolver.ts";
import { connectionRoutes, routeEntry } from "./routes.ts";
import { issueRemoteWebSocketTicket } from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";

export type ConnectionDriverProgress =
  | {
      readonly stage: "preparing";
    }
  | {
      readonly stage: Exclude<ConnectionAttemptStage, "preparing">;
      readonly prepared: PreparedConnection;
      readonly session?: RpcSession.RpcSession;
    };

export interface EnvironmentConnectionLease {
  readonly prepared: PreparedConnection;
  readonly session: RpcSession.RpcSession;
}

export type HostCheck = "answered" | "silent";

const HOST_CHECK_TIMEOUT_MS = 2_500;

export class ConnectionDriver extends Context.Service<
  ConnectionDriver,
  {
    readonly connect: (
      entry: ConnectionCatalogEntry,
      reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
    ) => Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope>;
    /** Asks the host behind a live session to answer a fresh request on the session's own origin. */
    readonly checkHost: (prepared: PreparedConnection) => Effect.Effect<HostCheck>;
  }
>()("@maevis/client-runtime/connection/driver/ConnectionDriver") {}

/** Tries the saved routes in order: this computer first, then the relay. */
const connectOverRoutes = Effect.fn("ConnectionDriver.connectOverRoutes")(function* <R>(
  entry: ConnectionCatalogEntry,
  connectRoute: (
    route: ConnectionRoute,
  ) => Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, R | Scope.Scope>,
) {
  const attemptScope = yield* Scope.Scope;
  let failure: ConnectionAttemptError | undefined;
  for (const route of connectionRoutes(entry)) {
    // Each route gets its own scope so a half-open session closes before the next try.
    const routeScope = yield* Scope.fork(attemptScope);
    const result = yield* connectRoute(route).pipe(
      Scope.provide(routeScope),
      Effect.onError((cause) => Scope.close(routeScope, Exit.failCause(cause))),
      Effect.result,
    );
    if (result._tag === "Success") return result.success;
    // An incompatible server is the same server on every route.
    if (result.failure.reason === "unsupported") return yield* result.failure;
    // A blocked route parks the supervisor, so one that may answer later outranks it.
    if (
      failure === undefined ||
      (failure._tag === "ConnectionBlockedError" &&
        result.failure._tag === "ConnectionTransientError")
    ) {
      failure = result.failure;
    }
  }
  return yield* failure!;
});

/** @public */
export const make = Effect.gen(function* () {
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  const sessions = yield* RpcSession.RpcSessionFactory;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
  const httpClient = yield* HttpClient.HttpClient;

  const checkHost = (prepared: PreparedConnection) =>
    fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: prepared.httpBaseUrl,
      timeoutMs: HOST_CHECK_TIMEOUT_MS,
      // Hedging waits 2s, so a second request would only run for 500ms.
      hedge: false,
    }).pipe(
      Effect.option,
      // The connect this check leads to skips its own read. Every answer, even a
      // failure, replaces what an older check remembered.
      Effect.tap((descriptor) =>
        remote.rememberCheckedDescriptor(prepared.httpBaseUrl, descriptor),
      ),
      Effect.map((descriptor): HostCheck =>
        Option.exists(descriptor, (value) => value.environmentId === prepared.environmentId)
          ? "answered"
          : "silent",
      ),
      // A cached descriptor would answer for a host that cannot be reached.
      Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.withSpan("ConnectionDriver.checkHost", {
        attributes: { "connection.target.kind": prepared.target._tag },
      }),
    );

  const probeDirectBearerHandshakeFailure = (
    prepared: PreparedConnection,
    bearerToken: string,
    transportError: ConnectionAttemptError,
  ) =>
    // Direct-header WebSockets skip /api/auth/websocket-ticket on the happy path, so
    // an HTTP 401/403 upgrade rejection surfaces as a generic transport error until probed.
    issueRemoteWebSocketTicket({
      httpBaseUrl: prepared.httpBaseUrl,
      bearerToken,
      use: "rpc",
      timeoutMs: HOST_CHECK_TIMEOUT_MS,
    }).pipe(
      Effect.mapError(mapRemoteEnvironmentError),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.matchEffect({
        onSuccess: () => Effect.fail(transportError),
        onFailure: (mapped) =>
          Effect.fail(
            mapped._tag === "ConnectionBlockedError" &&
              (mapped.reason === "authentication" || mapped.reason === "permission")
              ? mapped
              : transportError,
          ),
      }),
    );

  const connect = Effect.fn("ConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
  ) {
    const target = entry.target;
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": target.environmentId,
      "connection.target.kind": target._tag,
      "connection.route.count": connectionRoutes(entry).length,
    });
    return yield* connectOverRoutes(
      entry,
      Effect.fnUntraced(function* (route) {
        yield* reportProgress({ stage: "preparing" });
        const prepared = yield* resolver.prepare(routeEntry(entry, route));
        const directBearerToken =
          prepared.socketHeaders !== undefined && prepared.httpAuthorization?._tag === "Bearer"
            ? prepared.httpAuthorization.token
            : undefined;
        const session = yield* Effect.gen(function* () {
          yield* reportProgress({ stage: "opening", prepared });
          const opened = yield* sessions.connect(prepared);
          yield* reportProgress({ stage: "synchronizing", prepared, session: opened });
          yield* opened.ready;
          return opened;
        }).pipe(
          Effect.catchIf(
            (error) =>
              directBearerToken !== undefined &&
              error._tag === "ConnectionTransientError" &&
              error.reason === "transport",
            (transportError) =>
              probeDirectBearerHandshakeFailure(prepared, directBearerToken!, transportError),
          ),
        );
        // The server closes a socket when its session expires, unless the same key renewed it.
        if (prepared.httpAuthorization?._tag === "Dpop") {
          yield* remote
            .renewDpopBeforeExpiry({
              expiresAtEpochMs: prepared.httpAuthorization.expiresAtEpochMs,
              directConnection: prepared.httpAuthorization.directConnection,
            })
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Could not renew the connection's credential.", { error }),
              ),
              Effect.forkScoped,
            );
        }
        return { prepared, session } satisfies EnvironmentConnectionLease;
      }),
    );
  });

  return ConnectionDriver.of({ connect, checkHost });
});

export const layer = Layer.effect(ConnectionDriver, make);
