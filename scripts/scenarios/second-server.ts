// A second maevis server for scenarios that need another machine: its own maevis home, the replay
// agent, and a pairing token that `addSecondComputer` gives to the open app.
import type { Browser } from "@e2e-dev/web";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@maevis/shared/HostProcess";
import * as NetService from "@maevis/shared/Net";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Path from "effect/Path";

import { APP_DIR, MAEVIS_HOME } from "../e2e.config.ts";
import { ScenarioError } from "./shell.ts";
import { prepareHome, SCENARIO_MACHINE_ENV, start } from "./start-app.ts";

/** Inside the first home, so its Git repositories go when the app stops. */
export const SECOND_HOME = `${MAEVIS_HOME}/second-environment`;

/** A second server on its own maevis home, running until interrupted. `--dev-url` admits the web
 * origin through CORS and registers the replay agent; `paired` gets what `addSecondComputer` needs. */
const runSecondServer = Effect.fn("scenario.secondServer")(function* (
  devUrl: string,
  paired: (target: { readonly host: string; readonly token: string }) => void,
) {
  const path = yield* Path.Path;
  const node = yield* HostProcess.ExecutablePath;
  const hostEnvironment = yield* HostProcess.Environment;
  const port = yield* (yield* NetService.NetService).reserveLoopbackPort();
  yield* prepareHome(SECOND_HOME);
  const token = yield* Deferred.make<string>();
  const server = yield* start({
    cwd: APP_DIR,
    command: node,
    args: [
      "apps/server/src/bin.ts",
      "serve",
      "--port",
      String(port),
      "--base-dir",
      SECOND_HOME,
      "--dev-url",
      devUrl,
    ],
    env: {
      PATH: `${path.join(SECOND_HOME, "bin")}:${hostEnvironment.PATH ?? ""}`,
      HOME: hostEnvironment.HOME,
      MAEVIS_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
      ...SCENARIO_MACHINE_ENV,
    },
    onLine: (line) => {
      const value = /^Open on this computer: \S+#token=(\S+)/.exec(line)?.[1];
      return value === undefined ? Effect.void : Deferred.succeed(token, value).pipe(Effect.asVoid);
    },
  });
  // A server that exits before printing its token never will: fail instead of waiting forever.
  const exited = server.exitCode.pipe(
    Effect.flatMap(
      (code) =>
        new ScenarioError({ message: `The second server exited with code ${code} at startup.` }),
    ),
  );
  paired({
    host: `http://127.0.0.1:${port}`,
    token: yield* Effect.raceFirst(Deferred.await(token), exited),
  });
  return yield* Effect.never;
});

/** Adds the second server to the signed-in app that is open. Users add a computer through a relay. */
export async function addSecondComputer(
  browser: Pick<Browser, "evaluate">,
  { host, token }: { readonly host: string; readonly token: string },
) {
  const appStarted = () =>
    browser.evaluate(async () => {
      for (let frames = 0; !("maevisDev" in globalThis) && frames < 3_600; frames += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return "maevisDev" in globalThis;
    });
  // Vite reloads the page once when it finds new dependencies, which ends the first look.
  const started = await appStarted().catch(appStarted);
  if (!started) throw new Error("The app did not start.");
  await browser.evaluate(async (pairingUrl) => {
    const app = globalThis as unknown as {
      readonly maevisDev: { readonly addComputer: (link: string) => Promise<void> };
    };
    await app.maevisDev.addComputer(pairingUrl);
    return null;
  }, `${host}/pair#token=${token}`);
}

/** Starts the second server for the web app at `devUrl`. `ready` settles with its pairing input. */
export function startSecondServer(devUrl: string) {
  const pairing = Promise.withResolvers<{ readonly host: string; readonly token: string }>();
  const server = Effect.runFork(
    runSecondServer(devUrl, pairing.resolve).pipe(
      Effect.scoped,
      Effect.provide([NodeServices.layer, NetService.layer]),
    ),
  );
  server.addObserver((exit) =>
    pairing.reject(
      Exit.isFailure(exit) ? Cause.squash(exit.cause) : new Error("The second server stopped."),
    ),
  );
  return { ready: pairing.promise, stop: () => Effect.runPromise(Fiber.interrupt(server)) };
}
