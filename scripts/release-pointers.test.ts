import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { newestCliReleaseVersion } from "@maevis/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { withRelease, writeReleasePointers } from "./release-pointers.ts";

it("keeps the list newest first and lists a rerun release once", () => {
  const releases = [{ tag_name: "v0.3.0" }, { tag_name: "v0.2.0" }];
  const next = withRelease(withRelease(releases, { tag_name: "v0.2.10" }), {
    tag_name: "v0.2.10",
    databaseMigration: 7,
  });
  assert.deepStrictEqual(next, [
    { tag_name: "v0.3.0" },
    { tag_name: "v0.2.10", databaseMigration: 7 },
    { tag_name: "v0.2.0" },
  ]);
  assert.equal(newestCliReleaseVersion(next, "stable"), "0.3.0");
});

it.layer(NodeServices.layer)("release pointers", (it) => {
  it.effect("points the Mac feed into the release's folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "maevis-release-pointers-" });
      yield* fs.writeFileString(path.join(dir, "index.json"), "[]");
      yield* fs.writeFileString(
        path.join(dir, "latest-mac.yml"),
        [
          "version: 0.2.0",
          "files:",
          "  - url: maevis-0.2.0-arm64.zip",
          "    sha512: abc",
          "    size: 12",
          "  - url: maevis-0.2.0-arm64.dmg",
          "    sha512: def",
          "    size: 13",
          "path: maevis-0.2.0-arm64.zip",
          "sha512: abc",
          "releaseDate: '2026-12-29T00:00:00.000Z'",
          "",
        ].join("\n"),
      );
      yield* writeReleasePointers({
        version: "0.2.0",
        index: path.join(dir, "index.json"),
        macManifest: path.join(dir, "latest-mac.yml"),
        outputDir: path.join(dir, "out"),
      });
      const feed = yield* fs.readFileString(path.join(dir, "out/latest-mac.yml"));
      assert.include(feed, "  - url: v0.2.0/maevis-0.2.0-arm64.zip");
      assert.notInclude(feed, ".dmg");
      const index = yield* fs.readFileString(path.join(dir, "out/releases.json"));
      assert.match(index, /^\[\{"tag_name":"v0\.2\.0","databaseMigration":\d+\}\]$/);
    }),
  );
});
