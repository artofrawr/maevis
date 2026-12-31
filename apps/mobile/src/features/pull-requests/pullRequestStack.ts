import {
  pullRequestStackMergeLabel as sharedPullRequestStackMergeLabel,
  pullRequestStackMergeScope,
} from "@maevis/client-runtime/pull-request-stack";
import type { ChangeRequestTerminology } from "@maevis/client-runtime/source-control-clients";
import type { PullRequestStack } from "@maevis/contracts/pullRequest";

export {
  pullRequestLayerParams,
  savedPullRequestStack,
  singlePullRequestMergeAllowed,
} from "@maevis/client-runtime/pull-request-stack";

export function pullRequestStackMerge(
  stack: PullRequestStack,
  number: number,
  terminology: ChangeRequestTerminology,
) {
  const { blocker, ...scope } = pullRequestStackMergeScope(stack, number);
  const reason =
    blocker === "not-in-stack"
      ? `This ${terminology.singular} is no longer in the stack. Refresh it.`
      : blocker === "no-open-layers"
        ? `There are no open layers to merge through this ${terminology.singular}.`
        : blocker === "closed-layers"
          ? "Reopen the closed layers before merging this stack."
          : blocker === "draft-layers"
            ? "Mark every layer being merged ready for review."
            : blocker === "missing-revisions"
              ? "Refresh the stack to load its latest revisions before merging."
              : null;
  return { ...scope, reason };
}

export function pullRequestStackMergeLabel(label: string, count: number, number: number) {
  return sharedPullRequestStackMergeLabel(label, count, number);
}
