import { AuthAccessReadScope, AuthAccessWriteScope } from "@maevis/contracts/auth";
import { EnvironmentHttpBadRequestError } from "@maevis/contracts/environmentConnectHttp";
import type { MachineRelayStatus } from "@maevis/contracts/environmentHttp";
import { readJoinLink, relayOrigin } from "@maevis/relay-link";
import * as HostProcess from "@maevis/shared/HostProcess";
import { buildPairingAppLink } from "@maevis/shared/remote";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { renderTerminalQrCode } from "../startupAccess.ts";
import { authLocationFlags, type CliAuthLocationFlags, resolveCliAuthConfig } from "./config.ts";
import * as RunningServer from "./runningServer.ts";

const isBadRequest = Schema.is(EnvironmentHttpBadRequestError);

export const userError = (userMessage: string, cause?: unknown) =>
  new CliError.UserError({ cause, userMessage });

export const interactiveTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

// Joining a relay waits for that relay, so this is longer than one local request takes.
const SERVER_REPLY_TIMEOUT = Duration.minutes(1);

/** Everything here needs the running server, which holds the connection to the relay. */
export const withServer = Effect.fn("relay.withServer")(function* <A, E, R>(
  config: ServerConfig.ServerConfig["Service"],
  run: (client: RunningServer.ServerClient) => Effect.Effect<A, E, R>,
) {
  return yield* Effect.gen(function* () {
    const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(running)) {
      return yield* userError("maevis is not running on this computer. Start it with `maevis up`.");
    }
    const client = yield* RunningServer.serverClient(running.value.origin, [
      AuthAccessReadScope,
      AuthAccessWriteScope,
    ]);
    return yield* run(client).pipe(
      Effect.timeoutOrElse({
        duration: SERVER_REPLY_TIMEOUT,
        orElse: () => Effect.fail(userError("maevis did not answer in time. Try again.")),
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.catchIf(isBadRequest, (error) => Effect.fail(userError(error.message, error))),
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provideMerge(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
      ),
    ),
  );
});

const withServerOf = Effect.fn("relay.withServerOf")(function* <A, E, R>(
  flags: CliAuthLocationFlags,
  run: (client: RunningServer.ServerClient) => Effect.Effect<A, E, R>,
) {
  const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
    quietLogs: true,
  });
  return yield* withServer(config, run);
});

export const describeRelay = (status: MachineRelayStatus): string =>
  status.configured
    ? [
        `${status.machineName ?? "This computer"} on ${status.relayUrl ?? "a relay"}: ${
          status.connected ? "connected" : `not connected (${status.problem ?? "connecting"})`
        }`,
        ...(status.devices.length === 0
          ? ["No devices yet. Add one with `maevis pair`."]
          : [
              "Devices:",
              ...status.devices.map(
                (device) =>
                  `  ${device.name}${device.source === "paired" ? " (this computer only)" : ""}`,
              ),
            ]),
      ].join("\n")
    : "This computer is not on a relay. Add it with `maevis up`.";

/** How to get onto a relay: a join link brings its own access, an address needs the owner token. */
export interface RelayAccess {
  readonly relayUrl: string;
  readonly ownerToken: Option.Option<Redacted.Redacted>;
}

/** Undefined for text that is neither a relay address nor a join link. */
export const readRelay = (
  text: string,
): { readonly origin: string; readonly joinLink: boolean } | undefined => {
  try {
    return { origin: relayOrigin(text), joinLink: readJoinLink(text) !== null };
  } catch {
    return undefined;
  }
};

export const NOT_A_RELAY = "That is not a relay address or a join link.";

/** Asks for the owner token only when `relay` needs one, and never without a terminal. */
export const resolveRelayAccess = Effect.fn("relay.resolveRelayAccess")(function* (relay: string) {
  const target = readRelay(relay);
  if (target === undefined) return yield* userError(NOT_A_RELAY);
  if (target.joinLink) return { relayUrl: relay, ownerToken: Option.none() } satisfies RelayAccess;
  const preset = yield* Config.Redacted("MAEVIS_RELAY_OWNER_TOKEN").pipe(Config.option);
  if (Option.isSome(preset)) return { relayUrl: relay, ownerToken: preset } satisfies RelayAccess;
  if (!interactiveTerminal()) {
    return yield* userError(
      "Set MAEVIS_RELAY_OWNER_TOKEN to the relay's owner token, or pass a join link from Add a computer on one of your devices.",
    );
  }
  const token = yield* Prompt.run(Prompt.Password({ message: `Owner token of ${target.origin}` }));
  return { relayUrl: relay, ownerToken: Option.some(token) } satisfies RelayAccess;
});

export const joinRelay = Effect.fn("relay.joinRelay")(function* (
  client: RunningServer.ServerClient,
  access: RelayAccess,
  options: { readonly name: Option.Option<string>; readonly reset?: boolean },
) {
  const hostname = yield* HostProcess.Hostname;
  return yield* client.machineRelay.setup({
    headers: {},
    payload: {
      relayUrl: access.relayUrl,
      ...Option.match(access.ownerToken, {
        onNone: () => ({}),
        onSome: (token) => ({ ownerToken: Redacted.value(token) }),
      }),
      name: Option.getOrElse(options.name, () => hostname.replace(/\.local$/, "")),
      ...(options.reset === true ? { reset: true } : {}),
    },
  });
});

/** Prints the link and QR code that let one device in. */
export const showDeviceLink = Effect.fn("relay.showDeviceLink")(function* (
  client: RunningServer.ServerClient,
) {
  const { url, expiresAt } = yield* client.machineRelay.pairingLink({ headers: {} });
  yield* Console.log(
    [
      renderTerminalQrCode(url),
      "",
      "Scan the code with your phone, or open the link on the device you want to add.",
      `Link: ${url}`,
      `App link: ${buildPairingAppLink(url)}`,
      `Works once, until ${DateTime.formatIso(expiresAt)}. Anyone with it can use this computer.`,
    ].join("\n"),
  );
});

export const relayNameFlag = Flag.String("name").pipe(
  Flag.withDescription("What your devices call this computer. Default: its host name."),
  Flag.optional,
);

const setupCommand = Command.make("setup", {
  ...authLocationFlags,
  relay: Argument.String("relay").pipe(
    Argument.withDescription("Your relay's address, such as `relay.example.com`, or a join link."),
  ),
  name: relayNameFlag,
  reset: Flag.Boolean("reset").pipe(
    Flag.withDescription("Forget every device this computer trusts and give it a new key."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Put this computer on your relay. An address needs the relay's owner token: it asks, or reads MAEVIS_RELAY_OWNER_TOKEN.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const access = yield* resolveRelayAccess(flags.relay);
      const status = yield* withServerOf(flags, (client) => joinRelay(client, access, flags));
      yield* Console.log(describeRelay(status));
    }),
  ),
);

const DEVICE_LINK_DESCRIPTION =
  "Show a link and QR code that let one device, such as your phone, use this computer.";
const runDeviceLink = (flags: CliAuthLocationFlags) => withServerOf(flags, showDeviceLink);

const linkCommand = Command.make("link", { ...authLocationFlags }).pipe(
  Command.withDescription(`${DEVICE_LINK_DESCRIPTION} Same as \`maevis pair\`.`),
  Command.withHandler((flags) => runDeviceLink(flags)),
);

export const pairCommand = Command.make("pair", { ...authLocationFlags }).pipe(
  Command.withDescription(DEVICE_LINK_DESCRIPTION),
  Command.withHandler((flags) => runDeviceLink(flags)),
);

const statusCommand = Command.make("status", { ...authLocationFlags }).pipe(
  Command.withDescription("Show whether this computer is connected, and which devices can use it."),
  Command.withHandler((flags) =>
    withServerOf(flags, (client) => client.machineRelay.status({ headers: {} })).pipe(
      Effect.flatMap((status) => Console.log(describeRelay(status))),
    ),
  ),
);

const leaveCommand = Command.make("leave", { ...authLocationFlags }).pipe(
  Command.withDescription("Take this computer off its relay."),
  Command.withHandler((flags) =>
    withServerOf(flags, (client) => client.machineRelay.leave({ headers: {} })).pipe(
      Effect.andThen(Console.log("This computer is off the relay.")),
    ),
  ),
);

export const relayCommand = Command.make("relay").pipe(
  Command.withDescription("Reach this computer from your other devices through your own relay."),
  Command.withSubcommands([setupCommand, linkCommand, statusCommand, leaveCommand]),
);
