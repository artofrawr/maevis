import { scopedThreadKey, scopeThreadRef } from "@maevis/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@maevis/contracts/baseSchemas";
import type { DeviceServiceState } from "@maevis/contracts/device";
import type { ServerConfig } from "@maevis/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { usePreviewMiniPlayerStore } from "../../previewMiniPlayerStore";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  applyDeviceSnapshot,
  dockFloatingPreviewInPanel,
  floatPanelSurfaceOnClose,
  resetDeviceSessionBaselinesForTests,
  shouldWatchEnvironmentDevices,
  startEnvironmentDeviceWatches,
} from "./agentOpenedPreviews";

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-1"));
const threadKey = scopedThreadKey(ref);

const device = {
  hostId: "local",
  id: "pixel",
  platform: "android",
  name: "Pixel 8",
  version: "15",
  booted: true,
  physical: false,
} as const;

const session = {
  threadId: ref.threadId,
  hostId: "local",
  deviceId: "pixel",
  platform: "android",
  openedAt: "2026-01-01T00:00:00.000Z",
} as const;

const deviceState = (input: {
  readonly sessions?: ReadonlyArray<
    Omit<typeof session, "openedAt"> & { readonly openedAt: string }
  >;
  readonly devices?: ReadonlyArray<typeof device>;
}) =>
  ({
    hosts: [],
    hostStatus: "ready",
    hostStatuses: {},
    devices: input.devices ?? [device],
    sessions: input.sessions ?? [],
    onboardingCompleted: true,
    agentAccessEnabled: true,
    hubBasePath: "/api/device-hub",
    revision: 0,
  }) as unknown as DeviceServiceState;

const floating = { sheetLayout: false, autoShowFloatingPreview: true };

function setup() {
  resetDeviceSessionBaselinesForTests();
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
  useRightPanelStore.setState({ byThreadKey: {} });
}

const miniPlayerSource = () => usePreviewMiniPlayerStore.getState().byThreadKey[threadKey]?.source;

describe("applyDeviceSnapshot", () => {
  it("treats the first snapshot as a baseline and floats sessions that start later", () => {
    setup();
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);
    expect(miniPlayerSource()).toBeUndefined();

    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [] }), floating);
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);
    expect(miniPlayerSource()).toMatchObject({ kind: "device", deviceId: "pixel" });
  });

  it("closes a floating device when its session ends, even before a baseline", () => {
    setup();
    usePreviewMiniPlayerStore.getState().open(ref, {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    });
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);
    expect(miniPlayerSource()).toMatchObject({ kind: "device" });

    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [] }), floating);
    expect(miniPlayerSource()).toBeUndefined();
  });

  it("opens a device for a thread that had no sessions when the baseline was taken", () => {
    setup();
    const otherRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-2"));
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);
    applyDeviceSnapshot(
      ref.environmentId,
      deviceState({ sessions: [session, { ...session, threadId: otherRef.threadId }] }),
      floating,
    );
    expect(miniPlayerSource()).toBeUndefined();
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(otherRef)]?.source,
    ).toMatchObject({ kind: "device", deviceId: "pixel" });
  });
});

const pixel = {
  kind: "device",
  hostId: "local",
  deviceId: "pixel",
  platform: "android",
  name: "Pixel 8",
} as const;

describe("floatPanelSurfaceOnClose", () => {
  it.each([
    { name: "floats a device", autoShow: true, after: pixel },
    { name: "floats no device with Auto-show off", autoShow: false, after: undefined },
  ])("$name", ({ autoShow, after }) => {
    setup();
    floatPanelSurfaceOnClose(ref, pixel, {
      autoShowFloatingPreview: autoShow,
      deviceState: deviceState({ sessions: [session] }),
    });
    expect(miniPlayerSource()).toEqual(after);
  });
});

describe("dockFloatingPreviewInPanel", () => {
  it("ends the float when the reopened panel shows that device, and keeps other floats", () => {
    setup();
    const { kind: _kind, ...target } = pixel;
    useRightPanelStore.getState().openDevice(ref, target);
    useRightPanelStore.getState().close(ref);
    usePreviewMiniPlayerStore.getState().open(ref, pixel);
    dockFloatingPreviewInPanel(ref);
    expect(miniPlayerSource()).toEqual(pixel);

    useRightPanelStore.getState().toggleVisibility(ref);
    dockFloatingPreviewInPanel(ref);
    expect(miniPlayerSource()).toBeUndefined();

    const other = { ...pixel, deviceId: "tablet" };
    usePreviewMiniPlayerStore.getState().open(ref, other);
    dockFloatingPreviewInPanel(ref);
    expect(miniPlayerSource()).toEqual(other);
  });
});

describe("startEnvironmentDeviceWatches", () => {
  const configWithDeviceSettings = (input: {
    readonly enableDeviceSupport: boolean;
    readonly enableAgentDeviceAccess: boolean;
  }) =>
    ({
      settings: input,
    }) as unknown as ServerConfig;

  it("watches an environment only when agent device access is enabled or a device is floating", () => {
    expect(shouldWatchEnvironmentDevices(undefined, false)).toBe(false);
    expect(
      shouldWatchEnvironmentDevices(
        configWithDeviceSettings({ enableDeviceSupport: false, enableAgentDeviceAccess: true }),
        false,
      ),
    ).toBe(false);
    expect(
      shouldWatchEnvironmentDevices(
        configWithDeviceSettings({ enableDeviceSupport: true, enableAgentDeviceAccess: false }),
        false,
      ),
    ).toBe(false);
    expect(
      shouldWatchEnvironmentDevices(
        configWithDeviceSettings({ enableDeviceSupport: true, enableAgentDeviceAccess: true }),
        false,
      ),
    ).toBe(true);
    expect(shouldWatchEnvironmentDevices(undefined, true)).toBe(true);
  });

  it("stays quiet when device access is off and starts/stops dynamically with settings and floating devices", () => {
    setup();
    const registry = AtomRegistry.make();
    const connectedEnvironmentIdsAtom = Atom.make<ReadonlyArray<EnvironmentId>>([
      ref.environmentId,
    ]).pipe(Atom.keepAlive);
    const serverConfigsAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: false,
            enableAgentDeviceAccess: false,
          }),
        ],
      ]),
    ).pipe(Atom.keepAlive);

    const active = new Set<EnvironmentId>();
    const watchEnvironment = vi.fn((environmentId: EnvironmentId) => {
      active.add(environmentId);
      return () => {
        active.delete(environmentId);
      };
    });

    const stop = startEnvironmentDeviceWatches({
      registry,
      connectedEnvironmentIdsAtom,
      serverConfigsAtom,
      watchEnvironment,
    });

    expect(watchEnvironment).not.toHaveBeenCalled();
    expect([...active]).toEqual([]);

    registry.set(
      serverConfigsAtom,
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: false,
          }),
        ],
      ]),
    );
    expect(watchEnvironment).not.toHaveBeenCalled();

    usePreviewMiniPlayerStore.getState().open(ref, {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    });
    expect(watchEnvironment).toHaveBeenCalledTimes(1);
    expect([...active]).toEqual([ref.environmentId]);

    usePreviewMiniPlayerStore.getState().close(ref);
    expect([...active]).toEqual([]);

    registry.set(
      serverConfigsAtom,
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: true,
          }),
        ],
      ]),
    );
    expect(watchEnvironment).toHaveBeenCalledTimes(2);
    expect([...active]).toEqual([ref.environmentId]);

    registry.set(connectedEnvironmentIdsAtom, []);
    expect([...active]).toEqual([]);

    stop();
    registry.dispose();
  });

  it("clears the baseline when demand ends but preserves it across transient disconnects", () => {
    setup();
    const otherRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-2"));
    const otherSession = { ...session, threadId: otherRef.threadId };
    const registry = AtomRegistry.make();
    const connectedEnvironmentIdsAtom = Atom.make<ReadonlyArray<EnvironmentId>>([
      ref.environmentId,
    ]).pipe(Atom.keepAlive);
    const serverConfigsAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: false,
          }),
        ],
      ]),
    ).pipe(Atom.keepAlive);
    const stop = startEnvironmentDeviceWatches({
      registry,
      connectedEnvironmentIdsAtom,
      serverConfigsAtom,
      watchEnvironment: () => () => {},
    });

    usePreviewMiniPlayerStore.getState().open(ref, {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    });
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);

    usePreviewMiniPlayerStore.getState().close(ref);
    usePreviewMiniPlayerStore.getState().open(ref, {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    });
    applyDeviceSnapshot(
      ref.environmentId,
      deviceState({ sessions: [session, otherSession] }),
      floating,
    );
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(otherRef)],
    ).toBeUndefined();

    usePreviewMiniPlayerStore.getState().close(ref);
    registry.set(
      serverConfigsAtom,
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: true,
          }),
        ],
      ]),
    );
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);

    registry.set(connectedEnvironmentIdsAtom, []);
    registry.set(connectedEnvironmentIdsAtom, [ref.environmentId]);
    applyDeviceSnapshot(
      ref.environmentId,
      deviceState({ sessions: [session, otherSession] }),
      floating,
    );
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(otherRef)]?.source,
    ).toMatchObject({ kind: "device", deviceId: "pixel" });

    stop();
    registry.dispose();
  });

  it("clears the baseline when demand ends while disconnected, while keeping it if demand stays active", () => {
    setup();
    const otherRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-2"));
    const otherSession = { ...session, threadId: otherRef.threadId };
    const floatingSource = {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    } as const;
    const registry = AtomRegistry.make();
    const connectedEnvironmentIdsAtom = Atom.make<ReadonlyArray<EnvironmentId>>([
      ref.environmentId,
    ]).pipe(Atom.keepAlive);
    const serverConfigsAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: false,
          }),
        ],
      ]),
    ).pipe(Atom.keepAlive);
    const stop = startEnvironmentDeviceWatches({
      registry,
      connectedEnvironmentIdsAtom,
      serverConfigsAtom,
      watchEnvironment: () => () => {},
    });

    // Establish a baseline while connected via floating device demand.
    usePreviewMiniPlayerStore.getState().open(ref, floatingSource);
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);

    // Disconnect while floating, then close the floating device while still disconnected.
    registry.set(connectedEnvironmentIdsAtom, []);
    usePreviewMiniPlayerStore.getState().close(ref);

    // Reconnect and float again: the first snapshot must form a fresh baseline, not diff stale sessions.
    registry.set(connectedEnvironmentIdsAtom, [ref.environmentId]);
    usePreviewMiniPlayerStore.getState().open(ref, floatingSource);
    applyDeviceSnapshot(
      ref.environmentId,
      deviceState({ sessions: [session, otherSession] }),
      floating,
    );
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(otherRef)],
    ).toBeUndefined();

    // Contrast: disconnect and reconnect while floating demand remains active keeps the baseline.
    const thirdRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-3"));
    const thirdSession = { ...session, threadId: thirdRef.threadId };
    registry.set(connectedEnvironmentIdsAtom, []);
    registry.set(connectedEnvironmentIdsAtom, [ref.environmentId]);
    applyDeviceSnapshot(
      ref.environmentId,
      deviceState({ sessions: [session, otherSession, thirdSession] }),
      floating,
    );
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(thirdRef)]?.source,
    ).toMatchObject({ kind: "device", deviceId: "pixel" });

    stop();
    registry.dispose();
  });

  it("keeps one tracked watch and cleans up cleanly when watchEnvironment re-enters synchronously", () => {
    setup();
    const otherRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-2"));
    const otherSession = { ...session, threadId: otherRef.threadId };
    const registry = AtomRegistry.make();
    const connectedEnvironmentIdsAtom = Atom.make<ReadonlyArray<EnvironmentId>>([
      ref.environmentId,
    ]).pipe(Atom.keepAlive);
    const serverConfigsAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: true,
          }),
        ],
      ]),
    ).pipe(Atom.keepAlive);

    let activeWatches = 0;
    let nextSnapshot: DeviceServiceState = deviceState({ sessions: [session] });
    const watchEnvironment = vi.fn((environmentId: EnvironmentId) => {
      activeWatches += 1;
      let stopped = false;
      // Mirrors `appAtomRegistry.subscribe(..., { immediate: true })` firing before returning.
      applyDeviceSnapshot(environmentId, nextSnapshot, floating);
      return () => {
        if (stopped) return;
        stopped = true;
        activeWatches -= 1;
      };
    });

    const stop = startEnvironmentDeviceWatches({
      registry,
      connectedEnvironmentIdsAtom,
      serverConfigsAtom,
      watchEnvironment,
    });
    expect(watchEnvironment).toHaveBeenCalledTimes(1);
    expect(activeWatches).toBe(1);

    // Reconnect with a new session in the immediate snapshot: opening the mini-player notifies
    // the store synchronously before watchEnvironment returns.
    registry.set(connectedEnvironmentIdsAtom, []);
    expect(activeWatches).toBe(0);
    nextSnapshot = deviceState({ sessions: [session, otherSession] });
    registry.set(connectedEnvironmentIdsAtom, [ref.environmentId]);
    expect(watchEnvironment).toHaveBeenCalledTimes(2);
    expect(activeWatches).toBe(1);
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(otherRef)]?.source,
    ).toMatchObject({ kind: "device", deviceId: "pixel" });

    // Ending all demand stops the single tracked watch with no orphan subscription left behind.
    registry.set(
      serverConfigsAtom,
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: false,
          }),
        ],
      ]),
    );
    usePreviewMiniPlayerStore.getState().close(otherRef);
    expect(activeWatches).toBe(0);

    // If the immediate snapshot ends floating demand synchronously before watchEnvironment returns,
    // the newly created watch is stopped immediately too.
    nextSnapshot = deviceState({ sessions: [] });
    usePreviewMiniPlayerStore.getState().open(ref, {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    });
    expect(watchEnvironment).toHaveBeenCalledTimes(3);
    expect(miniPlayerSource()).toBeUndefined();
    expect(activeWatches).toBe(0);

    stop();
    registry.dispose();
  });

  it("keeps the baseline cleared when a snapshot closes the last floating device", () => {
    setup();
    const otherRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-2"));
    const otherSession = { ...session, threadId: otherRef.threadId };
    const floatingSource = {
      kind: "device",
      hostId: "local",
      deviceId: "pixel",
      platform: "android",
      name: "Pixel 8",
    } as const;
    const registry = AtomRegistry.make();
    const connectedEnvironmentIdsAtom = Atom.make<ReadonlyArray<EnvironmentId>>([
      ref.environmentId,
    ]).pipe(Atom.keepAlive);
    const serverConfigsAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: false,
          }),
        ],
      ]),
    ).pipe(Atom.keepAlive);

    const active = new Set<EnvironmentId>();
    const watchEnvironment = vi.fn((environmentId: EnvironmentId) => {
      active.add(environmentId);
      return () => {
        active.delete(environmentId);
      };
    });

    const stop = startEnvironmentDeviceWatches({
      registry,
      connectedEnvironmentIdsAtom,
      serverConfigsAtom,
      watchEnvironment,
    });

    usePreviewMiniPlayerStore.getState().open(ref, floatingSource);
    expect([...active]).toEqual([ref.environmentId]);
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [session] }), floating);

    // Ending the last floating session synchronously stops the watch and clears the baseline.
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [] }), floating);
    expect(miniPlayerSource()).toBeUndefined();
    expect([...active]).toEqual([]);

    // Restart watching after a new session was created while inactive: the first snapshot
    // must establish a fresh baseline instead of diffing against a recreated stale entry.
    registry.set(
      serverConfigsAtom,
      new Map([
        [
          ref.environmentId,
          configWithDeviceSettings({
            enableDeviceSupport: true,
            enableAgentDeviceAccess: true,
          }),
        ],
      ]),
    );
    expect([...active]).toEqual([ref.environmentId]);
    expect(watchEnvironment).toHaveBeenCalledTimes(2);
    applyDeviceSnapshot(ref.environmentId, deviceState({ sessions: [otherSession] }), floating);
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(otherRef)],
    ).toBeUndefined();

    // Subsequent sessions after the fresh baseline still reveal normally.
    const thirdRef = scopeThreadRef(ref.environmentId, ThreadId.make("thread-3"));
    const thirdSession = { ...session, threadId: thirdRef.threadId };
    applyDeviceSnapshot(
      ref.environmentId,
      deviceState({ sessions: [otherSession, thirdSession] }),
      floating,
    );
    expect(
      usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(thirdRef)]?.source,
    ).toMatchObject({ kind: "device", deviceId: "pixel" });

    stop();
    registry.dispose();
  });
});
