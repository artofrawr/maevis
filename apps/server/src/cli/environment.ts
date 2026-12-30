import { AuthMcpClientAccess } from "@maevis/contracts/auth";
import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { ENVIRONMENT_NAME_MAX_LENGTH } from "@maevis/contracts/environment";
import {
  PeerLinkError,
  peerLinkFailureKind,
  type PeerLinkSummary,
} from "@maevis/contracts/peerLink";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { resolveServerEnvironmentLabel } from "../environment/ServerEnvironmentLabel.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerTransport from "../peer/PeerTransport.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { expandHomePath } from "../os-jank.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  authLocationFlags,
  baseDirFlag,
  type CliAuthLocationFlags,
  resolveCliAuthConfig,
} from "./config.ts";
import { readSettingsObject, resolveSettingsPaths, updateSettingsFile } from "./theme.ts";

/**
 * Links live in this environment's database and secret store, so these
 * commands work whether or not its server is running.
 */
const runWithPeerLinks = Effect.fn("environment.runWithPeerLinks")(function* <A, E>(
  flags: CliAuthLocationFlags,
  run: (links: PeerLinks.PeerLinks["Service"]) => Effect.Effect<A, E, PeerTransport.PeerTransport>,
  options?: { readonly quietLogs?: boolean },
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, options);
  return yield* PeerLinks.PeerLinks.pipe(
    Effect.flatMap(run),
    // A refused or unreachable link is an expected outcome: print its message, not a stack.
    Effect.catchIf(Schema.is(PeerLinkError), (error) =>
      Effect.fail(new CliError.UserError({ cause: error, userMessage: error.message })),
    ),
    Effect.provide(
      PeerLinks.layer.pipe(
        Layer.provide(PeerTransport.layerHttpClient),
        Layer.provideMerge(PeerTransport.layer),
        Layer.provide(Layer.mergeAll(ServerSecretStore.layer, SqlitePersistence.layerCliConfig)),
        Layer.provide(ServerEnvironment.layer.pipe(Layer.provide(ServerSecretStore.layer))),
        Layer.provide(
          ServerSettings.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                ServerSecretStore.layer,
                SqlitePersistence.layerCliConfig,
                ManagedPolicy.layer,
              ),
            ),
          ),
        ),
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(
          Layer.succeed(References.MinimumLogLevel, options?.quietLogs ? "Error" : config.logLevel),
        ),
      ),
    ),
  );
});

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Emit JSON instead of human-readable output."),
  Flag.withDefault(false),
);

const encodeLinks = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.toEncoded(Schema.Unknown))),
);

const formatLinks = (links: ReadonlyArray<PeerLinkSummary>) =>
  links.length === 0
    ? "No linked environments.\n"
    : `${links
        .map(
          (link) =>
            `${link.label} (${link.environmentId})\n  ${link.status}, access ${link.access}, expires ${DateTime.formatIso(link.expiresAt)}\n  ${link.urls.join(", ")}${link.lastError === null ? "" : `\n  last error: ${link.lastError}`}`,
        )
        .join("\n\n")}\n`;

export class EnvironmentLinkUsageError extends Schema.TaggedError<EnvironmentLinkUsageError>()(
  "EnvironmentLinkUsageError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class EnvironmentLinkBatchError extends Schema.TaggedError<EnvironmentLinkBatchError>()(
  "EnvironmentLinkBatchError",
  { failed: Schema.Number, total: Schema.Number },
) {
  override get message(): string {
    return `${this.failed} of ${this.total} environments were not linked.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

/** Pairings a batch opens at once, so a fleet is not signed in to all at the same moment. */
const LINK_BATCH_CONCURRENCY = 4;

const FAILURE_KIND_LABELS = {
  unreachable: "unreachable",
  code_refused: "code refused",
  wrong_environment: "wrong environment answered",
  other: "failed",
} as const;

/** One `<machine> <pairing-code>` per line; blank lines and `#` comments are skipped. */
const parseLinkBatch = (text: string) =>
  text.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith("#")) return [];
    // A machine's name may hold spaces; a pairing code never does.
    const [, machine, pairingCode] = /^(.+?)\s+(\S+)$/.exec(line) ?? [];
    return [{ line: index + 1, machine, pairingCode }];
  });

/** An address may hold a username, password or query, and stdout is kept in logs. */
const entryName = (machine = "") =>
  /^[a-z][a-z\d+.-]*:/i.test(machine) ? (URL.parse(machine)?.origin ?? "that address") : machine;

/** Where `name` answers: a machine on the relay, or another maevis on this computer by address. */
const machineUrl = Effect.fn("environment.machineUrl")(function* (name: string) {
  if (/^https?:/i.test(name)) return name;
  const machines = yield* (yield* PeerTransport.PeerTransport).machines;
  const wanted = name.trim().toLowerCase();
  const [match, ...others] = machines.filter((machine) => machine.name.toLowerCase() === wanted);
  if (match !== undefined && others.length === 0) return match.url;
  return yield* new PeerLinkError({
    reason: "unreachable",
    message:
      match !== undefined
        ? `Several machines on your relay are called ${name}. Rename one, or link it in Settings.`
        : machines.length === 0
          ? "This machine sees no others on a relay. Put both on your relay first: `maevis up`."
          : `No machine on your relay is called ${name}. There are: ${machines.map((machine) => machine.name).join(", ")}.`,
  });
});

const linkBatch = Effect.fn("environment.linkBatch")(function* (
  links: PeerLinks.PeerLinks["Service"],
  text: string,
  access: AuthMcpClientAccess,
) {
  const entries = parseLinkBatch(text);
  if (entries.length === 0) {
    return yield* new EnvironmentLinkUsageError({
      detail: "Nothing to link: expected lines of `<machine> <pairing-code>`.",
    });
  }
  const linkMachine = (machine: string, pairingCode: string) =>
    machineUrl(machine).pipe(
      Effect.flatMap((url) => links.linkUnlessLinked({ url, pairingCode, access })),
    );
  // Results never include a pairing code, only where it was sent.
  const outcomes = yield* Effect.forEach(
    entries,
    (entry) =>
      entry.machine === undefined || entry.pairingCode === undefined
        ? Effect.succeed({
            linked: false,
            text: `line ${entry.line}: failed: expected \`<machine> <pairing-code>\``,
          })
        : linkMachine(entry.machine, entry.pairingCode).pipe(
            Effect.map(({ link, alreadyLinked }) => ({
              linked: true,
              text: alreadyLinked
                ? `${entryName(entry.machine)}: already linked as ${link.label} (${link.environmentId}), left as it is`
                : `${entryName(entry.machine)}: linked ${link.label} (${link.environmentId}) with ${link.access} access`,
            })),
            Effect.catch((error) =>
              Effect.succeed({
                linked: false,
                text: `${entryName(entry.machine)}: ${FAILURE_KIND_LABELS[peerLinkFailureKind(error)]}: ${error.message}`,
              }),
            ),
          ),
    { concurrency: LINK_BATCH_CONCURRENCY },
  );
  const failed = outcomes.filter((outcome) => !outcome.linked).length;
  yield* Console.log(
    `${outcomes.map((outcome) => outcome.text).join("\n")}\n\n${outcomes.length - failed} of ${outcomes.length} linked.\n`,
  );
  if (failed > 0) {
    return yield* new EnvironmentLinkBatchError({ failed, total: outcomes.length });
  }
});

const readLinkBatch = Effect.fn("environment.readLinkBatch")(function* (from: string) {
  if (from === "-") {
    return yield* Stdio.Stdio.pipe(
      Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
    );
  }
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(yield* expandHomePath(from));
});

const environmentLinkCommand = Command.make("link", {
  ...authLocationFlags,
  machine: Argument.String("machine").pipe(
    Argument.withDescription(
      "The other machine, by its name on your relay. For a second maevis on this computer, its address.",
    ),
    Argument.optional,
  ),
  pairingCode: Flag.String("pairing-code").pipe(
    Flag.withDescription(
      "A pairing code from the other environment (`maevis auth pairing create` there).",
    ),
    Flag.optional,
  ),
  from: Flag.String("from").pipe(
    Flag.withDescription(
      "Link several environments: a file with one `<machine> <pairing-code>` per line, or - for stdin. Environments already linked are left as they are.",
    ),
    Flag.optional,
  ),
  access: Flag.Literals("access", AuthMcpClientAccess.literals).pipe(
    Flag.withDescription(
      "What this environment's agents may do there: read-only, or the broadest runtime mode.",
    ),
    Flag.withDefault("approval-required" as const),
  ),
}).pipe(
  Command.withDescription(
    "Link another maevis environment, so agents here can work there. It shows up there under Clients in Settings → Sharing & access, where it can be revoked.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      if (Option.isSome(flags.from)) {
        if (Option.isSome(flags.machine) || Option.isSome(flags.pairingCode)) {
          return yield* new EnvironmentLinkUsageError({
            detail: "--from takes its machines and pairing codes from the file.",
          });
        }
        const text = yield* readLinkBatch(flags.from.value);
        return yield* runWithPeerLinks(flags, (links) => linkBatch(links, text, flags.access));
      }
      if (Option.isNone(flags.machine) || Option.isNone(flags.pairingCode)) {
        return yield* new EnvironmentLinkUsageError({
          detail: "Give a machine and --pairing-code, or --from <file>.",
        });
      }
      const machine = flags.machine.value;
      const pairingCode = flags.pairingCode.value;
      return yield* runWithPeerLinks(flags, (links) =>
        Effect.gen(function* () {
          const linked = yield* links.link({
            url: yield* machineUrl(machine),
            pairingCode,
            access: flags.access,
          });
          yield* Console.log(
            `Linked ${linked.label} (${linked.environmentId}) with ${linked.access} access, until ${DateTime.formatIso(linked.expiresAt)}.\n`,
          );
        }),
      );
    }),
  ),
);

const environmentListCommand = Command.make("list", { ...authLocationFlags, json: jsonFlag }).pipe(
  Command.withDescription("List linked environments and whether each answers now."),
  Command.withHandler((flags) =>
    runWithPeerLinks(
      flags,
      (links) =>
        Effect.gen(function* () {
          const listed = yield* links.list;
          yield* Console.log(flags.json ? `${yield* encodeLinks(listed)}\n` : formatLinks(listed));
        }),
      { quietLogs: flags.json },
    ),
  ),
);

const environmentUnlinkCommand = Command.make("unlink", {
  ...authLocationFlags,
  environmentId: Argument.String("environment-id").pipe(
    Argument.withDescription("The linked environment's id, from `maevis environment list`."),
    Argument.withSchema(Schema.String.pipe(Schema.decodeTo(Schema.toType(EnvironmentId)))),
  ),
}).pipe(
  Command.withDescription(
    "Forget a linked environment here, and end its session there when that environment answers.",
  ),
  Command.withHandler((flags) =>
    runWithPeerLinks(flags, (links) =>
      Effect.gen(function* () {
        const { removed, endedThere } = yield* links.unlink(flags.environmentId);
        yield* Console.log(
          !removed
            ? `No linked environment ${flags.environmentId}.\n`
            : endedThere
              ? `Forgot ${flags.environmentId} and ended its session there.\n`
              : `Forgot ${flags.environmentId}. It did not answer, so revoke it in that environment's Sharing & access to end its session there.\n`,
        );
      }),
    ),
  ),
);

export class EnvironmentNameUsageError extends Schema.TaggedError<EnvironmentNameUsageError>()(
  "EnvironmentNameUsageError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

/**
 * Writes `environmentName` in settings.json, so it works with the server stopped; a running
 * server reads the file as it is saved and renames itself on every connected client.
 */
const environmentNameCommand = Command.make("name", {
  baseDir: baseDirFlag,
  reset: Flag.Boolean("reset").pipe(
    Flag.withDescription("Use the machine's name again."),
    Flag.withDefault(false),
  ),
  name: Argument.String("name").pipe(
    Argument.withDescription("The new name. Leave it out to show the current one."),
    Argument.optional,
  ),
}).pipe(
  Command.withDescription("Show or change this environment's name on every device."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const { settingsPath } = yield* resolveSettingsPaths(flags.baseDir);
      const name = Option.map(flags.name, (value) => value.trim());
      if (flags.reset && Option.isSome(name)) {
        return yield* new EnvironmentNameUsageError({
          detail: "Pass a name or --reset, not both.",
        });
      }
      if (flags.reset) {
        yield* updateSettingsFile(settingsPath, ({ environmentName: _name, ...rest }) => rest);
        yield* Console.log("This environment uses its machine name again.\n");
        return;
      }
      if (Option.isNone(name)) {
        const { settings } = yield* readSettingsObject(settingsPath);
        const saved =
          typeof settings.environmentName === "string" ? settings.environmentName.trim() : "";
        if (saved.length > 0) {
          yield* Console.log(`${saved}\n`);
          return;
        }
        const machineName = yield* resolveServerEnvironmentLabel({ cwdBaseName: "" }).pipe(
          Effect.provide(ProcessRunner.layer),
        );
        yield* Console.log(`${machineName} (the machine name)\n`);
        return;
      }
      if (name.value.length === 0 || name.value.length > ENVIRONMENT_NAME_MAX_LENGTH) {
        return yield* new EnvironmentNameUsageError({
          detail: `Use a name of 1 to ${ENVIRONMENT_NAME_MAX_LENGTH} characters, or --reset for the machine name.`,
        });
      }
      yield* updateSettingsFile(settingsPath, (settings) => ({
        ...settings,
        environmentName: name.value,
      }));
      yield* Console.log(`Renamed this environment to ${name.value}.\n`);
    }),
  ),
);

export const environmentCommand = Command.make("environment").pipe(
  Command.withDescription(
    "Name this environment, or link other maevis environments so agents here can work there.",
  ),
  Command.withSubcommands([
    environmentNameCommand,
    environmentLinkCommand,
    environmentListCommand,
    environmentUnlinkCommand,
  ]),
);
