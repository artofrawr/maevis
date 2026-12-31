import { describe, expect, it } from "vite-plus/test";

import { formatConjunctionList } from "./listFormat.ts";

describe("formatConjunctionList", () => {
  it("joins with commas and a final and", () => {
    expect(formatConjunctionList(["A", "B", "C"])).toBe("A, B, and C");
    expect(formatConjunctionList(["A", "B"])).toBe("A and B");
  });
});
