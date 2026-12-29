import {
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  type ServerNpmRelease,
} from "@maevis/contracts/server";
import {
  newestCliReleaseVersion,
  RELEASE_INDEX_URL,
  ReleaseIndex,
} from "@maevis/shared/cliRelease";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const decodeIndex = Schema.decodeUnknownEffect(Schema.fromJsonString(ReleaseIndex));
const decodeInput = Schema.decodeUnknownEffect(ServerNpmReleaseInput);

/** Looks up published releases. The name and RPC predate the release index; npm is not involved. */
export class NpmRelease extends Context.Service<
  NpmRelease,
  {
    readonly get: (
      input: ServerNpmReleaseInput,
    ) => Effect.Effect<ServerNpmRelease | null, ServerNpmReleaseError>;
  }
>()("maevis/cloud/npmRelease") {}

export const make = Effect.fn("NpmRelease.make")(function* () {
  const http = yield* HttpClient.HttpClient;
  const index = yield* Cache.makeWith(
    Effect.fn("NpmRelease.index")(function* (url: string) {
      const body = yield* http.get(url).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
        Effect.timeout(Duration.seconds(15)),
        Effect.mapError(
          // oxlint-disable-next-line maevis/require-error-cause -- RPC wire error with no cause field
          () => new ServerNpmReleaseError({ reason: "The release index could not be reached." }),
        ),
      );
      return yield* decodeIndex(body).pipe(
        Effect.mapError(
          // oxlint-disable-next-line maevis/require-error-cause -- RPC wire error with no cause field
          () => new ServerNpmReleaseError({ reason: "The release index could not be read." }),
        ),
      );
    }),
    {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.minutes(1) : Duration.zero),
    },
  );
  return NpmRelease.of({
    get: Effect.fn("NpmRelease.get")(function* (input) {
      const { spec } = yield* decodeInput(input).pipe(
        Effect.mapError(
          // oxlint-disable-next-line maevis/require-error-cause -- RPC wire error with no cause field; the reason already names the invalid input
          () => new ServerNpmReleaseError({ reason: "Invalid release version or track." }),
        ),
      );
      const releases = yield* Cache.get(index, RELEASE_INDEX_URL);
      const version =
        spec === "latest" || spec === "nightly"
          ? newestCliReleaseVersion(releases, spec === "latest" ? "stable" : "nightly")
          : spec;
      const release = releases.find(({ tag_name }) => tag_name === `v${version}`);
      if (version === undefined || release === undefined) return null;
      return {
        version,
        ...(release.databaseMigration === undefined
          ? {}
          : { databaseMigration: release.databaseMigration }),
      };
    }),
  });
});

export const layer = Layer.effect(NpmRelease, make());
