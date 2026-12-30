import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { FakeWebSocket } from "../testkit/FakeHost.ts";
import * as Story from "../testkit/story/Story.ts";

interface ConnectionBenchmarkMetric {
  readonly id: string;
  readonly label: string;
  readonly unit: "ms" | "count";
  readonly observed: number;
  readonly ceiling: number;
}

const CONNECTION_CEILINGS = {
  "mobile-long-resume-dead-socket-ms": 1_500,
  "mobile-long-resume-open-sockets": 1,
  "disposal-open-sockets-after-disable": 0,
  "disposal-idle-requests-in-5m": 0,
} as const;

function formatValue(value: number, unit: "ms" | "count"): string {
  return unit === "ms" ? `${value.toLocaleString("en-US")} ms` : value.toLocaleString("en-US");
}

function renderMarkdownReport(metrics: ReadonlyArray<ConnectionBenchmarkMetric>): string {
  const lines = [
    "### Client resume and disposal",
    "",
    "| Metric | Observed | Ceiling | Headroom | Status |",
    "| --- | ---: | ---: | ---: | --- |",
  ];
  for (const m of metrics) {
    const headroom = m.ceiling - m.observed;
    const headroomText =
      headroom >= 0 ? `+${formatValue(headroom, m.unit)}` : `-${formatValue(-headroom, m.unit)}`;
    const status = m.observed <= m.ceiling ? "PASS" : "FAIL";
    lines.push(
      `| ${m.label} | ${formatValue(m.observed, m.unit)} | ${formatValue(m.ceiling, m.unit)} | ${headroomText} | ${status} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

const countOpenSockets = (sockets: ReadonlyArray<FakeWebSocket>) =>
  sockets.filter(
    (s) => s.readyState === FakeWebSocket.OPEN || s.readyState === FakeWebSocket.CONNECTING,
  ).length;

const measureTimeUntil = <E>(waiter: Effect.Effect<void, E>, stepMs: number, maxSteps: number) =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis;
    const fiber = yield* waiter.pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.forkScoped({ startImmediately: true }),
    );
    for (let i = 0; i < maxSteps && fiber.pollUnsafe() === undefined; i += 1) {
      yield* TestClock.adjust(`${stepMs} millis`);
    }
    if (fiber.pollUnsafe() === undefined) {
      yield* Fiber.interrupt(fiber);
      return yield* Effect.die(
        new Error(`measureTimeUntil exceeded virtual budget of ${stepMs * maxSteps} ms`),
      );
    }
    const doneAt = yield* Fiber.join(fiber);
    return doneAt - start;
  });

const measureMobileLongResumeDeadSocket = Effect.fn("connectionBenchmark.mobileLongResume")(
  function* () {
    const origin = "https://bench-resume.machine.invalid";
    const box = Story.Host.define("bench-mobile-resume", {
      label: "Mobile Resume Box",
      httpBaseUrl: origin,
    });

    let resumeMs = 0;
    let openSocketsAfter = 0;

    yield* Story.make({ name: "bench-mobile-long-resume", hosts: [box] })(
      Story.Client.registerBearer(box, { httpBaseUrl: origin }),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.do(
        "kill live socket silently, fire application-active-long, measure recovery ms + socket disposal",
        (state) =>
          Effect.gen(function* () {
            const host = state.host(box);
            // Simulate OS killing the suspended socket silently while the host itself is reachable.
            host.setProbeBehavior({ mode: "silent" });
            host.endpointBehavior(origin).suppressPong = true;
            yield* state.platform.emitWakeup("application-active-long");
            resumeMs = yield* measureTimeUntil(
              state
                .awaitState(box.environmentId, (s) => s.phase === "connected" && s.generation >= 2)
                .pipe(Effect.asVoid),
              50,
              100,
            );
            yield* TestClock.adjust("500 millis");
            openSocketsAfter = countOpenSockets(host.sockets);
          }),
      ),
    );

    return { resumeMs, openSocketsAfter };
  },
);

const measureDisposalHygiene = Effect.fn("connectionBenchmark.disposalHygiene")(function* () {
  const local = "http://127.0.0.1:3776";
  const relay = "https://bench-dispose.machine.invalid";
  const box = Story.Host.define("bench-dispose", {
    label: "Disposal Hygiene Box",
    httpBaseUrl: local,
    aliasOrigins: [relay],
  });

  let openSocketsAfterDisable = 0;
  let idleRequestsIn5m = 0;

  yield* Story.make({
    name: "bench-disposal-hygiene",
    hosts: [box],
  })(
    Story.Client.registerBearer(box, { httpBaseUrl: local, connectionId: "bearer:local" }),
    Story.Client.registerBearer(box, { httpBaseUrl: relay, connectionId: "bearer:relay" }),
    Story.Client.awaitConnected(box, { minGeneration: 1 }),
    Story.do(
      "toggle enable/disable 3x, disable permanently, verify 0 sockets and 0 idle requests over 5m",
      (state) =>
        Effect.gen(function* () {
          const host = state.host(box);
          for (let i = 0; i < 3; i += 1) {
            yield* state.registry().setEnabled(box.environmentId, false);
            yield* state.awaitState(box.environmentId, (s) => s.phase === "available");
            yield* state.registry().setEnabled(box.environmentId, true);
            yield* state.awaitState(box.environmentId, (s) => s.phase === "connected");
          }
          yield* state.registry().setEnabled(box.environmentId, false);
          yield* state.awaitState(box.environmentId, (s) => s.phase === "available");
          yield* TestClock.adjust("1 second");

          openSocketsAfterDisable = countOpenSockets(host.sockets);
          const httpBefore = host.httpRequests.length;
          const socketsBefore = host.sockets.length;
          for (let m = 0; m < 5; m += 1) {
            yield* TestClock.adjust("1 minute");
          }
          idleRequestsIn5m =
            host.httpRequests.length - httpBefore + (host.sockets.length - socketsBefore);
        }),
    ),
  );

  return { openSocketsAfterDisable, idleRequestsIn5m };
});

describe("resume and disposal benchmark", () => {
  it.effect("measures resume and disposal ceilings", () =>
    Effect.gen(function* () {
      const mobileResume = yield* measureMobileLongResumeDeadSocket();
      const disposal = yield* measureDisposalHygiene();

      const metrics: ReadonlyArray<ConnectionBenchmarkMetric> = [
        {
          id: "mobile-long-resume-dead-socket-ms",
          label: "Mobile long-resume recovery time against silently dead socket",
          unit: "ms",
          observed: mobileResume.resumeMs,
          ceiling: CONNECTION_CEILINGS["mobile-long-resume-dead-socket-ms"],
        },
        {
          id: "mobile-long-resume-open-sockets",
          label: "Open sockets remaining after mobile long-resume replacement",
          unit: "count",
          observed: mobileResume.openSocketsAfter,
          ceiling: CONNECTION_CEILINGS["mobile-long-resume-open-sockets"],
        },
        {
          id: "disposal-open-sockets-after-disable",
          label: "Open sockets remaining after 3x toggle + disable",
          unit: "count",
          observed: disposal.openSocketsAfterDisable,
          ceiling: CONNECTION_CEILINGS["disposal-open-sockets-after-disable"],
        },
        {
          id: "disposal-idle-requests-in-5m",
          label: "HTTP/WS requests sent over 5m while disabled",
          unit: "count",
          observed: disposal.idleRequestsIn5m,
          ceiling: CONNECTION_CEILINGS["disposal-idle-requests-in-5m"],
        },
      ];

      process.stdout.write(`${renderMarkdownReport(metrics)}\n`);

      const violations = metrics
        .filter((m) => m.observed > m.ceiling)
        .map(
          (m) =>
            `${m.id}: observed ${formatValue(m.observed, m.unit)} > ceiling ${formatValue(m.ceiling, m.unit)}`,
        );
      expect(violations).toEqual([]);
    }),
  );
});
