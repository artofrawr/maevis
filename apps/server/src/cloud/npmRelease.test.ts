import { expect, it } from "@effect/vitest";
import { ServerNpmReleaseError } from "@maevis/contracts/server";
import { RELEASE_INDEX_URL } from "@maevis/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import * as NpmRelease from "./npmRelease.ts";

const index = JSON.stringify([
  { tag_name: "v0.3.0-nightly.20261230.1", databaseMigration: 43 },
  { tag_name: "v0.2.1", databaseMigration: 42 },
  { tag_name: "v0.2.0" },
]);

const makeService = Effect.fnUntraced(function* (respond: () => Response) {
  const urls: string[] = [];
  const service = yield* NpmRelease.make().pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request) => {
        urls.push(request.url);
        return Effect.succeed(HttpClientResponse.fromWeb(request, respond()));
      }),
    ),
  );
  return { service, urls };
});

it.effect("reads tracks and exact versions from the release index", () =>
  Effect.gen(function* () {
    const { service, urls } = yield* makeService(() => new Response(index));
    expect(yield* service.get({ spec: "latest" })).toEqual({
      version: "0.2.1",
      databaseMigration: 42,
    });
    expect(yield* service.get({ spec: "nightly" })).toEqual({
      version: "0.3.0-nightly.20261230.1",
      databaseMigration: 43,
    });
    expect(yield* service.get({ spec: "0.2.0" })).toEqual({ version: "0.2.0" });
    expect(yield* service.get({ spec: "9.9.9" })).toBeNull();
    expect(urls).toEqual([RELEASE_INDEX_URL]);
    yield* TestClock.adjust("1 minute");
    yield* service.get({ spec: "latest" });
    expect(urls).toHaveLength(2);
  }),
);

it.effect.each([
  ["unavailable", () => new Response("down", { status: 503 })],
  ["malformed", () => new Response("{}")],
] as const)("reports an %s index rather than an unpublished release", ([, respond]) =>
  Effect.gen(function* () {
    const { service } = yield* makeService(respond);
    const found = yield* service.get({ spec: "latest" }).pipe(Effect.result);
    expect(Result.isFailure(found) && found.failure).toBeInstanceOf(ServerNpmReleaseError);
  }),
);

it.effect("gives up on an index that never finishes", () =>
  Effect.gen(function* () {
    const { service } = yield* makeService(() => new Response(new ReadableStream()));
    const stalled = yield* service.get({ spec: "latest" }).pipe(Effect.result, Effect.forkChild);
    yield* TestClock.adjust("15 seconds");
    expect(Result.isFailure(yield* Fiber.join(stalled))).toBe(true);
  }),
);
