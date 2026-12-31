import { expect, it } from "vite-plus/test";

import { createReviewDiffCache } from "./reviewDiffReuse.ts";

it("reuses a parsed diff only for the same text, within its budget", () => {
  const cache = createReviewDiffCache<object>({ empty: {}, maxDiffs: 2, maxCharacters: 10 });
  const open = (key: string, text: string | null) =>
    cache.getOrParse({ key, text, parse: () => ({ text }) });

  const changes = open("changes", "aaaa");
  open("changes", null);
  expect(open("changes", "aaaa"), "after loading again").toBe(changes);
  expect(open("changes", "bbbb")).toEqual({ text: "bbbb" });

  const recent = open("changes", "aaaa");
  const evicted = open("uncommitted", "cccc");
  open("changes", "aaaa");
  open("turn", "dd");
  expect(open("changes", "aaaa"), "recently used").toBe(recent);
  expect(open("uncommitted", "cccc"), "over the count").not.toBe(evicted);

  open("turn", "dddddddd");
  expect(open("changes", "aaaa"), "over the characters").not.toBe(recent);

  const kept = open("changes", "aaaa");
  expect(open("huge", "x".repeat(11))).not.toBe(open("huge", "x".repeat(11)));
  expect(open("changes", "aaaa"), "beside an oversized diff").toBe(kept);
  cache.clear();
  expect(open("changes", "aaaa")).not.toBe(kept);
});
