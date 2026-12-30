import type { MachineRelayStatus } from "@maevis/contracts/environmentHttp";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schedule from "effect/Schedule";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BootService from "../cloud/bootService.ts";
import { compareExactServiceVersions } from "../cloud/serviceProtocol.ts";
import * as ServerConfig from "../config.ts";
import { readHostState } from "../machineRelay/hostState.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { resolveHostCliHint } from "./invocation.ts";
import * as Relay from "./relay.ts";
import type * as RunningServer from "./runningServer.ts";
import * as CliService from "./service.ts";
import { createUpdateProgress } from "./updateProgress.ts";

// Startup can include database migrations.
const SERVER_START_TIMEOUT = Duration.minutes(3);
const RELAY_CONNECT_TIMEOUT = Duration.seconds(10);
const POLL = Schedule.spaced(Duration.millis(300));

/** Waits for a server that accepts requests, and is not the one with `replacedPid`. */
const awaitServer = Effect.fn("cli.up.await_server")(function* (
  replacedPid: number | undefined,
  logPath: string,
) {
  const { serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
  yield* readLiveServerRuntimeState(serverRuntimeStatePath).pipe(
    Effect.repeat({
      schedule: POLL,
      until: (state) => Option.isSome(state) && state.value.pid !== replacedPid,
    }),
    Effect.timeoutOrElse({
      duration: SERVER_START_TIMEOUT,
      orElse: () => Effect.fail(Relay.userError(`maevis did not start. See its log: ${logPath}`)),
    }),
  );
});

/** Installs, repairs or starts the background service. False when no server will answer here. */
const bringUpService = Effect.fn("cli.up.service")(function* (flags: UpFlags) {
  const { baseDir, serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
  const service = yield* BootService.BootService;
  const status = yield* service.status;
  if (status.otherBaseDir !== undefined) {
    return yield* new BootService.BootServiceOtherBaseDirError({
      installedBaseDir: status.otherBaseDir,
      baseDir,
    });
  }
  const running = yield* readLiveServerRuntimeState(serverRuntimeStatePath);
  if (Option.isSome(running) && running.value.serviceManaged !== true) {
    // One server at a time owns this home, so a service would fail to start beside it.
    yield* Console.log(
      "maevis is already running, in a terminal or the Maevis app, so the background service was left alone.",
    );
    return true;
  }
  const serveHint = Effect.fn(function* (reason: string) {
    const serve = yield* resolveHostCliHint("serve", flags.baseDir);
    const up = yield* resolveHostCliHint("up", flags.baseDir);
    yield* Console.log(
      `${reason} Keep this command running:\n  ${serve}\nThen run \`${up}\` in another terminal.`,
    );
    return false;
  });
  if (!status.supported) return yield* serveHint("Background service unavailable.");

  const { installedVersion } = status;
  const newer =
    installedVersion !== undefined &&
    compareExactServiceVersions(installedVersion, packageJson.version) > 0;
  const stopped = status.problems?.includes("service-stopped") === true;
  const update = status.installed && !status.current && !newer;
  if (update && !stopped) {
    if (Relay.interactiveTerminal() && !flags.yes) {
      const confirmed = yield* Prompt.run(
        Prompt.Confirm({
          message: "Update and restart maevis? Running agent turns will stop.",
          initial: true,
        }),
      ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(false) }));
      if (!confirmed) {
        yield* Console.log("Nothing changed.");
        return false;
      }
    } else {
      yield* Console.log("Updating maevis. Running agent turns will stop.");
    }
  }
  const replacedPid = Option.getOrUndefined(running)?.pid;
  if (newer) {
    yield* Console.log(`Keeping installed service version maevis@${installedVersion}.`);
    if (!stopped) return true;
    yield* service.restart;
    yield* awaitServer(replacedPid, status.logPath);
    return true;
  }
  const progress = createUpdateProgress();
  const result = yield* CliService.reconcileService({ onProgress: progress.report }).pipe(
    Effect.ensuring(Effect.sync(progress.finish)),
    Effect.catchTags({
      BootServicePrerequisiteError: (error) => Effect.succeed({ failed: error.message }),
      BootServiceUnsupportedError: (error) => Effect.succeed({ failed: error.message }),
    }),
  );
  if ("failed" in result) {
    if (!status.installed) return yield* serveHint(`Service setup failed: ${result.failed}`);
    // The old service still runs, so a foreground server would clash with it.
    const up = yield* resolveHostCliHint("up", flags.baseDir);
    return yield* Relay.userError(
      `Service setup failed: ${result.failed} Fix that, then run \`${up}\` again.`,
    );
  }
  if (result.changed) {
    yield* Console.log(CliService.formatServiceChange(result));
    if (result.plan.handedOff === true) return false;
  }
  yield* awaitServer(result.changed ? replacedPid : undefined, status.logPath);
  return true;
});

/** The relay this computer is stored as being on, which a server that just started may not report yet. */
const storedRelay = Effect.gen(function* () {
  return yield* readHostState(yield* ServerSecretStore.ServerSecretStore);
}).pipe(Effect.provide(ServerSecretStore.layer), Effect.withSpan("cli.up.stored_relay"));

const relayStatus = (client: RunningServer.ServerClient) =>
  client.machineRelay.status({ headers: {} });

/** Gives the connection a moment, so a healthy relay is not reported as still connecting. */
const settledRelayStatus = (client: RunningServer.ServerClient) =>
  relayStatus(client).pipe(
    Effect.repeat({
      schedule: POLL,
      until: (status) => status.connected || status.problem !== null,
    }),
    Effect.timeoutOption(RELAY_CONNECT_TIMEOUT),
    Effect.flatMap(
      Option.match({
        onNone: () => relayStatus(client),
        onSome: (status) => Effect.succeed(status),
      }),
    ),
  );

const askForRelay = Prompt.run(
  Prompt.String({
    message: "Relay address or join link (leave empty to skip)",
    validate: (value) =>
      value.trim() === "" || Relay.readRelay(value) !== undefined
        ? Effect.succeed(value.trim())
        : Effect.fail(Relay.NOT_A_RELAY),
  }),
).pipe(Effect.catchTags({ QuitError: () => Effect.succeed("") }));

interface UpFlags {
  readonly baseDir: Option.Option<string>;
  readonly relay: Option.Option<string>;
  readonly name: Option.Option<string>;
  readonly yes: boolean;
}

const setUp = Effect.fn("cli.up")(function* (flags: UpFlags) {
  const config = yield* ServerConfig.ServerConfig;
  const named = Option.filter(flags.relay, (relay) => relay.trim() !== "");
  const stored = yield* storedRelay;
  const target = Option.map(named, Relay.readRelay);
  // The address of the relay it is on already changes nothing; a join link always joins again.
  const alreadyThere =
    Option.isSome(stored) &&
    (Option.isNone(target) ||
      (target.value?.joinLink === false && target.value.origin === stored.value.relayUrl));
  // Before the service changes, so a missing token or a typo stops the command early.
  const given =
    alreadyThere || Option.isNone(named)
      ? Option.none<Relay.RelayAccess>()
      : Option.some(yield* Relay.resolveRelayAccess(named.value));
  if (!(yield* bringUpService(flags))) return;

  let access = given;
  if (!alreadyThere && Option.isNone(access) && Relay.interactiveTerminal() && !flags.yes) {
    const answer = yield* askForRelay;
    if (answer !== "") access = Option.some(yield* Relay.resolveRelayAccess(answer));
  }
  if (!alreadyThere && Option.isNone(access)) {
    const up = yield* resolveHostCliHint("up", flags.baseDir);
    return yield* Console.log(
      `maevis runs on this computer. To use it from your other devices, run \`${up} <relay address or join link>\`.`,
    );
  }
  yield* Relay.withServer(
    config,
    Effect.fn(function* (client) {
      if (Option.isSome(access)) yield* Relay.joinRelay(client, access.value, flags);
      const status = yield* settledRelayStatus(client);
      yield* Console.log(Relay.describeRelay(status));
      if (status.configured && status.devices.length === 0) yield* Relay.showDeviceLink(client);
    }),
  );
});

export const upCommand = Command.make("up", {
  ...projectLocationFlags,
  relay: Argument.String("relay").pipe(
    Argument.withDescription(
      "Your relay's address, or a join link from Add a computer on one of your devices.",
    ),
    Argument.optional,
  ),
  name: Relay.relayNameFlag,
  yes: Flag.Boolean("yes").pipe(
    Flag.withDescription("Ask nothing. An update restarts maevis and stops running agent turns."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withShortDescription("Set up maevis on this computer and connect it to your relay."),
  Command.withDescription(
    "Set up maevis on this computer: run it in the background, connect it to your relay, and show a QR code for your first device. An address needs the relay's owner token: it asks, or reads MAEVIS_RELAY_OWNER_TOKEN. A join link needs nothing else. Run it again to check or repair the setup.",
  ),
  Command.withExamples([
    { command: "maevis up", description: "Set up, and ask for the relay." },
    {
      command: "maevis up relay.example.com",
      description: "Join your relay with its owner token.",
    },
    {
      command: "maevis up 'https://relay.example.com/join#...'",
      description: "Add this computer with a link from one of your devices.",
    },
    { command: "maevis status --json", description: "Read the setup from a script." },
  ]),
  Command.withHandler(
    Effect.fn("cli.up.run")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
      });
      yield* setUp(flags).pipe(
        // Quitting a prompt is an answer, not a failure.
        Effect.catchTags({ QuitError: () => Console.log("Stopped before joining a relay.") }),
        Effect.provide(
          CliService.layer(config).pipe(
            Layer.provideMerge(ServerConfig.layer(config)),
            Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
          ),
        ),
      );
    }),
  ),
);

interface Setup {
  readonly service: BootService.BootServiceStatus;
  /** Undefined while maevis is not running, since only the server knows. */
  readonly relay: MachineRelayStatus | undefined;
}

const readSetup = Effect.fn("cli.status.read")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const service = yield* (yield* BootService.BootService).status;
  const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
  return {
    service,
    relay: Option.isSome(running) ? yield* Relay.withServer(config, relayStatus) : undefined,
  } satisfies Setup;
});

const formatSetup = ({ service, relay }: Setup) =>
  [
    `Service: ${
      service.otherBaseDir !== undefined
        ? `installed for another maevis home, ${service.otherBaseDir}. Pass \`${BootService.formatBootServiceBaseDirOption(service.otherBaseDir)}\` to manage it.`
        : !service.supported
          ? "unavailable"
          : service.installed
            ? `installed · maevis@${service.installedVersion ?? packageJson.version}`
            : "not installed"
    }`,
    relay === undefined
      ? "maevis is not running on this computer. Start it with `maevis up`."
      : Relay.describeRelay(relay),
  ].join("\n");

/** `maevis status --json`, for scripts and agents. */
const setupJson = ({ service, relay }: Setup) =>
  JSON.stringify(
    {
      service: {
        supported: service.supported,
        installed: service.installed,
        installedVersion: service.installedVersion ?? null,
        otherBaseDir: service.otherBaseDir ?? null,
      },
      running: relay !== undefined,
      relay:
        relay?.configured === true
          ? {
              url: relay.relayUrl ?? null,
              name: relay.machineName ?? null,
              connected: relay.connected,
              problem: relay.problem,
              devices: relay.devices.map((device) => device.name),
            }
          : null,
    },
    null,
    2,
  );

export const statusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print the setup as JSON."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Show the background service, the relay and the devices that can connect.",
  ),
  Command.withExamples([
    { command: "maevis status", description: "Show the setup." },
    { command: "maevis status --json", description: "Print it for scripts and agents." },
  ]),
  Command.withHandler(
    Effect.fn("cli.status")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: flags.json,
      });
      const setup = yield* readSetup().pipe(
        Effect.provide(
          CliService.layer(config).pipe(Layer.provideMerge(ServerConfig.layer(config))),
        ),
      );
      yield* Console.log(flags.json ? setupJson(setup) : formatSetup(setup));
    }),
  ),
);
