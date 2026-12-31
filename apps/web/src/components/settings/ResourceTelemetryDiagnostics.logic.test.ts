import { describe, expect, it } from "vite-plus/test";

import {
  formatCpuPercent,
  formatCpuTime,
  formatDurationMicros,
  formatDurationSeconds,
  formatHistoryWindowLabel,
  formatSamplingStatus,
} from "./ResourceTelemetryDiagnostics.logic";

describe("formatCpuPercent", () => {
  it("keeps toFixed rounding and skips digit grouping", () => {
    expect(formatCpuPercent(0.15)).toBe((0.15).toFixed(1));
    expect(formatCpuPercent(1234.56)).toBe("1234.6");
  });
});

describe("formatCpuTime", () => {
  it("drops whole-number decimals and picks the unit after rounding", () => {
    expect(formatCpuTime(12)).toBe("12s");
    expect(formatCpuTime(59.97)).toBe("1m");
    expect(formatCpuTime(5_400)).toBe("1.50h");
  });
});

describe("duration formatters", () => {
  it("drops whole-number decimals", () => {
    expect(formatDurationMicros(2_000)).toBe("2 ms");
    expect(formatDurationMicros(1_999_999)).toBe("2 s");
    expect(formatDurationSeconds(2.25)).toBe("2.25");
  });
});

describe("formatSamplingStatus", () => {
  it("writes the interval", () => {
    expect(formatSamplingStatus(1_500)).toBe("Sampling every 1.5 seconds");
  });
});

describe("formatHistoryWindowLabel", () => {
  it("writes window durations", () => {
    expect(formatHistoryWindowLabel(15 * 60_000)).toBe("15m");
    expect(formatHistoryWindowLabel(60 * 60_000)).toBe("1h");
  });
});
