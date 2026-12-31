/** Labels for contracts values that only the clients show. */
import type { ProjectCloneSnapshot, ProjectCloneStage } from "@maevis/contracts/projectClone";
import type { RuntimeMode } from "@maevis/contracts/providerPolicy";
import type { ProviderRuntimeModeLimit } from "@maevis/contracts/server";
import type { IdleCompactionMode } from "@maevis/contracts/settings";

const PROJECT_CLONE_STAGE_LABELS: Record<ProjectCloneStage, string> = {
  connecting: "Connecting",
  counting: "Counting objects",
  receiving: "Receiving objects",
  resolving: "Resolving deltas",
  checkout: "Checking out files",
};

/** @public */
export function projectCloneProgressSummary(
  snapshot: Pick<ProjectCloneSnapshot, "stage" | "percent" | "detail" | "stalled">,
): string {
  const parts = [PROJECT_CLONE_STAGE_LABELS[snapshot.stage]];
  if (snapshot.percent !== null) parts.push(`${snapshot.percent}%`);
  // The detail carries git's last transfer speed, which a stall makes a lie.
  if (snapshot.stalled) parts.push("Stalled");
  else if (snapshot.detail) parts.push(snapshot.detail);
  return parts.join(" · ");
}

/** Why a provider cannot run `mode` in the current folder, or undefined when it can. */
export function providerRuntimeModeLimitMessage(
  limits: ReadonlyArray<ProviderRuntimeModeLimit> | undefined,
  mode: RuntimeMode,
): string | undefined {
  const limit = limits?.find((candidate) => candidate.mode === mode);
  if (limit === undefined) return undefined;
  // Only Claude's auto mode reports limits today.
  switch (limit.reason) {
    case "managed-settings":
      return "Your organization's Claude settings turn auto mode off.";
    case "user-settings":
      return "Your Claude settings turn auto mode off.";
    case "project-settings":
      return "This project's Claude settings turn auto mode off.";
    case "settings":
      return "Claude's settings turn auto mode off.";
  }
}

export const backgroundCompactionDescription =
  "Prepare context while the agent works with Codex, Claude, Pi, OpenCode 1.x. For OpenCode 2.3.1+, changes apply the next time maevis starts the server. In Codex tests, pauses fell from 7–8 seconds to about 20 ms. Codex requires remote compaction v2 and applies changes on the next turn.";

const IDLE_COMPACTION_MODE_LABELS: Record<IdleCompactionMode | "default", string> = {
  default: "Use default",
  onReturn: "When you return",
  beforeCacheExpires: "Before the cache expires (beta)",
  off: "Never",
};

/** @public Labels for `IDLE_COMPACTION_MODES` values, plus the per-instance "default". */
export function idleCompactionModeLabel(mode: IdleCompactionMode | "default"): string {
  return IDLE_COMPACTION_MODE_LABELS[mode];
}
