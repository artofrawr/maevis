import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@maevis/shared/HostProcess";
import * as NetService from "@maevis/shared/Net";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";
import * as Command from "effect/cli/Command";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { pairCommand } from "./relay.ts";
import { statusCommand, upCommand } from "./up.ts";

const SERVICE: BootService.BootServiceStatus = {
  supported: true,
  installed: true,
  current: true,
  unitPath: "/home/me/.config/systemd/user/maevis.service",
  logPath: "/home/me/.maevis/userdata/logs/boot-service.log",
};
const JOIN_LINK = "https://relay.example.com/join#i=invite&s=secret&l=1.AAAA.AAAA";
const DEVICE_LINK = "https://relay.example.com/pair#p=one-use";

// Prompts run only when both streams are terminals.
const asTerminal = Effect.acquireRelease(
  Effect.sync(() =>
    [process.stdin, process.stdout].map((stream) => {
      const descriptor = Object.getOwnPropertyDescriptor(stream, "isTTY");
      Object.defineProperty(stream, "isTTY", { configurable: true, value: true });
      return { stream, descriptor };
    }),
  ),
  (saved) =>
    Effect.sync(() => {
      for (const { stream, descriptor } of saved) {
        if (descriptor === undefined) Reflect.deleteProperty(stream, "isTTY");
        else Object.defineProperty(stream, "isTTY", descriptor);
      }
    }),
);

const key = (name: string, input = Option.none<string>()): Terminal.UserInput => ({
  input,
  key: { name, ctrl: false, meta: false, shift: false },
});

/** Answers each question in turn, one key press at a time. */
const answering = (answers: ReadonlyArray<ReadonlyArray<Terminal.UserInput>>) => {
  const left = [...answers];
  return Terminal.make({
    columns: Effect.succeed(80),
    rows: Effect.succeed(24),
    size: Queue.unbounded<Terminal.Size, Cause.Done>(),
    readInput: Effect.gen(function* () {
      const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
      yield* Queue.offerAll(input, left.shift() ?? []);
      return input;
    }),
    readLine: Effect.succeed(""),
    display: () => Effect.void,
  });
};
const typed = (text: string) => [...text].map((char) => key(char, Option.some(char)));
const ENTER = key("enter");

/** A running server on the relay named in the setup it was sent, or on `relayUrl`. */
const fakeServer = (relayUrl?: string, devices: ReadonlyArray<string> = []) => {
  const setups: Array<unknown> = [];
  let current = relayUrl;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname === "/api/relay/pairing-link") {
      return Response.json({ url: DEVICE_LINK, expiresAt: "2099-01-01T00:00:00.000Z" });
    }
    if (pathname === "/api/relay/setup") {
      setups.push(await new Response(init?.body).json());
      current = "https://relay.example.com";
    }
    return Response.json({
      configured: current !== undefined,
      ...(current === undefined ? {} : { relayUrl: current, machineName: "Box" }),
      connected: current !== undefined,
      problem: null,
      devices: devices.map((name) => ({ key: name, name, source: "list" })),
    });
  };
  return { setups, fetch };
};

it.layer(
  Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer, FetchHttpClient.layer),
)("maevis up", (it) => {
  const runCli = Effect.fn(function* (input: {
    readonly command?: "up" | "status" | "pair";
    readonly args?: ReadonlyArray<string>;
    readonly env?: Record<string, string>;
    readonly status?: Partial<BootService.BootServiceStatus>;
    readonly installFails?: boolean;
    readonly server?: ReturnType<typeof fakeServer>;
    /** Runs as if in a terminal, with these answers. */
    readonly answers?: ReadonlyArray<ReadonlyArray<Terminal.UserInput>>;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "maevis-up-test-" });
    if (input.server !== undefined) {
      yield* persistServerRuntimeState({
        path: `${baseDir}/userdata/server-runtime.json`,
        state: {
          ...(yield* makePersistedServerRuntimeState({
            config: { devUrl: undefined },
            port: 3773,
          })),
          serviceManaged: true,
        },
      });
    }
    let installs = 0;
    const status = { ...SERVICE, ...input.status };
    const bootService = BootService.BootService.of({
      status: Effect.succeed(status),
      withStopped: (operation) => operation,
      restart: Effect.succeed("restarted" as const),
      install: () =>
        input.installFails === true
          ? Effect.fail(
              new BootService.BootServicePrerequisiteError({ problem: "linger-disabled" }),
            )
          : Effect.sync(() => {
              installs++;
              return {
                program: ["maevis"],
                baseDir,
                unitPath: status.unitPath,
                logPath: status.logPath,
              };
            }),
      uninstall: Effect.succeed(false),
    });
    if (input.answers !== undefined) yield* asTerminal;
    const args = ["--base-dir", baseDir, ...(input.args ?? [])];
    const options = { version: packageJson.version };
    const command =
      input.command === "status"
        ? Command.runWith(statusCommand, options)(args)
        : input.command === "pair"
          ? Command.runWith(pairCommand, options)(args)
          : Command.runWith(upCommand, options)(args);
    const { exit, lines } = yield* command.pipe(
      Effect.provideService(BootService.BootService, bootService),
      Effect.provideService(HostProcess.Environment, {}),
      Effect.provideService(HostProcess.Hostname, "box.local"),
      Effect.provideService(FetchHttpClient.Fetch, input.server?.fetch ?? globalThis.fetch),
      input.answers === undefined
        ? (effect) => effect
        : Effect.provideService(Terminal.Terminal, answering(input.answers)),
      Effect.exit,
      Effect.zipWith(TestConsole.logLines, (exit, lines) => ({ exit, lines: lines.map(String) })),
      Effect.provide(
        Layer.mergeAll(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: input.env ?? {} })),
          Layer.fresh(TestConsole.layer),
        ),
      ),
    );
    return {
      ok: exit._tag === "Success",
      output: `${lines.join("\n")}\n${exit._tag === "Failure" ? Cause.pretty(exit.cause) : ""}`,
      installs,
      baseDir,
    };
  });

  it.effect("joins with a join link and no terminal, then shows the first device link", () =>
    Effect.gen(function* () {
      const server = fakeServer();
      const result = yield* runCli({ server, args: [JOIN_LINK] });
      expect(result.ok, result.output).toBe(true);
      expect(server.setups).toEqual([{ relayUrl: JOIN_LINK, name: "box" }]);
      expect(result.output).toContain("Box on https://relay.example.com: connected");
      expect(result.output).toContain(`Link: ${DEVICE_LINK}`);
    }),
  );

  it.effect("joins an address with the owner token, and shows no link once a device exists", () =>
    Effect.gen(function* () {
      const server = fakeServer(undefined, ["Phone"]);
      const result = yield* runCli({
        server,
        args: ["relay.example.com", "--name", "Studio"],
        env: { MAEVIS_RELAY_OWNER_TOKEN: "owner" },
      });
      expect(result.ok, result.output).toBe(true);
      expect(server.setups).toEqual([
        { relayUrl: "relay.example.com", ownerToken: "owner", name: "Studio" },
      ]);
      expect(result.output).toContain("Phone");
      expect(result.output).not.toContain(DEVICE_LINK);
    }),
  );

  it.effect.each([
    { label: "an address without an owner token", relay: "relay.example.com", says: "OWNER_TOKEN" },
    { label: "text that is no relay", relay: "ftp://relay", says: "not a relay address" },
  ])("$label stops a script before the service changes", ({ relay, says }) =>
    Effect.gen(function* () {
      const result = yield* runCli({ args: [relay], status: { installed: false, current: false } });
      expect(result.ok).toBe(false);
      expect(result.output).toContain(says);
      expect(result.installs).toBe(0);
    }),
  );

  it.effect("without a relay or a terminal it finishes and says how to add one", () =>
    Effect.gen(function* () {
      const server = fakeServer();
      const result = yield* runCli({ server });
      expect(result.ok, result.output).toBe(true);
      expect(server.setups).toEqual([]);
      expect(result.output).toContain("<relay address or join link>");
    }),
  );

  it.effect("asks for the relay in a terminal, and an empty answer skips it", () =>
    Effect.gen(function* () {
      const skipped = fakeServer();
      expect((yield* runCli({ server: skipped, answers: [[ENTER]] })).ok).toBe(true);
      expect(skipped.setups).toEqual([]);

      const joined = fakeServer();
      const result = yield* runCli({ server: joined, answers: [[...typed(JOIN_LINK), ENTER]] });
      expect(result.ok, result.output).toBe(true);
      expect(joined.setups).toEqual([{ relayUrl: JOIN_LINK, name: "box" }]);
    }),
  );

  it.effect("declining an update changes nothing", () =>
    Effect.gen(function* () {
      const result = yield* runCli({
        status: { current: false },
        answers: [typed("n")],
      });
      expect(result.ok).toBe(true);
      expect(result.output).toContain("Nothing changed.");
      expect(result.installs).toBe(0);
    }),
  );

  it.effect("offers a foreground server only where no service runs", () =>
    Effect.gen(function* () {
      const unsupported = yield* runCli({
        status: { supported: false, installed: false, current: false },
      });
      expect(unsupported.output).toContain(`maevis serve --base-dir ${unsupported.baseDir}`);
      const failed = yield* runCli({
        status: { installed: false, current: false },
        installFails: true,
      });
      expect(failed.output).toContain(`maevis serve --base-dir ${failed.baseDir}`);
      // The old service still runs, so a second server would clash with it.
      const old = yield* runCli({ status: { current: false }, installFails: true });
      expect(old.ok).toBe(false);
      expect(old.output).not.toContain("maevis serve");
    }),
  );

  it.effect("leaves another maevis home's service alone", () =>
    Effect.gen(function* () {
      const result = yield* runCli({ status: { otherBaseDir: "/srv/maevis" } });
      expect(result.ok).toBe(false);
      expect(result.installs).toBe(0);
    }),
  );

  it.effect("maevis pair prints the device link, or how to start maevis", () =>
    Effect.gen(function* () {
      const paired = yield* runCli({
        command: "pair",
        server: fakeServer("https://relay.example.com"),
      });
      expect(paired.output).toContain(`Link: ${DEVICE_LINK}`);
      const stopped = yield* runCli({ command: "pair" });
      expect(stopped.ok).toBe(false);
      expect(stopped.output).toContain("maevis up");
    }),
  );

  it.effect("maevis status --json reports the service and the relay", () =>
    Effect.gen(function* () {
      const on = yield* runCli({
        command: "status",
        args: ["--json"],
        server: fakeServer("https://relay.example.com", ["Phone"]),
      });
      expect(JSON.parse(on.output)).toMatchObject({
        service: { installed: true },
        running: true,
        relay: { url: "https://relay.example.com", connected: true, devices: ["Phone"] },
      });
      const off = yield* runCli({ command: "status", args: ["--json"] });
      expect(JSON.parse(off.output)).toMatchObject({ running: false, relay: null });
    }),
  );
});
