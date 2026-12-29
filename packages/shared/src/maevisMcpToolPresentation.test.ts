import { describe, expect, it } from "vite-plus/test";

import {
  MAEVIS_MCP_TOOL_NAMES,
  resolveMaevisMcpSummaryAction,
  resolveMaevisMcpToolPresentation,
} from "./maevisMcpToolPresentation.ts";

describe("resolveMaevisMcpToolPresentation", () => {
  it("recognizes every maevis tool across provider prefixes and completion suffixes", () => {
    for (const tool of MAEVIS_MCP_TOOL_NAMES) {
      const presentation = resolveMaevisMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__maevis__",
        "mcp__maevis__",
        "mcp__maevis__",
        "maevis.",
        "maevis.",
        "maevis-direct.",
        "mcp__maevis_direct__",
        "maevis/",
        "maevis:",
        "mcp_maevis_",
        "maevis ",
        "maevis · ",
      ]) {
        expect(resolveMaevisMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveMaevisMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveMaevisMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveMaevisMcpSummaryAction("mcp__maevis__maevis_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveMaevisMcpSummaryAction("maevis_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveMaevisMcpSummaryAction("maevis_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveMaevisMcpSummaryAction("maevis_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(
      resolveMaevisMcpSummaryAction("maevis_thread_configure", {
        toolName: "maevis_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveMaevisMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
