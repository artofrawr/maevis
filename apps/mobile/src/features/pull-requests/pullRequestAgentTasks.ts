import type { PullRequestAgentTask } from "@maevis/client-runtime/pull-request-agent-tasks";
import { sourceControlClients } from "@maevis/client-runtime/source-control-clients";
import type { MenuAction } from "@react-native-menu/menu";
import type {
  PullRequestDetail,
  PullRequestLinkedThreadsResult,
} from "@maevis/contracts/pullRequest";

export function pullRequestAgentThreadActions(
  threads: PullRequestLinkedThreadsResult["threads"],
  task: PullRequestAgentTask,
  canAsk: boolean,
): MenuAction[] {
  const active: MenuAction[] = [];
  const settled: MenuAction[] = [];
  for (const thread of threads) {
    const action = {
      id: `${task}:${thread.id}`,
      title: thread.title,
      subtitle: thread.archivedAt
        ? "Archived thread"
        : thread.settled
          ? "Settled thread"
          : "Continue thread",
      image: "bubble.left.and.bubble.right",
      attributes: { disabled: task !== "ask" && Boolean(thread.archivedAt) },
    };
    (thread.settled ? settled : active).push(action);
  }
  return [
    ...(canAsk ? [{ id: `${task}:new`, title: "Start a new thread", image: "plus" }] : []),
    ...active,
    ...(settled.length
      ? [{ id: `${task}:settled`, title: "Settled threads", subactions: settled }]
      : []),
  ];
}

export function pullRequestAgentActions(pr: PullRequestDetail, canWatch: boolean) {
  const term = sourceControlClients.get(pr.provider).changeRequest;
  return [
    {
      task: "ask",
      title: "Ask a question",
      icon: "bubble.left.and.text.bubble.right",
      disabled: false,
    },
    {
      task: "explain",
      title: `Explain this ${term.shortLabel}`,
      icon: "book",
      disabled: false,
    },
    {
      task: "feedback",
      title: "Address feedback",
      icon: "wrench.and.screwdriver",
      disabled: pr.state !== "open",
    },
    {
      task: "conflicts",
      title: "Resolve conflicts",
      icon: "arrow.triangle.branch",
      disabled: pr.state !== "open" || pr.mergeability !== "conflicting",
    },
    {
      task: "watch",
      title: `Watch ${term.shortLabel}`,
      icon: "eye",
      disabled: pr.state !== "open" || !canWatch,
    },
  ] as const;
}
