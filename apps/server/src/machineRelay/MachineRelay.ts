import type { AuthSessionId } from "@maevis/contracts/baseSchemas";
import type {
  MachineRelayPairingLink,
  MachineRelaySetupInput,
  MachineRelayStatus,
} from "@maevis/contracts/environmentHttp";
import { machineOrigin, readJoinLink, relayOrigin, RelayRequestError } from "@maevis/relay-link";
import { enrollMachine, type HostDevice, type HostState, RelayHost } from "@maevis/relay-link/host";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as InProcessConnections from "../environment/InProcessConnections.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerActivation from "../serverActivation.ts";
import * as PeerTransport from "../peer/PeerTransport.ts";
import { HOST_STATE_SECRET, readHostState } from "./hostState.ts";
import { forwardHttp, forwardWebSocket, type Tunnel } from "./nodeTunnel.ts";

export class MachineRelayError extends Schema.TaggedError<MachineRelayError>()(
  "MachineRelayError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** This machine's place on a relay: whether it is connected, and which devices may use it. */
export class MachineRelay extends Context.Service<
  MachineRelay,
  {
    readonly status: Effect.Effect<MachineRelayStatus>;
    readonly setup: (
      input: MachineRelaySetupInput,
    ) => Effect.Effect<MachineRelayStatus, MachineRelayError>;
    readonly createPairingLink: Effect.Effect<MachineRelayPairingLink, MachineRelayError>;
    /** Ends a pairing made on this machine; false when the key was not paired here. */
    readonly unpair: (key: string) => Effect.Effect<boolean, MachineRelayError>;
    /** Shows a notification in a paired browser; "gone" means it no longer wants any. */
    readonly push: (
      to: { readonly endpoint: string; readonly p256dh: string; readonly auth: string },
      message: string,
      ttlSeconds: number,
    ) => Effect.Effect<"sent" | "gone", MachineRelayError>;
    readonly leave: Effect.Effect<void, MachineRelayError>;
  }
>()("maevis/machineRelay/MachineRelay") {}

/** The subject of a relay device's session is this and the device's key. */
export const SUBJECT_PREFIX = "relay-device:";
// Sessions last longer than this, so a server that runs for months never uses an expired one.
const SESSION_REUSE = Duration.days(7);
const SESSION_TTL = Duration.days(14);

const fail = (message: string) => (cause: unknown) => new MachineRelayError({ message, cause });
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

const layerMachineRelay = Effect.gen(function* () {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const connections = yield* InProcessConnections.InProcessConnections;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const peers = yield* PeerTransport.PeerTransport;
  const context = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(context);
  const runFork = Effect.runForkWith(context);
  const clock = yield* Clock.Clock;
  const now = () => clock.currentTimeMillisUnsafe();
  const lock = yield* Semaphore.make(1);
  let host: RelayHost | null = null;
  let state: HostState | null = null;

  const save = (next: HostState) => {
    state = next;
    return runPromise(
      secrets.set(HOST_STATE_SECRET, new TextEncoder().encode(JSON.stringify(next))),
    );
  };

  // A device's session token never leaves this process: its channel is the credential.
  const sessions = new Map<
    string,
    { readonly issuedAt: number; readonly session: Promise<{ token: string; id: AuthSessionId }> }
  >();
  const tokenFor = async (device: HostDevice) =>
    // Another machine brings its own credential, or gets nothing.
    device.machine === true ? null : (await sessionFor(device)).token;
  const sessionFor = (device: HostDevice) => {
    const existing = sessions.get(device.key);
    if (existing !== undefined && now() - existing.issuedAt < Duration.toMillis(SESSION_REUSE)) {
      return existing.session;
    }
    const session = runPromise(
      auth
        .issueSession({
          subject: `${SUBJECT_PREFIX}${device.key}`,
          label: device.name,
          deviceType: "unknown",
          ttl: SESSION_TTL,
        })
        .pipe(Effect.map(({ token, sessionId }) => ({ token, id: sessionId }))),
    );
    sessions.set(device.key, { issuedAt: now(), session });
    session.catch(() => sessions.delete(device.key));
    return session;
  };
  const endSessions = (matches: (subject: string) => boolean) =>
    auth.listSessions().pipe(
      Effect.flatMap((active) =>
        Effect.forEach(
          active.filter((session) => matches(session.subject)),
          (session) => auth.revokeSession(session.sessionId),
          { discard: true },
        ),
      ),
    );

  const start = (initial: HostState) => {
    state = initial;
    const tunnel: Tunnel = {
      connect: connections.connect,
      host: new URL(machineOrigin(initial.machineId)).host,
    };
    const next = new RelayHost({
      state: initial,
      save,
      fetch: globalThis.fetch,
      WebSocket: globalThis.WebSocket,
      now,
      log: (message, detail) => {
        runFork(Effect.logInfo(message, detail ?? {}));
      },
      handlers: {
        onHttp: (open, stream, device) =>
          void tokenFor(device)
            .then((token) => forwardHttp(tunnel, token, open, stream))
            // Also covers a request Node refuses to build, such as one with a malformed header.
            .catch(() => stream.reset("the machine could not take the request")),
        onWs: (open, stream, device) =>
          void tokenFor(device)
            .then((token) => forwardWebSocket(tunnel, token, open, stream))
            // Also covers a request Node refuses to build, such as one with a malformed header.
            .catch(() => stream.reset("the machine could not take the request")),
        onMachines: () => void runFork(peers.reload),
        onRemoved: (device) => {
          sessions.delete(device.key);
          runFork(
            endSessions((subject) => subject === `${SUBJECT_PREFIX}${device.key}`).pipe(
              Effect.catchCause((cause) =>
                Effect.logError("Could not end a removed device's sessions", { cause }),
              ),
            ),
          );
        },
      },
    });
    host = next;
    next.start();
  };

  const status = Effect.sync((): MachineRelayStatus =>
    host === null || state === null
      ? { configured: false, connected: false, problem: null, devices: [] }
      : {
          configured: true,
          relayUrl: state.relayUrl,
          machineId: state.machineId,
          machineName: state.machineName,
          connected: host.current.connected,
          problem: host.current.problem,
          devices: host.devices(),
        },
  );

  const required = Effect.suspend(() =>
    host === null
      ? Effect.fail(
          new MachineRelayError({
            message: "This computer is not on a relay yet. Set it up with `maevis up`.",
          }),
        )
      : Effect.succeed(host),
  );

  const setup: MachineRelay["Service"]["setup"] = Effect.fn("MachineRelay.setup")(function* (
    input,
  ) {
    if (!ManagedLimits.allowsRemoteClients(policy)) {
      return yield* new MachineRelayError({
        message: "Your organization does not allow remote devices on this machine.",
      });
    }
    const relayUrl = yield* Effect.try({
      try: () => relayOrigin(input.relayUrl),
      catch: fail("That is not a relay address."),
    });
    const access = readJoinLink(input.relayUrl) ?? input.ownerToken;
    if (access === undefined) {
      return yield* new MachineRelayError({ message: "Enter the relay's owner token." });
    }
    const next = yield* Effect.tryPromise({
      try: () =>
        enrollMachine({
          relayUrl,
          access,
          name: input.name,
          previous: input.reset === true ? null : state,
          fetch: globalThis.fetch,
        }),
      catch: (cause) =>
        new MachineRelayError({
          message:
            cause instanceof RelayRequestError && cause.status === 401
              ? typeof access === "string"
                ? "The relay did not accept that owner token."
                : "This link was used or has expired. Make a new one on your device."
              : `Could not join the relay: ${messageOf(cause)}`,
          cause,
        }),
    });
    yield* Effect.tryPromise({
      try: () => save(next),
      catch: fail("Could not store the relay's credentials."),
    });
    host?.stop();
    start(next);
    yield* peers.reload;
    return yield* status;
  }, lock.withPermits(1));

  const leave = Effect.gen(function* () {
    const current = yield* required;
    current.stop();
    host = null;
    state = null;
    sessions.clear();
    yield* secrets.remove(HOST_STATE_SECRET);
    yield* peers.reload;
    yield* endSessions((subject) => subject.startsWith(SUBJECT_PREFIX));
  }).pipe(
    Effect.catchIf(
      (error) => error._tag !== "MachineRelayError",
      (cause) => Effect.fail(fail("Could not remove the relay's credentials.")(cause)),
    ),
    lock.withPermits(1),
    Effect.withSpan("MachineRelay.leave"),
  );

  yield* Effect.addFinalizer(() => Effect.sync(() => host?.stop()));
  yield* ServerActivation.forkParked(
    Effect.gen(function* () {
      yield* endSessions((subject) => subject.startsWith(SUBJECT_PREFIX));
      const stored = yield* readHostState(secrets);
      if (Option.isNone(stored) || !ManagedLimits.allowsRemoteClients(policy)) return;
      start(stored.value);
    }).pipe(
      lock.withPermits(1),
      Effect.catchCause((cause) => Effect.logError("Could not start the relay link", { cause })),
    ),
  );

  return MachineRelay.of({
    status,
    setup,
    leave,
    createPairingLink: required.pipe(
      Effect.flatMap((current) =>
        Effect.tryPromise({
          try: () => current.createPairingLink(),
          catch: (cause) =>
            new MachineRelayError({
              message: `Could not make a pairing link: ${messageOf(cause)}`,
              cause,
            }),
        }),
      ),
      Effect.map(({ url, expiresAt }) => ({ url, expiresAt: DateTime.makeUnsafe(expiresAt) })),
    ),
    push: Effect.fn("MachineRelay.push")(function* (to, message, ttlSeconds) {
      const current = yield* required;
      return yield* Effect.tryPromise({
        try: () => current.push(to, new TextEncoder().encode(message), ttlSeconds),
        catch: (cause) =>
          new MachineRelayError({ message: `Could not notify: ${messageOf(cause)}`, cause }),
      });
    }),
    unpair: Effect.fn("MachineRelay.unpair")(function* (key) {
      const current = yield* required;
      return yield* Effect.tryPromise({
        try: () => current.unpair(key),
        catch: fail("Could not remove the device."),
      });
    }),
  });
});

export const layer = Layer.effect(MachineRelay, layerMachineRelay);
