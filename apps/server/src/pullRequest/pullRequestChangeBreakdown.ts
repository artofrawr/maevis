import type { PullRequestChangeBreakdown } from "@maevis/contracts/pullRequest";
import { summarizeChangedFiles } from "@maevis/shared/changedFileKind";
import type { ProviderFileStats } from "@maevis/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
