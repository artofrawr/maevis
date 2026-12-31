import { describe, expect, it } from "vite-plus/test";

import { formatDiagnosticsDuration } from "./DiagnosticsSettings.logic";

describe("formatDiagnosticsDuration", () => {
  it("keeps rounding and drops an all-zero fraction", () => {
    expect(formatDiagnosticsDuration(999.4)).toBe("999 ms");
    expect(formatDiagnosticsDuration(1_999.6)).toBe("2 s");
    expect(formatDiagnosticsDuration(10_000)).toBe("10 s");
  });
});
