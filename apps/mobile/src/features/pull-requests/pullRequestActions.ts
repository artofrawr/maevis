import {
  allowedPullRequestMergeMethods,
  type PullRequestActionSubject,
} from "@maevis/client-runtime/pull-request-actions";
import {
  sourceControlClients,
  type ChangeRequestTerminology,
} from "@maevis/client-runtime/source-control-clients";
import type { PullRequestAction, PullRequestMergeMethod } from "@maevis/contracts/pullRequest";
import type { SourceControlProviderKind } from "@maevis/contracts/sourceControl";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "./pullRequestGlyphs";

export const MERGE_METHODS = {
  squash: {
    title: "Squash and merge",
    description: "Combine the commits into one commit.",
  },
  merge: {
    title: "Create a merge commit",
    description: "Keep the commits and add a merge commit.",
  },
  rebase: {
    title: "Rebase and merge",
    description: "Add the commits without a merge commit.",
  },
  "fast-forward": {
    title: "Fast-forward merge",
    description: "Add the commits as they are. Needs the branch to contain the base.",
  },
} as const satisfies Record<PullRequestMergeMethod, { title: string; description: string }>;

export function pullRequestActionLabel(
  action: PullRequestAction,
  terminology: ChangeRequestTerminology,
): string {
  switch (action) {
    case "merge":
      return `Merge ${terminology.singular}`;
    case "ready":
      return "Mark ready for review";
    case "draft":
      return "Convert to draft";
    case "close":
      return `Close ${terminology.singular}`;
    case "reopen":
      return `Reopen ${terminology.singular}`;
    case "update-branch":
      return "Update branch";
    case "enable-auto-merge":
      return "Enable auto-merge";
    case "disable-auto-merge":
      return "Disable auto-merge";
    case "revert":
      return `Create revert ${terminology.singular}`;
    case "delete-branch":
      return "Delete branch";
    case "approve-workflows":
      return "Approve workflows";
  }
}

export const PR_ACTION_ICONS = {
  merge: PullRequestGlyph.merged,
  ready: "checkmark.circle",
  draft: "pencil",
  close: "xmark",
  reopen: "arrow.clockwise",
  "update-branch": "arrow.up.circle",
  "enable-auto-merge": "clock",
  "disable-auto-merge": "xmark",
  revert: "arrow.uturn.backward",
  "delete-branch": "trash",
  "approve-workflows": "checkmark",
} as const satisfies Record<PullRequestAction, AppSymbolName>;

export function resolveMergeMethod(
  pr: PullRequestActionSubject,
  selected: PullRequestMergeMethod | null,
  projectDefault: PullRequestMergeMethod | null,
  lastUsed: PullRequestMergeMethod | undefined,
) {
  const methods = allowedPullRequestMergeMethods(pr);
  return (
    [selected, projectDefault, lastUsed, "squash" as const].find(
      (method) => method != null && methods.includes(method),
    ) ?? methods[0]
  );
}

export function mergeUnavailableReason(
  pr: PullRequestActionSubject,
  connectionAllowsWrites: boolean,
  terminology: ChangeRequestTerminology,
) {
  if (pr.state === "merged") return `This ${terminology.singular} has been merged.`;
  if (pr.state === "closed") return `Reopen this ${terminology.singular} before merging.`;
  if (!connectionAllowsWrites) return "This environment connection is read-only.";
  if (!pr.capabilities.actions.includes("merge"))
    return "This provider does not support merging here.";
  if (!pr.viewerPermissions.actions.includes("merge"))
    return `Your account cannot merge this ${terminology.singular}.`;
  if (pr.isDraft) return "Mark this draft ready for review before merging.";
  if (pr.mergeability === "conflicting") return "Resolve the branch conflicts before merging.";
  if (pr.unresolvedThreadsBlockMerge) return "Resolve all threads before merging.";
  if (!allowedPullRequestMergeMethods(pr).length)
    return "This repository has no available merge methods.";
  return null;
}

export const openOnProviderLabel = (provider: SourceControlProviderKind) =>
  `Open on ${sourceControlClients.get(provider).label}`;
