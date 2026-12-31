import { capitalizeTerm } from "@maevis/client-runtime/source-control-clients";
import { thrownErrorMessage } from "@maevis/client-runtime/errors";
import { scopeThreadRef } from "@maevis/client-runtime/environment";
import { formatFilePathForClipboard } from "@maevis/client-runtime/media-actions";
import { sourceControlClients } from "@maevis/client-runtime/source-control-clients";
import {
  resolveThreadReferenceCopyTarget,
  threadChipCopyTarget,
  type ThreadReferenceCopyTarget,
} from "@maevis/client-runtime/thread-reference";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { ComposerContextClipboardFragment } from "@maevis/contracts/composerContextClipboard";
import type { ScopedThreadRef } from "@maevis/contracts/environment";
import type { ThreadPullRequestLink } from "@maevis/contracts/threadPullRequest";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextFragment,
} from "@maevis/shared/composerContextClipboard";
import { resolvePathLinkTarget } from "@maevis/shared/fileLinks";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import type { DiffPanelSelection } from "../diffPanelStore";
import { type ClipboardTarget, writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { linkedThreadTitle } from "../linkedThreadSurface";
import type { RightPanelSurface } from "../rightPanelStore";

const COPY_FEEDBACK_TOAST_TIMEOUT_MS = 2_500;
let activeCopyFeedbackToastId: ReturnType<typeof toastManager.add> | null = null;

export interface CopyReferenceOptions {
  /** Show a brief confirmation toast naming what was copied (used for keyboard shortcuts and command palette). */
  readonly notifySuccess?: boolean;
}

export type ActiveReferenceCopyKind =
  | "browser-url"
  | "pull-request"
  | "issue"
  | "file"
  | "folder"
  | "commit"
  | "thread";

export interface ActiveReferenceCopyTarget {
  readonly kind: ActiveReferenceCopyKind;
  readonly value: string;
  readonly description: string;
  readonly fragment?: ComposerContextClipboardFragment;
  readonly clipboardTarget: ClipboardTarget;
  readonly paletteTitle: string;
  readonly paletteSearchTerms: ReadonlyArray<string>;
  readonly successTitle: string;
  readonly failureTitle: string;
}

export interface ResolveActiveReferenceCopyTargetInput {
  readonly activeSurface: RightPanelSurface | null;
  readonly browserUrl?: string | null | undefined;
  readonly pullRequestUrl?: string | null | undefined;
  readonly issueUrl?: string | null | undefined;
  readonly workspaceRoot?: string | null | undefined;
  readonly diffSelection?: DiffPanelSelection | null | undefined;
  readonly sideThreadTitle?: string | null | undefined;
  readonly panelEnvironmentId?: EnvironmentId | null | undefined;
  readonly thread: {
    readonly threadRef: ScopedThreadRef;
    readonly title: string;
    readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
    readonly linkedPullRequestUrl?: string | null | undefined;
  } | null;
  readonly webAppOrigin?: string | undefined;
}

function pullRequestCopyTarget(url: string): ActiveReferenceCopyTarget {
  const terminology = (
    sourceControlClients.findByChangeRequestUrl(url) ?? sourceControlClients.get(undefined)
  ).changeRequest;
  return {
    kind: "pull-request",
    value: url,
    description: url,
    clipboardTarget: {
      target: `${terminology.singular} link`,
      unavailableMessage: `Clipboard API is unavailable while copying ${terminology.singular} link.`,
      failureMessage: `Failed to copy ${terminology.singular} link to the clipboard.`,
    },
    paletteTitle: `Copy ${terminology.shortLabel} link`,
    paletteSearchTerms: [
      "copy",
      "pull request",
      "pr",
      "merge request",
      "mr",
      "link",
      "url",
      "reference",
    ],
    successTitle: `${capitalizeTerm(terminology.shortLabel)} link copied`,
    failureTitle: `Failed to copy ${terminology.shortLabel} link`,
  };
}

function threadCopyTarget(target: ThreadReferenceCopyTarget): ActiveReferenceCopyTarget {
  return {
    kind: "thread",
    value: target.value,
    description: target.description,
    ...(target.fragment === undefined ? {} : { fragment: target.fragment }),
    clipboardTarget: {
      target: target.clipboardTarget,
      unavailableMessage: "Clipboard API is unavailable while copying thread.",
      failureMessage: "Failed to copy thread to the clipboard.",
    },
    paletteTitle: "Copy thread",
    paletteSearchTerms: ["copy", "thread", "thread id", "link", "reference"],
    successTitle: target.successTitle,
    failureTitle: target.failureTitle,
  };
}

function filePathCopyTarget(
  relativePath: string,
  workspaceRoot: string | null | undefined,
): ActiveReferenceCopyTarget {
  const value = formatFilePathForClipboard(
    relativePath,
    resolvePathLinkTarget(relativePath, workspaceRoot ?? ""),
  );
  return {
    kind: "file",
    value,
    description: value,
    clipboardTarget: {
      target: "file path",
      unavailableMessage: "Clipboard API is unavailable while copying file path.",
      failureMessage: "Failed to copy file path to the clipboard.",
    },
    paletteTitle: "Copy file path",
    paletteSearchTerms: ["copy", "file", "path", "link", "reference"],
    successTitle: "File path copied",
    failureTitle: "Failed to copy file path",
  };
}

/**
 * Resolves what `thread.copyReference` (Cmd/Ctrl+Shift+C) should copy.
 * An open right-panel surface with its own URL, path, commit, or thread takes priority;
 * otherwise this falls back to the active thread's linked PR or thread link.
 */
export function resolveActiveReferenceCopyTarget(
  input: ResolveActiveReferenceCopyTargetInput,
): ActiveReferenceCopyTarget | null {
  const { activeSurface } = input;
  if (activeSurface !== null) {
    switch (activeSurface.kind) {
      case "pull-request": {
        const url = input.pullRequestUrl?.trim() ?? "";
        // Wait while an open PR pane is still loading rather than copying another PR or the thread.
        return url.length > 0 ? pullRequestCopyTarget(url) : null;
      }
      case "issue": {
        const url = input.issueUrl?.trim() ?? "";
        // Wait while an open issue pane is still loading rather than copying the thread.
        if (url.length === 0) return null;
        return {
          kind: "issue",
          value: url,
          description: url,
          clipboardTarget: {
            target: "issue link",
            unavailableMessage: "Clipboard API is unavailable while copying issue link.",
            failureMessage: "Failed to copy issue link to the clipboard.",
          },
          paletteTitle: "Copy issue link",
          paletteSearchTerms: ["copy", "issue", "link", "url", "reference"],
          successTitle: "Issue link copied",
          failureTitle: "Failed to copy issue link",
        };
      }
      case "file": {
        if (
          activeSurface.attachment === undefined &&
          activeSurface.relativePath.trim().length > 0
        ) {
          return filePathCopyTarget(activeSurface.relativePath, input.workspaceRoot);
        }
        break;
      }
      case "files": {
        const workspaceRoot = input.workspaceRoot?.trim() ?? "";
        if (workspaceRoot.length > 0) {
          const value = formatFilePathForClipboard(workspaceRoot);
          return {
            kind: "folder",
            value,
            description: value,
            clipboardTarget: {
              target: "folder path",
              unavailableMessage: "Clipboard API is unavailable while copying folder path.",
              failureMessage: "Failed to copy folder path to the clipboard.",
            },
            paletteTitle: "Copy folder path",
            paletteSearchTerms: ["copy", "folder", "directory", "path", "files", "reference"],
            successTitle: "Folder path copied",
            failureTitle: "Failed to copy folder path",
          };
        }
        break;
      }
      case "diff": {
        const selection = input.diffSelection;
        if (
          selection?.kind === "turn" &&
          selection.filePath &&
          selection.filePath.trim().length > 0
        ) {
          return filePathCopyTarget(selection.filePath, input.workspaceRoot);
        }
        if (selection?.kind === "commit" && selection.sha.trim().length > 0) {
          return {
            kind: "commit",
            value: selection.sha,
            description: selection.sha,
            clipboardTarget: {
              target: "commit SHA",
              unavailableMessage: "Clipboard API is unavailable while copying commit SHA.",
              failureMessage: "Failed to copy commit SHA to the clipboard.",
            },
            paletteTitle: "Copy commit SHA",
            paletteSearchTerms: ["copy", "commit", "sha", "hash", "diff", "reference"],
            successTitle: "Commit SHA copied",
            failureTitle: "Failed to copy commit SHA",
          };
        }
        break;
      }
      case "thread": {
        if (input.panelEnvironmentId) {
          const ref = scopeThreadRef(input.panelEnvironmentId, activeSurface.threadId);
          return threadCopyTarget(
            threadChipCopyTarget(ref, input.sideThreadTitle ?? "", input.webAppOrigin),
          );
        }
        break;
      }
      case "linked-thread": {
        const ref = scopeThreadRef(activeSurface.environmentId, activeSurface.threadId);
        const title = linkedThreadTitle(activeSurface, activeSurface.label);
        return threadCopyTarget(threadChipCopyTarget(ref, title, input.webAppOrigin));
      }
      case "pull-requests":
      case "subagents":
      case "device":
      case "terminal":
      case "workflow-run":
        break;
    }
  }

  if (input.thread === null) return null;
  const fallback = resolveThreadReferenceCopyTarget({
    threadRef: input.thread.threadRef,
    title: input.thread.title,
    ...(input.thread.pullRequests === undefined ? {} : { pullRequests: input.thread.pullRequests }),
    ...(input.thread.linkedPullRequestUrl === undefined
      ? {}
      : { linkedPullRequestUrl: input.thread.linkedPullRequestUrl }),
    ...(input.webAppOrigin === undefined ? {} : { webAppOrigin: input.webAppOrigin }),
  });
  if (fallback === null) return null;
  return fallback.kind === "pull-request"
    ? pullRequestCopyTarget(fallback.value)
    : threadCopyTarget(fallback);
}

function showCopySuccessToast(title: string, description: string): void {
  if (activeCopyFeedbackToastId !== null) {
    toastManager.close(activeCopyFeedbackToastId);
  }
  activeCopyFeedbackToastId = toastManager.add(
    stackedThreadToast({
      type: "success",
      title,
      description,
      timeout: COPY_FEEDBACK_TOAST_TIMEOUT_MS,
    }),
  );
}

export async function copyActiveReference(
  target: ActiveReferenceCopyTarget,
  options?: CopyReferenceOptions,
): Promise<void> {
  const fragment = target.fragment ? encodeComposerContextFragment(target.fragment) : null;
  try {
    const didCopy = await writeTextToClipboard(
      target.value,
      target.clipboardTarget,
      fragment ? { [COMPOSER_CONTEXT_CLIPBOARD_MIME]: fragment } : undefined,
    );
    if (didCopy && options?.notifySuccess) {
      showCopySuccessToast(target.successTitle, target.description);
    }
  } catch (error) {
    console.error(error);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: target.failureTitle,
        description: thrownErrorMessage(error) ?? "An error occurred.",
      }),
    );
  }
}

export async function copyThreadReference(
  target: ThreadReferenceCopyTarget,
  options?: CopyReferenceOptions,
): Promise<void> {
  const fragment = target.fragment ? encodeComposerContextFragment(target.fragment) : null;
  try {
    const didCopy = await writeTextToClipboard(
      target.value,
      target.kind === "pull-request"
        ? {
            target: target.clipboardTarget,
            unavailableMessage: "Clipboard API is unavailable while copying pull request link.",
            failureMessage: "Failed to copy pull request link to the clipboard.",
          }
        : {
            target: target.clipboardTarget,
            unavailableMessage: "Clipboard API is unavailable while copying thread.",
            failureMessage: "Failed to copy thread to the clipboard.",
          },
      fragment ? { [COMPOSER_CONTEXT_CLIPBOARD_MIME]: fragment } : undefined,
    );
    if (didCopy && options?.notifySuccess) {
      showCopySuccessToast(target.successTitle, target.description);
    }
  } catch (error) {
    console.error(error);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: target.failureTitle,
        description: thrownErrorMessage(error) ?? "An error occurred.",
      }),
    );
  }
}
