import { groupDraft, threadGroupEdits } from "@maevis/client-runtime/thread-group-editor";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { runAtomCommand } from "@maevis/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@maevis/client-runtime/state/shell";
import {
  threadGroupEditTargets,
  threadGroupName,
} from "@maevis/client-runtime/state/thread-groups";
import {
  resolveThreadGroupHeadingAction,
  type ThreadGroupHeadingAction,
  type ThreadListGroupHeading,
} from "@maevis/client-runtime/state/thread-list";
import { AuthOrchestrationOperateScope } from "@maevis/contracts/auth";
import type { ThreadGroup } from "@maevis/contracts/orchestrationV2";
import * as Cause from "effect/Cause";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import type { BulkThreadListHandlers } from "./ThreadListSelectionBar";

// Native menus and prompts call these outside React, as the web dialog's actions do.

type Thread = EnvironmentThreadShell;
type GroupChange = { readonly thread: Thread; readonly group: ThreadGroup | null };

function liveThreads(): ReadonlyArray<Thread> {
  return appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
}

function liveThread(thread: Thread): Thread {
  return (
    liveThreads().find(
      (row) => row.id === thread.id && row.environmentId === thread.environmentId,
    ) ?? thread
  );
}

function canChange(threads: ReadonlyArray<Thread>): boolean {
  if (
    threads.every((thread) =>
      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
    )
  )
    return true;
  Dialog.alert("Could not update group", "This connection cannot change threads.");
  return false;
}

/**
 * Moves threads into or out of groups, each on its own machine. A thread that changed group
 * since it was read keeps its newer group.
 */
async function setThreadGroups(changes: ReadonlyArray<GroupChange>) {
  const results = await Promise.all(
    changes.map(({ thread, group }) =>
      runAtomCommand(
        appAtomRegistry,
        threadEnvironment.setGroup,
        {
          environmentId: thread.environmentId,
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        },
        { reportFailure: false },
      ),
    ),
  );
  const failures = results.flatMap((result) => (result._tag === "Failure" ? [result] : []));
  if (failures.length === 0) return;
  const count = failures.length;
  const error = Cause.squash(failures[0]!.cause);
  Dialog.alert(
    count === results.length
      ? "Could not update group"
      : `${count} ${count === 1 ? "thread" : "threads"} could not be updated`,
    (error instanceof Error ? errorDisplayMessage(error) : null) ??
      "Check the connection and try again.",
  );
}

export function joinThreadGroup(input: Thread, groupId: string) {
  const group = appAtomRegistry
    .get(environmentThreadShells.listedThreadGroupsAtom)
    .find((candidate) => candidate.id === groupId);
  if (!group) return;
  const thread = liveThread(input);
  if (thread.group?.id === group.id || !canChange([thread])) return;
  void setThreadGroups([{ thread, group }]);
}

export function removeThreadFromGroup(input: Thread) {
  const thread = liveThread(input);
  if (!thread.group || !canChange([thread])) return;
  void setThreadGroups([{ thread, group: null }]);
}

/** Asks for a name. Typing the name of a listed group joins it. */
export function addThreadToNewGroup(input: Thread) {
  // Read before prompting so a move synced while the prompt is open is refused, not overwritten.
  const thread = liveThread(input);
  if (!canChange([thread])) return;
  Dialog.prompt({
    title: "New group",
    message: "Threads in a group list together, also across projects and machines.",
    placeholder: "Group name",
    initialValue: "",
    confirmText: "Create",
    onConfirm: (value) => {
      const name = threadGroupName(value);
      if (name === null) return;
      // Match only offered groups so typing a name cannot silently reopen a settled group.
      const group = appAtomRegistry
        .get(environmentThreadShells.listedThreadGroupsAtom)
        .find((listed) => listed.name.toLowerCase() === name.toLowerCase()) ?? {
        id: uuidv4(),
        name,
      };
      if (thread.group?.id === group.id) return;
      void setThreadGroups([{ thread, group }]);
    },
  });
}

export function threadGroupDraft(group: ThreadGroup) {
  return groupDraft(group, liveThreads());
}

export function editThreadGroup(draft: ReturnType<typeof threadGroupDraft>) {
  const changes = threadGroupEdits(draft, liveThreads());
  const targets = changes.map(({ thread }) => thread);
  if (targets.length === 0 || !canChange(targets)) return;
  void setThreadGroups(changes);
}

export function ungroupThreadGroup(group: ThreadGroup) {
  if (!canChange(threadGroupEditTargets(liveThreads(), group.id))) return;
  Dialog.confirm({
    title: `Ungroup ${group.name}?`,
    message: "Threads stay in their current lists.",
    confirmText: "Ungroup threads",
    onConfirm: () => {
      const targets = threadGroupEditTargets(liveThreads(), group.id);
      void setThreadGroups(targets.map((thread) => ({ thread, group: null })));
    },
  });
}

export type ThreadGroupHeadingChoice =
  | Exclude<ThreadGroupHeadingAction, "snooze">
  | { readonly snoozedUntil: string };

/** A group heading's Pin, Settle, Snooze and Wake run the bulk thread actions on its threads. */
export function runThreadGroupHeadingAction(
  heading: ThreadListGroupHeading,
  choice: ThreadGroupHeadingChoice,
  actions: Pick<
    BulkThreadListHandlers,
    | "pinThreads"
    | "unpinThreads"
    | "settleThreads"
    | "unsettleThreads"
    | "snoozeThreads"
    | "unsnoozeThreads"
  >,
) {
  const plan = resolveThreadGroupHeadingAction({
    heading,
    action: typeof choice === "string" ? choice : "snooze",
    threads: liveThreads(),
    now: new Date().toISOString(),
  });
  switch (plan.kind) {
    case "pin":
      return void actions.pinThreads(plan.threads);
    case "unpin":
      return void actions.unpinThreads(plan.threads);
    case "settle":
      return void actions.settleThreads(plan.threads);
    case "unsettle":
      return void actions.unsettleThreads(plan.threads);
    case "unsnooze":
      return void actions.unsnoozeThreads(plan.threads);
    case "snooze":
      if (typeof choice !== "string") void actions.snoozeThreads(plan.threads, choice.snoozedUntil);
      return;
    case "cannot-snooze":
      Dialog.alert("Could not snooze group", plan.reason);
  }
}
