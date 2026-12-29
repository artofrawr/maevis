import type { AgentFeedbackMode } from "@maevis/contracts/settings";
import type { V2AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@maevis/provider-core/server/runtimeInstructions";

import {
  MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS,
  maevisOrchestrationSections,
} from "@maevis/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface MaevisToolAvailability {
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly homeWidgets?: boolean;
}

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  availability: MaevisToolAvailability = { device: false },
): Record<string, V2AdditionalContextEntry> {
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      maevisOrchestrationSections(availability.nativeSubagents, {
        themeRouting: true,
        widgetRouting: availability.homeWidgets === true,
      }).map((section, index) => [
        `maevis_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    maevis_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    },
    // Instructions for unavailable tools would steer the model away from its remaining automation.
    ...(availability.device
      ? { maevis_tools: { kind: "application", value: MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS } }
      : {}),
  };
}
