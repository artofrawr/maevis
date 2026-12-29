#!/usr/bin/env node
/**
 * Writes the files at the root of dl.maevis.ai that say which releases exist: `releases.json`,
 * which the CLI, servers and phones read, and the Mac app's update feed. Upload a release's own
 * files first; these are what make it visible.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { ReleaseIndex, ReleaseIndexEntry, updateFeedFileName } from "@maevis/shared/cliRelease";
import { compareSemverVersions } from "@maevis/shared/semver";

import { latestServerMigrationId } from "./build-npm-launcher.ts";
import {
  parseUpdateManifest,
  serializeUpdateManifest,
  type UpdateManifest,
} from "./lib/update-manifest.ts";

const IndexJson = Schema.fromJsonString(ReleaseIndex);
const decodeIndex = Schema.decodeEffect(IndexJson);
const encodeIndex = Schema.encodeEffect(IndexJson);

/** `releases` with `entry` added or replaced, newest first. */
export function withRelease(
  releases: typeof ReleaseIndex.Type,
  entry: typeof ReleaseIndexEntry.Type,
): typeof ReleaseIndex.Type {
  return [...releases.filter(({ tag_name }) => tag_name !== entry.tag_name), entry].sort((a, b) =>
    compareSemverVersions(b.tag_name.slice(1), a.tag_name.slice(1)),
  );
}

/**
 * The feed sits at the root while its files stay in the release's folder. Macs update from the zip;
 * the disk image is published under another name, so the feed leaves it out.
 */
export function feedAtRoot(manifest: UpdateManifest): UpdateManifest {
  return {
    ...manifest,
    files: manifest.files
      .filter(({ url }) => url.endsWith(".zip"))
      .map((file) => ({ ...file, url: `v${manifest.version}/${file.url}` })),
  };
}

export const writeReleasePointers = Effect.fn("writeReleasePointers")(function* (input: {
  readonly version: string;
  readonly index: string;
  readonly macManifest: string;
  readonly outputDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const releases = yield* decodeIndex(yield* fs.readFileString(input.index));
  const manifest = parseUpdateManifest(
    yield* fs.readFileString(input.macManifest),
    input.macManifest,
    "macOS",
  );
  const next = withRelease(releases, {
    tag_name: `v${input.version}`,
    databaseMigration: yield* latestServerMigrationId(),
  });
  yield* fs.makeDirectory(input.outputDir, { recursive: true });
  yield* fs.writeFileString(path.join(input.outputDir, "releases.json"), yield* encodeIndex(next));
  yield* fs.writeFileString(
    path.join(input.outputDir, updateFeedFileName("latest", "darwin", "arm64")),
    serializeUpdateManifest(feedAtRoot(manifest), { platformLabel: "macOS" }),
  );
});

const command = Command.make(
  "release-pointers",
  {
    version: Flag.String("version"),
    index: Flag.String("index").pipe(Flag.withDescription("The current releases.json.")),
    macManifest: Flag.String("mac-manifest").pipe(
      Flag.withDescription("latest-mac.yml from the Mac app build."),
    ),
    outputDir: Flag.String("output-dir"),
  },
  writeReleasePointers,
).pipe(Command.withDescription("Write the release list and the Mac update feed."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(Layer.mergeAll(Logger.layer([Logger.consolePretty()]), NodeServices.layer)),
    NodeRuntime.runMain,
  );
}
