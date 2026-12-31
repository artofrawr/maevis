import { capitalizeTerm } from "@maevis/client-runtime/source-control-clients";
import {
  pullRequestLinkProject,
  resolveLinkPullRequestInput,
} from "@maevis/client-runtime/pull-request-link-input";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@maevis/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@maevis/client-runtime/state/runtime";
import {
  canStartThreadPullRequestWatch,
  planThreadPullRequestMutation,
} from "@maevis/client-runtime/thread-pull-request-compatibility";
import { sourceControlClients } from "@maevis/client-runtime/source-control-clients";
import { AuthOrchestrationOperateScope } from "@maevis/contracts/auth";
import type { ThreadPullRequestLink } from "@maevis/contracts/threadPullRequest";
import * as Clipboard from "expo-clipboard";

import * as Dialog from "../../components/ui/Dialog";

import { notifyClipboardWriteStart } from "../../lib/clipboardWriteObserver";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { MenuProps } from "../../components/ui/Menu.types";
import type { EnvironmentRuntimeState } from "../../state/remote-runtime-types";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

type MenuAction = MenuProps["actions"][number];

export function useLinkedPullRequestActions(input: {
  readonly thread: EnvironmentThreadShell | null;
  readonly project: EnvironmentProject | null;
  readonly runtime: EnvironmentRuntimeState | null;
}) {
  const { thread, project, runtime } = input;
  const terminology = sourceControlClients.get(project?.repositoryIdentity?.provider).changeRequest;
  const capabilities = runtime?.serverConfig?.environment.capabilities;
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const canEdit = canOperate && capabilities !== undefined;
  const canWatch = canOperate && capabilities?.threadPullRequestWatch === true;
  const canStartWatch = canWatch && thread !== null && canStartThreadPullRequestWatch(thread);
  const link = useAtomCommand(threadEnvironment.linkPullRequest, { reportFailure: false });
  const unlink = useAtomCommand(threadEnvironment.unlinkPullRequest, { reportFailure: false });
  const watch = useAtomCommand(threadEnvironment.watchPullRequest, { reportFailure: false });

  const run = async (
    failureTitle: string,
    pending: Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    const result = await pending;
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    Dialog.alert(failureTitle, errorDisplayMessage(cause) ?? "Try again.");
  };

  const setLinked = (
    reference: { host: string; repository: string; number: number; url: string },
    linked: boolean,
  ) => {
    if (thread === null) return;
    const mutation = planThreadPullRequestMutation({
      capabilities,
      threadId: thread.id,
      reference,
      linked,
    });
    if (mutation === null) return;
    const environmentId = thread.environmentId;
    void run(
      linked
        ? `Couldn't link this ${terminology.singular}`
        : `Couldn't unlink this ${terminology.singular}`,
      mutation.type === "thread.pull-request.link"
        ? link({ environmentId, input: mutation.input })
        : unlink({ environmentId, input: mutation.input }),
    );
  };

  const promptLink = () => {
    Dialog.prompt({
      title: `Link ${terminology.singular}`,
      message: `Paste a ${terminology.singular} URL, or enter 123 / #123 for this thread's repository.`,
      placeholder: `${capitalizeTerm(terminology.singular)} URL or #42`,
      initialValue: "",
      confirmText: "Link",
      onConfirm: (reference) => {
        const resolved = resolveLinkPullRequestInput({
          reference,
          project: pullRequestLinkProject(project?.repositoryIdentity),
          hasProject: () => true,
        });
        if (resolved === null) {
          Dialog.alert(
            `Couldn't link this ${terminology.singular}`,
            `Use a ${terminology.singular} URL, 123, or #123.`,
          );
          return;
        }
        if ("error" in resolved) {
          Dialog.alert(`Couldn't link this ${terminology.singular}`, resolved.error);
          return;
        }
        setLinked(resolved.link, true);
      },
    });
  };

  const menuActions = (link: ThreadPullRequestLink): MenuAction[] => {
    const open = link.snapshot === null || link.snapshot.state === "open";
    const watching = link.watch !== undefined;
    return [
      { id: "copy", title: "Copy link", image: "link" },
      { id: "browser", title: "Open in browser", image: "safari" },
      ...((watching ? canWatch : canStartWatch) && open
        ? [
            {
              id: "watch",
              title: watching ? "Stop watching" : "Watch for changes",
              image: watching ? "eye.slash" : "eye",
            },
          ]
        : []),
      ...(canEdit
        ? [
            {
              id: "unlink",
              title: link.source === "stack" ? "Dismiss from thread" : "Unlink from thread",
              image: "xmark",
              attributes: { destructive: true },
            },
          ]
        : []),
    ];
  };

  const onMenuAction = (link: ThreadPullRequestLink, action: string) => {
    if (action === "copy") {
      notifyClipboardWriteStart();
      void Clipboard.setStringAsync(link.url);
    } else if (action === "browser")
      void tryOpenExternalUrl(link.url, "pull-request").then((opened) => {
        if (!opened) {
          const term = (
            sourceControlClients.findByChangeRequestUrl(link.url) ??
            sourceControlClients.get(undefined)
          ).changeRequest;
          Dialog.alert(
            `Unable to open ${term.shortLabel}`,
            `The ${term.singular} could not be opened.`,
          );
        }
      });
    else if (action === "watch" && thread !== null)
      void run(
        "Couldn't change watching",
        watch({
          environmentId: thread.environmentId,
          input: {
            threadId: thread.id,
            host: link.host,
            repository: link.repository,
            number: link.number,
            watching: link.watch === undefined,
          },
        }),
      );
    else if (action === "unlink") setLinked(link, false);
  };

  return { canLink: canEdit, terminology, promptLink, menuActions, onMenuAction };
}

export type LinkedPullRequestActions = ReturnType<typeof useLinkedPullRequestActions>;
