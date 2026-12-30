import * as NodeSqlite from "node:sqlite";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { m } from "../i18n/messages.ts";
import { BACKEND_QUIT_STOP_TIMEOUT } from "./DesktopBackendManager.ts";

// The fields of the server's `server-runtime.json` that identify the owner of a maevis home.
const HomeOwnerRuntimeState = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  serviceManaged: Schema.optional(Schema.Boolean),
  serverVersion: Schema.optional(Schema.String),
});
export type HomeOwner = typeof HomeOwnerRuntimeState.Type;

const decodeHomeOwner = Schema.decodeUnknownOption(Schema.fromJsonString(HomeOwnerRuntimeState));

/** Signal 0 only probes existence; EPERM still means alive. */
const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/**
 * Whether a server holds the maevis home's ownership lock (an exclusive transaction on
 * `server-owner.sqlite`). A read-only read is refused with SQLITE_BUSY only while it is held.
 */
const isHomeOwnershipLocked = Effect.fn("DesktopHomeOwner.isHomeOwnershipLocked")(function* () {
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const lockPath = path.join(stateDir, "server-owner.sqlite");
  return yield* Effect.sync(() => {
    try {
      const db = new NodeSqlite.DatabaseSync(lockPath, { readOnly: true });
      try {
        db.exec("PRAGMA busy_timeout = 0");
        db.prepare("SELECT count(*) FROM sqlite_master").get();
        return false;
      } finally {
        db.close();
      }
    } catch (cause) {
      // Anything but SQLITE_BUSY (a missing file included) leaves the decision to the backend.
      return cause instanceof Error && "errcode" in cause && cause.errcode === 5;
    }
  });
});

// A quitting app's backend holds the lock until it exits, which can outlast the relaunch of an update.
const HOME_OWNERSHIP_RELEASE_GRACE = Duration.sum(BACKEND_QUIT_STOP_TIMEOUT, Duration.seconds(3));
const HOME_OWNERSHIP_RELEASE_POLL_INTERVAL = Duration.millis(250);

/** Whether the ownership lock is free, or frees within the grace a shutting-down server needs. */
export const awaitHomeOwnershipRelease = Effect.fn("DesktopHomeOwner.awaitHomeOwnershipRelease")(
  function* () {
    while (yield* isHomeOwnershipLocked()) {
      yield* Effect.sleep(HOME_OWNERSHIP_RELEASE_POLL_INTERVAL);
    }
    return true;
  },
  Effect.timeoutOrElse({
    duration: HOME_OWNERSHIP_RELEASE_GRACE,
    orElse: () => Effect.succeed(false),
  }),
);

/** The live server recorded as owning the desktop's maevis home. Only call once the ownership lock is known held: a live PID alone may be reused. */
export const readLiveHomeOwner = Effect.fn("DesktopHomeOwner.readLiveHomeOwner")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const raw = yield* fs
    .readFileString(path.join(stateDir, "server-runtime.json"))
    .pipe(Effect.option);
  return Option.flatMap(raw, decodeHomeOwner).pipe(
    Option.filter((owner) => isProcessAlive(owner.pid)),
  );
});

/**
 * For a home whose owner is unknown. `baseDir` is the maevis home itself (not its `userdata`), or null
 * when the backend's home is not known here, as for a WSL distro without an absolute MAEVIS_HOME.
 */
export const unknownHomeOwnerMessage = (baseDir: string | null): string =>
  baseDir === null
    ? m(
        msg(
          "Another Maevis server, such as the background service, is using this data directory, or an older background service is set up for it. Stop that server or try `maevis update`. If the older launcher cannot update, run `maevis service uninstall` and optionally reinstall with `maevis service install` from a current CLI. Use `npx maevis@latest` if `maevis` is missing or outdated, and pass `--base-dir` with the service's Maevis home to each command. Then reopen Maevis. You can also set a separate MAEVIS_HOME and pair with the running server.",
        ),
      )
    : m(
        msg`Another Maevis server, such as the background service, is using this data directory, or an older background service is set up for it. Stop that server or try \`maevis update\`. If the older launcher cannot update, run \`maevis service uninstall\` and optionally reinstall with \`maevis service install\` from a current CLI. Use \`npx maevis@latest\` if \`maevis\` is missing or outdated, and pass \`${{ flag: `--base-dir "${baseDir}"` }}\` to each command. Then reopen Maevis. You can also set a separate MAEVIS_HOME and pair with the running server.`,
      );

/** `baseDir` is the maevis home itself, not its `userdata` state directory. */
export const homeOwnedMessage = (owner: Option.Option<HomeOwner>, baseDir: string): string => {
  const uninstallCommand = `maevis service uninstall --base-dir "${baseDir}"`;
  return Option.match(owner, {
    onNone: () => unknownHomeOwnerMessage(baseDir),
    onSome: (owner) => {
      const variables = {
        pid: String(owner.pid),
        port: String(owner.port),
        version: owner.serverVersion ?? "",
      };
      if (owner.serviceManaged) {
        return owner.serverVersion
          ? m(
              msg`The Maevis background service is using this Maevis home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}, version ${{ version: variables.version }}). Stop it with \`${{ command: uninstallCommand }}\` and reopen Maevis. You can also set a separate MAEVIS_HOME and pair with the running server.`,
            )
          : m(
              msg`The Maevis background service is using this Maevis home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). Stop it with \`${{ command: uninstallCommand }}\` and reopen Maevis. You can also set a separate MAEVIS_HOME and pair with the running server.`,
            );
      }
      return owner.serverVersion
        ? m(
            msg`Another Maevis server (for example \`maevis serve\`) is using this Maevis home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}, version ${{ version: variables.version }}). Stop that server and reopen Maevis. You can also set a separate MAEVIS_HOME and pair with the running server.`,
          )
        : m(
            msg`Another Maevis server (for example \`maevis serve\`) is using this Maevis home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). Stop that server and reopen Maevis. You can also set a separate MAEVIS_HOME and pair with the running server.`,
          );
    },
  });
};

export const TURN_OFF_LOCAL_ENVIRONMENT_RESPONSE = 0;

/** Offers to open without a local server while the background service owns this maevis home. */
export const serviceOwnedHomePrompt = (): Electron.MessageBoxOptions => ({
  type: "warning",
  message: m(msg("Turn off local environment?")),
  detail: m(
    msg(
      "The background service is already running, so Maevis can't start its own server. The service keeps running, and you can connect to it in Settings → Environments.",
    ),
  ),
  buttons: [m(msg("Turn off and open")), m(msg({ context: "button, quits the app" })`Quit`)],
  defaultId: TURN_OFF_LOCAL_ENVIRONMENT_RESPONSE,
  cancelId: 1,
});
