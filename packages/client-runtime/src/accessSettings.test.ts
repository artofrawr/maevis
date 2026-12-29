import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "@effect/vitest";

import {
  accessSettingTarget,
  type AccessSettingsEnvironment,
  createAccessSettingsAtom,
  createAccessSettingWriter,
} from "./accessSettings.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { scopedSwitch, type SwitchTarget } from "./scopedSwitch.ts";
import { createRuntimeCommand } from "./state/runtime.ts";

const environment = (label: string): AccessSettingsEnvironment["environment"] => ({
  environmentId: EnvironmentId.make(label),
  label,
  machine: "server",
  online: true,
  read: "ready",
  failure: null,
  retrying: false,
  canWrite: true,
  canCreateLink: true,
  lists: null,
  scopes: [],
});

describe("scopedSwitch", () => {
  const target = (
    label: string,
    on: boolean,
    blocked: SwitchTarget<never>["blocked"] = { on: null, off: null },
  ) => ({ environment: environment(label), on, blocked });
  const names = (list: ReadonlyArray<{ readonly label: string }>) => list.map(({ label }) => label);

  it("is off while environments differ, and then turns on only the others", () => {
    const state = scopedSwitch(
      [target("mac", true), target("mini", true), target("hetzner-1", false)],
      mSource,
    );
    expect(state).toMatchObject({ value: false, note: "Mixed · off on hetzner-1" });
    expect(names(state.writes(true))).toEqual(["hetzner-1"]);
  });

  it("neither writes to nor counts an environment that can't be changed", () => {
    const hostOnly = { on: "Only there", off: null };
    const state = scopedSwitch(
      [target("mac", true), target("hetzner-1", false, hostOnly)],
      mSource,
    );
    expect(state).toMatchObject({
      value: true,
      mixed: false,
      disabled: false,
      note: "Can't change hetzner-1",
      details: "hetzner-1: Only there",
    });
    expect(names(state.writes(false))).toEqual(["mac"]);
    expect(scopedSwitch([target("hetzner-1", false, hostOnly)], mSource)).toMatchObject({
      disabled: true,
      note: "Only there",
      details: null,
    });
  });

  it("gives the reason, not Mixed, when none of the differing environments can be changed", () => {
    const locked = { on: "Locked", off: "Locked" };
    expect(
      scopedSwitch([target("mac", true, locked), target("mini", false, locked)], mSource),
    ).toMatchObject({
      mixed: false,
      disabled: true,
      note: "Locked",
      details: "mac: On\nmini: Off",
    });
  });
});

class CommandError extends Schema.TaggedError<CommandError>()("CommandError", {}) {}

describe("createAccessSettingWriter", () => {
  it.effect("shows a new value from the tap on, and a newer one from elsewhere once saved", () =>
    Effect.gen(function* () {
      const mini = environment("mini");
      const reporting = (enablePreviewTunnel: boolean) =>
        new Map([
          [
            mini.environmentId,
            {
              serverConfig: {
                environment: { capabilities: { previewTunnelSetting: true } },
                settings: { enablePreviewTunnel },
              },
            } as EnvironmentPresentation,
          ],
        ]);
      const presentationsAtom = Atom.make(reporting(false)).pipe(Atom.keepAlive);
      const settingsAtom = createAccessSettingsAtom({
        accessEnvironmentsAtom: Atom.make([mini]),
        presentationsAtom,
      });
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      let refuses = false;
      let undoneElsewhere = false;
      const { save } = createAccessSettingWriter({
        registry,
        settingsAtom,
        updateSettings: createRuntimeCommand(Atom.runtime(Layer.empty), {
          label: "settings",
          execute: ({ input }: { input: { patch: { enablePreviewTunnel?: boolean } } }) =>
            Effect.suspend(() => {
              if (refuses) return Effect.fail(new CommandError({}));
              registry.set(presentationsAtom, reporting(input.patch.enablePreviewTunnel === true));
              if (undoneElsewhere) registry.set(presentationsAtom, reporting(false));
              return Effect.void;
            }),
        }),
      });
      const seen: Array<boolean | undefined> = [];
      const release = registry.subscribe(settingsAtom, ([entry]) =>
        seen.push(entry && accessSettingTarget("preview", entry)?.on),
      );
      yield* Effect.addFinalizer(() => Effect.sync(release));

      yield* Effect.promise(() => save("preview", [mini], true));
      expect(new Set(seen)).toEqual(new Set([true]));

      refuses = true;
      yield* Effect.promise(() => save("preview", [mini], false));
      expect(seen).toContain(false);
      expect(seen.at(-1)).toBe(true);

      // Another device undoes a save before it has settled here: the newer value shows.
      refuses = false;
      undoneElsewhere = true;
      registry.set(presentationsAtom, reporting(false));
      yield* Effect.promise(() => save("preview", [mini], true));
      const [entry] = registry.get(settingsAtom);
      expect(entry && accessSettingTarget("preview", entry)?.on).toBe(false);
    }),
  );
});
