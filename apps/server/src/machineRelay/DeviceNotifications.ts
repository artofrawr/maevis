import type { EnvironmentId, ThreadId } from "@maevis/contracts/baseSchemas";
import { MachineRelayNotificationsInput } from "@maevis/contracts/environmentHttp";
import { projectThreadAwarenessV2, subagentUserWait } from "@maevis/shared/agentAwareness";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { isSnoozed } from "../orchestration-v2/ThreadSettlementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerActivation from "../serverActivation.ts";
import * as MachineRelay from "./MachineRelay.ts";

/** Tells paired browsers that an agent waits on the user, or finished, while no one was looking. */
export class DeviceNotifications extends Context.Service<
  DeviceNotifications,
  {
    /** Starts or, with null, ends notifications for one relay device. */
    readonly subscribe: (
      deviceKey: string,
      subscription: MachineRelayNotificationsInput | null,
    ) => Effect.Effect<void>;
  }
>()("maevis/machineRelay/DeviceNotifications") {}

const SECRET_NAME = "device-notifications";
// Long enough for a rule or a person at the desk to answer first.
const WAIT_DELAY = Duration.seconds(3);
const DONE_DELAY = Duration.seconds(30);
// Old news is worse than none: a phone that was off longer opens the app instead.
const TTL_SECONDS = 6 * 60 * 60;

const SubscriptionsJson = Schema.fromJsonString(
  Schema.Record(Schema.String, MachineRelayNotificationsInput),
);
type Subscriptions = typeof SubscriptionsJson.Type;
const decodeSubscriptions = Schema.decodeEffect(SubscriptionsJson);
const encodeSubscriptions = Schema.encodeEffect(SubscriptionsJson);
// Read by the service worker, `relay-worker.js`.
const encodeMessage = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      title: Schema.String,
      body: Schema.String,
      tag: Schema.String,
      path: Schema.String,
    }),
  ),
);

/** Whether a wall-clock time falls in a window that may cross midnight. */
export function inQuietHours(
  quiet: MachineRelayNotificationsInput["quietHours"],
  now: DateTime.Utc,
): boolean {
  if (quiet === null || quiet.start === quiet.end) return false;
  const zoned = DateTime.setZoneNamed(now, quiet.timeZone);
  if (Option.isNone(zoned)) return false;
  const { hour, minute } = DateTime.toParts(zoned.value);
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return quiet.start < quiet.end
    ? time >= quiet.start && time < quiet.end
    : time >= quiet.start || time < quiet.end;
}

interface News {
  readonly kind: "waiting" | "done";
  /** The same news has the same id, so it is told once. */
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

/** What a thread has to say to someone who is not looking at it. */
export function threadNews(
  environmentId: EnvironmentId,
  thread: AgentAwarenessThread,
  project: { readonly title: string },
): News | null {
  if (thread.archivedAt !== null) return null;
  const childWait = subagentUserWait(thread);
  if (childWait !== null) {
    return {
      kind: "waiting",
      id: childWait.id,
      title: thread.title,
      body: `${childWait.waitsForInput ? "Waiting for input" : "Approval needed"} · ${project.title}`,
    };
  }
  const state = projectThreadAwarenessV2({ environmentId, project, thread });
  switch (state?.phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return {
        kind: "waiting",
        id: thread.pendingRuntimeRequest?.id ?? `${state.phase}:${thread.latestRunId}`,
        title: thread.title,
        body: `${state.headline} · ${project.title}`,
      };
    case "failed":
    case "completed":
      return {
        kind: "done",
        id: `${state.phase}:${thread.latestRunId}`,
        title: thread.title,
        body: `${state.phase === "failed" ? "Failed" : "Finished"} · ${project.title}`,
      };
    default:
      return null;
  }
}

/** What this reads and sends through. */
export interface DeviceNotificationsSource {
  readonly relay: Pick<MachineRelay.MachineRelay["Service"], "status" | "push">;
  readonly secrets: Pick<ServerSecretStore.ServerSecretStore["Service"], "get" | "set">;
  readonly threads: Pick<
    ThreadManagement.ThreadManagementService["Service"],
    "getAgentAwarenessSnapshot" | "getThreadShell" | "streamReactorEvents"
  >;
  readonly projects: Pick<ProjectService.ProjectService["Service"], "getById">;
  readonly environment: Pick<
    ServerEnvironment.ServerEnvironmentIdentity["Service"],
    "getEnvironmentId"
  >;
}

export const makeWithSource = Effect.fn("DeviceNotifications.makeWithSource")(function* ({
  relay,
  secrets,
  threads,
  projects,
  environment,
}: DeviceNotificationsSource) {
  const lock = yield* Semaphore.make(1);
  const pending = yield* FiberMap.make<ThreadId>();
  const told = new Map<ThreadId, string>();
  const startedAt = yield* Clock.currentTimeMillis;

  let subscriptions: Subscriptions = yield* secrets.get(SECRET_NAME).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed<Subscriptions>({}),
        onSome: (bytes) => decodeSubscriptions(new TextDecoder().decode(bytes)),
      }),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("Could not read notification subscriptions", { cause }).pipe(
        Effect.as<Subscriptions>({}),
      ),
    ),
  );

  const subscribe: DeviceNotifications["Service"]["subscribe"] = Effect.fn(
    "DeviceNotifications.subscribe",
  )(function* (key, subscription) {
    // Every page load sends the same one again.
    if (Equal.equals(subscriptions[key] ?? null, subscription)) return;
    const others = Object.fromEntries(
      Object.entries(subscriptions).filter(([other]) => other !== key),
    );
    subscriptions = subscription === null ? others : { ...others, [key]: subscription };
    yield* encodeSubscriptions(subscriptions).pipe(
      Effect.flatMap((json) => secrets.set(SECRET_NAME, new TextEncoder().encode(json))),
      Effect.catch((cause) =>
        Effect.logWarning("Could not store notification subscriptions", { cause }),
      ),
    );
  }, lock.withPermits(1));

  const read = Effect.fnUntraced(function* (threadId: ThreadId) {
    const { threads: found } = yield* threads.getAgentAwarenessSnapshot(threadId);
    const thread = found.find((candidate) => candidate.id === threadId);
    if (thread === undefined) return null;
    const project = yield* projects.getById(thread.projectId);
    if (Option.isNone(project)) return null;
    const news = threadNews(yield* environment.getEnvironmentId, thread, project.value);
    if (news?.kind === "done") {
      const completedAt =
        thread.latestRunCompletedAt == null
          ? 0
          : DateTime.toEpochMillis(thread.latestRunCompletedAt);
      // An event on an old thread is not news about its last result, and a snoozed one can wait.
      if (completedAt < startedAt || isSnoozed(thread, completedAt)) return null;
    }
    return news;
  });

  const send = Effect.fnUntraced(function* (threadId: ThreadId, news: News) {
    const environmentId = yield* environment.getEnvironmentId;
    const { devices } = yield* relay.status;
    const now = yield* DateTime.now;
    const message = yield* encodeMessage({
      title: news.title.slice(0, 200),
      body: news.body.slice(0, 300),
      tag: `${environmentId}:${threadId}`,
      path: `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
    });
    yield* Effect.forEach(
      Object.entries(subscriptions),
      Effect.fnUntraced(
        function* ([key, subscription]) {
          if (!devices.some((device) => device.key === key)) return yield* subscribe(key, null);
          if (news.kind === "done" && !subscription.completions) return;
          if (inQuietHours(subscription.quietHours, now)) return;
          const result = yield* relay.push(subscription, message, TTL_SECONDS);
          if (result === "gone") yield* subscribe(key, null);
        },
        Effect.catch((error) =>
          Effect.logWarning("Could not notify a device", { reason: error.message }),
        ),
      ),
      { concurrency: 4, discard: true },
    );
  });

  const consider = Effect.fnUntraced(function* (threadId: ThreadId) {
    const news = yield* read(threadId);
    if (news === null || told.get(threadId) === news.id) return;
    yield* Effect.sleep(news.kind === "waiting" ? WAIT_DELAY : DONE_DELAY);
    const still = yield* read(threadId);
    if (still?.id !== news.id) return;
    told.set(threadId, news.id);
    if (news.kind === "done") {
      const shell = yield* threads.getThreadShell(threadId);
      const visitedAt = shell?.lastVisitedAt ?? null;
      const completedAt = shell?.latestRunCompletedAt ?? null;
      if (
        visitedAt !== null &&
        completedAt !== null &&
        DateTime.isGreaterThanOrEqualTo(visitedAt, completedAt)
      ) {
        return;
      }
    }
    yield* send(threadId, still);
  });

  yield* ServerActivation.forkParked(
    Stream.runForEach(threads.streamReactorEvents("withTurnItems"), (event) => {
      if (Object.keys(subscriptions).length === 0) return Effect.void;
      switch (event.type) {
        case "run.created":
        case "run.updated":
        case "runtime-request.updated":
        case "subagent.updated":
        case "turn-item.updated":
          // A newer event restarts the wait only when it brings other news.
          return FiberMap.run(
            pending,
            event.threadId,
            consider(event.threadId).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not consider a notification", { cause }),
              ),
            ),
            { onlyIfMissing: event.type === "turn-item.updated" },
          );
        default:
          return Effect.void;
      }
    }),
  );

  return DeviceNotifications.of({ subscribe });
});

const make = Effect.gen(function* () {
  return yield* makeWithSource({
    relay: yield* MachineRelay.MachineRelay,
    secrets: yield* ServerSecretStore.ServerSecretStore,
    threads: yield* ThreadManagement.ThreadManagementService,
    projects: yield* ProjectService.ProjectService,
    environment: yield* ServerEnvironment.ServerEnvironmentIdentity,
  });
});

export const layer = Layer.effect(DeviceNotifications, make);
