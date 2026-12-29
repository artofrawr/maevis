import { EnvironmentId, ProjectId, ThreadId } from "@maevis/contracts/baseSchemas";
import type { MachineRelayNotificationsInput } from "@maevis/contracts/environmentHttp";
import type { OrchestrationV2DomainEvent } from "@maevis/contracts/orchestrationV2";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as DeviceNotifications from "./DeviceNotifications.ts";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");
const at = (iso: string) => DateTime.makeUnsafe(iso);

const subscription: MachineRelayNotificationsInput = {
  endpoint: "https://web.push.apple.com/x",
  p256dh: "key",
  auth: "auth",
  completions: true,
  quietHours: null,
};

const thread = (change: Partial<AgentAwarenessThread>): AgentAwarenessThread =>
  ({
    id: threadId,
    projectId: ProjectId.make("project-1"),
    title: "Fix the build",
    archivedAt: null,
    snoozedAt: null,
    snoozedUntil: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    modelSelection: { model: "sonnet" },
    settledOverride: null,
    updatedAt: at("1970-01-01T00:00:00Z"),
    status: "running",
    activityRunStatus: "running",
    latestRunId: "run-1",
    latestRunCompletedAt: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    runningSubagentCount: 0,
    ...change,
  }) as unknown as AgentAwarenessThread;

const waiting = thread({
  pendingRuntimeRequest: { id: "request-1", kind: "command" } as never,
});
const finished = thread({
  status: "completed",
  activityRunStatus: null,
  latestRunCompletedAt: at("1970-01-01T00:00:01Z"),
});

const setup = Effect.fnUntraced(function* (
  use: (rig: {
    readonly show: (next: AgentAwarenessThread, visitedAt?: DateTime.Utc) => Effect.Effect<void>;
    readonly sent: ReadonlyArray<{ readonly title: string; readonly body: string }>;
    readonly notifications: DeviceNotifications.DeviceNotifications["Service"];
    readonly devices: Array<{ key: string; name: string; source: "list" }>;
  }) => Effect.Effect<void>,
) {
  const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
  const sent: Array<{ title: string; body: string }> = [];
  const devices = [{ key: "phone", name: "Phone", source: "list" as const }];
  let current = thread({});
  let visited: DateTime.Utc | null = null;
  yield* Effect.gen(function* () {
    const notifications = yield* DeviceNotifications.makeWithSource({
      secrets: { get: () => Effect.succeedNone, set: () => Effect.void },
      environment: { getEnvironmentId: Effect.succeed(environmentId) },
      projects: { getById: () => Effect.succeedSome({ title: "maevis" } as never) },
      threads: {
        streamReactorEvents: () => Stream.fromQueue(events),
        getAgentAwarenessSnapshot: () => Effect.sync(() => ({ threads: [current] })),
        getThreadShell: () =>
          Effect.sync(
            () =>
              ({
                lastVisitedAt: visited,
                latestRunCompletedAt: current.latestRunCompletedAt,
              }) as never,
          ),
      },
      relay: {
        status: Effect.sync(() => ({ configured: true, connected: true, problem: null, devices })),
        push: (_to, message) =>
          Effect.sync(() => {
            sent.push(JSON.parse(message));
            return "sent" as const;
          }),
      },
    });
    yield* notifications.subscribe("phone", subscription);
    yield* use({
      sent,
      devices,
      notifications,
      show: Effect.fnUntraced(function* (next, visitedAt) {
        current = next;
        visited = visitedAt ?? null;
        yield* Queue.offer(events, { type: "run.updated", threadId } as never);
        yield* TestClock.adjust("100 millis");
      }),
    });
  }).pipe(Effect.scoped);
});

describe("DeviceNotifications", () => {
  it.effect("tells once about a request that nobody answers", () =>
    setup(({ show, sent }) =>
      Effect.gen(function* () {
        yield* show(waiting);
        assert.lengthOf(sent, 0);
        yield* TestClock.adjust("3 seconds");
        assert.deepInclude(sent[0], { title: "Fix the build", body: "Approval needed · maevis" });
        yield* show(waiting);
        yield* TestClock.adjust("1 minute");
        assert.lengthOf(sent, 1);
      }),
    ),
  );

  it.effect("stays quiet when the request is answered right away", () =>
    setup(({ show, sent }) =>
      Effect.gen(function* () {
        yield* show(waiting);
        yield* show(thread({}));
        yield* TestClock.adjust("1 minute");
        assert.lengthOf(sent, 0);
      }),
    ),
  );

  it.effect("tells about a finished turn after half a minute, unless it was seen", () =>
    setup(({ show, sent }) =>
      Effect.gen(function* () {
        yield* show(finished, at("1970-01-01T00:00:02Z"));
        yield* TestClock.adjust("1 minute");
        assert.lengthOf(sent, 0);
        yield* show({ ...finished, latestRunId: "run-2" as never });
        yield* TestClock.adjust("20 seconds");
        assert.lengthOf(sent, 0);
        yield* TestClock.adjust("11 seconds");
        assert.strictEqual(sent[0]?.body, "Finished · maevis");
      }),
    ),
  );

  it.effect("obeys the device's choice and forgets a removed device", () =>
    setup(({ show, sent, notifications, devices }) =>
      Effect.gen(function* () {
        yield* notifications.subscribe("phone", { ...subscription, completions: false });
        yield* show(finished);
        yield* TestClock.adjust("1 minute");
        assert.lengthOf(sent, 0);
        devices.length = 0;
        yield* show(waiting);
        yield* TestClock.adjust("5 seconds");
        assert.lengthOf(sent, 0);
      }),
    ),
  );

  it("knows quiet hours that cross midnight, in the device's time zone", () => {
    const quiet = { start: "22:00", end: "08:00", timeZone: "Europe/Berlin" };
    const quietAt = (iso: string) => DeviceNotifications.inQuietHours(quiet, at(iso));
    assert.isTrue(quietAt("2026-12-28T21:30:00Z"));
    assert.isTrue(quietAt("2026-12-29T06:59:00Z"));
    assert.isFalse(quietAt("2026-12-29T07:00:00Z"));
    assert.isFalse(quietAt("2026-12-28T20:59:00Z"));
    assert.isFalse(DeviceNotifications.inQuietHours(null, at("2026-12-28T23:00:00Z")));
  });
});
