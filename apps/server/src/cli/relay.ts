import { AuthAccessReadScope, AuthAccessWriteScope } from "@maevis/contracts/auth";
import { EnvironmentHttpBadRequestError } from "@maevis/contracts/environmentConnectHttp";
import type { MachineRelayStatus } from "@maevis/contracts/environmentHttp";
import * as HostProcess from "@maevis/shared/HostProcess";
import { buildPairingAppLink } from "@maevis/shared/remote";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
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

/** Everything here needs the running server, which holds the connection to the relay. */
const withServer = Effect.fn("relay.withServer")(function* <A, E, R>(
  flags: CliAuthLocationFlags,
  run: (client: RunningServer.ServerClient) => Effect.Effect<A, E, R>,
) {
  const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
    quietLogs: true,
  });
  return yield* Effect.gen(function* () {
    const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(running)) {
      return yield* new CliError.UserError({
        cause: undefined,
        userMessage: "maevis is not running on this machine. Start it with `maevis serve`.",
      });
    }
    const client = yield* RunningServer.serverClient(running.value.origin, [
      AuthAccessReadScope,
      AuthAccessWriteScope,
    ]);
    return yield* run(client);
  }).pipe(
    Effect.scoped,
    Effect.catchIf(isBadRequest, (error) =>
      Effect.fail(new CliError.UserError({ cause: error, userMessage: error.message })),
    ),
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provideMerge(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
      ),
    ),
  );
});

const describe = (status: MachineRelayStatus): string =>
  status.configured
    ? [
        `${status.machineName ?? "This machine"} on ${status.relayUrl ?? "a relay"}: ${
          status.connected ? "connected" : `not connected (${status.problem ?? "connecting"})`
        }`,
        ...(status.devices.length === 0
          ? ["No devices yet. Add one with `maevis relay link`."]
          : [
              "Devices:",
              ...status.devices.map(
                (device) =>
                  `  ${device.name}${device.source === "paired" ? " (this machine only)" : ""}`,
              ),
            ]),
      ].join("\n")
    : "This machine is not on a relay. Add it with `maevis relay setup <address>`.";

const setupCommand = Command.make("setup", {
  ...authLocationFlags,
  relay: Argument.String("address").pipe(
    Argument.withDescription("Your relay, such as `relay.example.com`."),
  ),
  name: Flag.String("name").pipe(
    Flag.withDescription("What your devices call this machine. Default: its host name."),
    Flag.optional,
  ),
  reset: Flag.Boolean("reset").pipe(
    Flag.withDescription("Forget every device this machine trusts and give it a new key."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Put this machine on your relay. Asks for the relay's owner token, or reads MAEVIS_RELAY_OWNER_TOKEN.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const preset = yield* Config.Redacted("MAEVIS_RELAY_OWNER_TOKEN").pipe(Config.option);
      const token = Option.isSome(preset)
        ? preset.value
        : yield* Prompt.run(Prompt.Password({ message: "Owner token" }));
      const hostname = yield* HostProcess.Hostname;
      const status = yield* withServer(flags, (client) =>
        client.machineRelay.setup({
          headers: {},
          payload: {
            relayUrl: flags.relay,
            ownerToken: Redacted.value(token),
            name: Option.getOrElse(flags.name, () => hostname.replace(/\.local$/, "")),
            ...(flags.reset ? { reset: true } : {}),
          },
        }),
      );
      yield* Console.log(
        `${status.machineName ?? "This machine"} is on ${status.relayUrl ?? "the relay"}. Add a device with \`maevis relay link\`.`,
      );
    }),
  ),
);

const linkCommand = Command.make("link", { ...authLocationFlags }).pipe(
  Command.withDescription("Show a link and QR code that let one device use this machine."),
  Command.withHandler((flags) =>
    withServer(flags, (client) => client.machineRelay.pairingLink({ headers: {} })).pipe(
      Effect.flatMap(({ url, expiresAt }) =>
        Console.log(
          [
            renderTerminalQrCode(url),
            "",
            `Link: ${url}`,
            `App link: ${buildPairingAppLink(url)}`,
            `Works once, until ${DateTime.formatIso(expiresAt)}. Anyone with it can use this machine.`,
          ].join("\n"),
        ),
      ),
    ),
  ),
);

const statusCommand = Command.make("status", { ...authLocationFlags }).pipe(
  Command.withDescription("Show whether this machine is connected, and which devices can use it."),
  Command.withHandler((flags) =>
    withServer(flags, (client) => client.machineRelay.status({ headers: {} })).pipe(
      Effect.flatMap((status) => Console.log(describe(status))),
    ),
  ),
);

const leaveCommand = Command.make("leave", { ...authLocationFlags }).pipe(
  Command.withDescription("Take this machine off its relay."),
  Command.withHandler((flags) =>
    withServer(flags, (client) => client.machineRelay.leave({ headers: {} })).pipe(
      Effect.andThen(Console.log("This machine is off the relay.")),
    ),
  ),
);

export const relayCommand = Command.make("relay").pipe(
  Command.withDescription("Reach this machine from your other devices through your own relay."),
  Command.withSubcommands([setupCommand, linkCommand, statusCommand, leaveCommand]),
);
