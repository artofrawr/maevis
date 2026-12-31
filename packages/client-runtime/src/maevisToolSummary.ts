import type { MaevisMcpToolSummaryAction } from "@maevis/shared/maevisMcpToolPresentation";

export interface MaevisToolSummaryCall {
  readonly input: unknown;
  readonly output: unknown;
  readonly outcome: "completed" | "failed" | "unfinished";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function id(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

interface ToolResult {
  readonly data?: Record<string, unknown>;
  readonly failed: boolean;
}

function readResult(value: unknown, depth = 0): ToolResult {
  if (depth > 4) return { failed: false };
  if (typeof value === "string") {
    try {
      return readResult(JSON.parse(value), depth + 1);
    } catch {
      return { failed: false };
    }
  }
  if (Array.isArray(value)) {
    let data: ToolResult["data"];
    let failed = false;
    for (const block of value) {
      const record = asRecord(block);
      const text = record?.text ?? asRecord(record?.content)?.text;
      const result = readResult(asRecord(text)?.text ?? text, depth + 1);
      data ??= result.data;
      failed ||= result.failed;
    }
    return { ...(data ? { data } : {}), failed };
  }
  const record = asRecord(value);
  if (!record) return { failed: false };
  const failed =
    record.isError === true ||
    record.is_error === true ||
    (typeof record._tag === "string" && /(?:Error|Failure)$/.test(record._tag)) ||
    record.error != null;
  const content = record.structuredContent ?? record.content;
  if (content !== undefined) {
    const result = readResult(content, depth + 1);
    return { ...(result.data ? { data: result.data } : {}), failed: failed || result.failed };
  }
  return { data: record, failed };
}

function readInput(value: unknown): Record<string, unknown> | undefined {
  const input = readResult(value).data;
  // Historical Cursor items retain the MCP args envelope.
  return input && typeof input.toolName === "string" ? asRecord(input.args) : input;
}

/** MCP errors can be returned as data even when the provider completed the tool call. */
export function maevisToolResultIndicatesFailure(output: unknown): boolean {
  return readResult(output).failed;
}

// A row's static past-tense verb ("Opened a pull request") is wrong when the call reports another outcome.
export function maevisToolOutcomeLabel(
  action: MaevisMcpToolSummaryAction,
  call: MaevisToolSummaryCall,
  changeRequest?: { readonly label: string; readonly number: number },
): string | undefined {
  if (
    action !== "watch-pr" &&
    action !== "create-pr" &&
    action !== "merge-pr" &&
    action !== "write-pr-guides" &&
    action !== "ci-rerun"
  ) {
    return undefined;
  }
  const output = readResult(call.output).data;
  if (action === "watch-pr" && output?.watching === false && changeRequest !== undefined) {
    const { label } = changeRequest;
    const number = String(changeRequest.number);
    if (output.state === "merged") {
      return `${label} #${number} already merged`;
    }
    if (output.state === "closed") {
      return `${label} #${number} already closed`;
    }
  }
  const contradicted =
    action === "watch-pr"
      ? output?.watching === false
      : action === "create-pr"
        ? output?.created === false
        : action === "merge-pr"
          ? output?.state === undefined
            ? readInput(call.input)?.auto === true
            : output.state !== "merged"
          : action === "write-pr-guides"
            ? Array.isArray(output?.guides) &&
              output.guides.some((guide) => asRecord(guide)?.outcome === "failed")
            : Array.isArray(output?.checks) &&
              (output.checks.length === 0 ||
                output.checks.some((check) => asRecord(check)?.rerun !== true));
  return contradicted ? summarizeMaevisToolCalls(action, [call]).label : undefined;
}

function countEntities(ids: ReadonlyArray<string | undefined>): number {
  return (
    new Set(ids.filter((value) => value !== undefined)).size +
    ids.filter((value) => value === undefined).length
  );
}

/** One PR per single call; a batch counts what its result reports. Null when a count was lost. */
function pullRequestCount(
  calls: ReadonlyArray<{
    readonly input: Record<string, unknown> | undefined;
    readonly output: Record<string, unknown> | undefined;
  }>,
  countKey: "linkedCount" | "unlinkedCount",
): number | null {
  let count = 0;
  for (const call of calls) {
    const reported = call.output?.[countKey];
    if (typeof reported === "number") count += reported;
    else if (call.input?.url !== undefined || call.input?.number !== undefined) count += 1;
    // A batch result too large to compact loses its count, so the label drops the number.
    else return null;
  }
  return count;
}

export function summarizeMaevisToolCalls(
  action: MaevisMcpToolSummaryAction,
  calls: ReadonlyArray<MaevisToolSummaryCall>,
): { label: string; failedCount: number } {
  const results = calls.map((call) => {
    const result = readResult(call.output);
    return {
      input: readInput(call.input),
      output: result.data,
      outcome: result.failed ? ("failed" as const) : call.outcome,
    };
  });
  const completed = results.filter((call) => call.outcome === "completed");
  let failedCount = results.filter((call) => call.outcome === "failed").length;
  const done = completed.length > 0;
  const selected = done ? completed : results;
  const entityIds = (key: string) =>
    selected.map((call) => id(call.output?.[key]) ?? id(call.input?.[key]));
  const projectIds = selected.map(
    (call) => id(call.output?.id) ?? id(call.output?.projectId) ?? id(call.input?.projectId),
  );
  const threadIds = selected.map(
    (call) =>
      id(call.output?.threadId) ??
      id(asRecord(call.output?.thread)?.threadId) ??
      id(call.input?.threadId),
  );
  // A name means one server per environment and project: the same name elsewhere is another.
  const mcpServerIds = selected.map((call) => {
    const name = id(call.input?.name);
    return name === undefined
      ? undefined
      : `${id(call.input?.environmentId) ?? ""}\n${id(call.input?.projectId) ?? ""}\n${name}`;
  });
  let label: string;
  switch (action) {
    case "delegate": {
      const count = countEntities(entityIds("taskId"));
      label = done
        ? `Delegated ${count} ${count === 1 ? "task" : "tasks"}`
        : `Tried to delegate ${count} ${count === 1 ? "task" : "tasks"}`;
      break;
    }
    case "thread-interrupt": {
      const count = countEntities(threadIds);
      label = done
        ? `Requested interrupts for ${count} ${count === 1 ? "thread" : "threads"}`
        : `Tried to interrupt ${count} ${count === 1 ? "thread" : "threads"}`;
      break;
    }
    case "workflow-stop": {
      const count = countEntities(entityIds("subagentId"));
      label = done
        ? `Requested stops for ${count} ${count === 1 ? "workflow" : "workflows"}`
        : `Tried to stop ${count} ${count === 1 ? "workflow" : "workflows"}`;
      break;
    }
    case "task-cancel": {
      const count = countEntities(entityIds("taskId"));
      label = done
        ? `Requested cancellation of ${count} ${count === 1 ? "task" : "tasks"}`
        : `Tried to cancel ${count} ${count === 1 ? "task" : "tasks"}`;
      break;
    }
    case "thread-fork": {
      const count = selected.length;
      label = done
        ? `Requested ${count} thread ${count === 1 ? "fork" : "forks"}`
        : `Tried to request ${count} thread ${count === 1 ? "fork" : "forks"}`;
      break;
    }
    case "thread-merge": {
      const count = selected.length;
      label = done
        ? `Requested ${count} context ${count === 1 ? "merge" : "merges"}`
        : `Tried to request ${count} context ${count === 1 ? "merge" : "merges"}`;
      break;
    }
    case "thread-update": {
      const count = countEntities(threadIds);
      label = done
        ? `Updated ${count} ${count === 1 ? "thread" : "threads"}`
        : `Tried to update ${count} ${count === 1 ? "thread" : "threads"}`;
      break;
    }
    case "queue-read": {
      const count = countEntities(entityIds("queuedRunId"));
      label = done
        ? `Read ${count} queued ${count === 1 ? "message" : "messages"}`
        : `Tried to read ${count} queued ${count === 1 ? "message" : "messages"}`;
      break;
    }
    case "queue-edit": {
      const count = countEntities(entityIds("queuedRunId"));
      label = done
        ? `Edited ${count} queued ${count === 1 ? "message" : "messages"}`
        : `Tried to edit ${count} queued ${count === 1 ? "message" : "messages"}`;
      break;
    }
    case "queue-cancel": {
      const count = countEntities(entityIds("queuedRunId"));
      label = done
        ? `Requested cancellation of ${count} queued ${count === 1 ? "run" : "runs"}`
        : `Tried to cancel ${count} queued ${count === 1 ? "run" : "runs"}`;
      break;
    }
    case "queue-reorder": {
      const count = countEntities(entityIds("queuedRunId"));
      label = done
        ? `Reordered ${count} queued ${count === 1 ? "run" : "runs"}`
        : `Tried to reorder ${count} queued ${count === 1 ? "run" : "runs"}`;
      break;
    }
    case "queue-steer": {
      const count = countEntities(entityIds("queuedRunId"));
      label = done
        ? `Requested steering with ${count} queued ${count === 1 ? "message" : "messages"}`
        : `Tried to steer with ${count} queued ${count === 1 ? "message" : "messages"}`;
      break;
    }
    case "question-read": {
      const count = countEntities(entityIds("requestId"));
      label = done
        ? `Read ${count} pending question ${count === 1 ? "request" : "requests"}`
        : `Tried to read ${count} pending question ${count === 1 ? "request" : "requests"}`;
      break;
    }
    case "question-respond": {
      const count = countEntities(entityIds("requestId"));
      label = done
        ? `Answered ${count} pending question ${count === 1 ? "request" : "requests"}`
        : `Tried to answer ${count} pending question ${count === 1 ? "request" : "requests"}`;
      break;
    }
    case "secret-request": {
      const count = selected.length;
      label = done
        ? `Asked for ${count} ${count === 1 ? "secret" : "secrets"}`
        : `Tried to ask for ${count} ${count === 1 ? "secret" : "secrets"}`;
      break;
    }
    case "worktree-handoff": {
      const count = countEntities(entityIds("worktreePath"));
      label = done
        ? `Handed off to ${count} ${count === 1 ? "worktree" : "worktrees"}`
        : `Tried to hand off to ${count} ${count === 1 ? "worktree" : "worktrees"}`;
      break;
    }
    case "project-read": {
      const count = countEntities(projectIds);
      label = done
        ? `Read ${count} ${count === 1 ? "project" : "projects"}`
        : `Tried to read ${count} ${count === 1 ? "project" : "projects"}`;
      break;
    }
    case "project-create": {
      const count = countEntities(projectIds);
      label = done
        ? `Registered ${count} ${count === 1 ? "project" : "projects"}`
        : `Tried to register ${count} ${count === 1 ? "project" : "projects"}`;
      break;
    }
    case "project-update": {
      const count = countEntities(projectIds);
      label = done
        ? `Updated ${count} ${count === 1 ? "project" : "projects"}`
        : `Tried to update ${count} ${count === 1 ? "project" : "projects"}`;
      break;
    }
    case "project-delete": {
      const count = countEntities(projectIds);
      label = done
        ? `Deleted ${count} ${count === 1 ? "project" : "projects"}`
        : `Tried to delete ${count} ${count === 1 ? "project" : "projects"}`;
      break;
    }
    case "project-clone": {
      const count = countEntities(entityIds("cwd"));
      label = done
        ? `Cloned ${count} ${count === 1 ? "repository" : "repositories"}`
        : `Tried to clone ${count} ${count === 1 ? "repository" : "repositories"}`;
      break;
    }
    case "environment-link": {
      const count = selected.length;
      label = done
        ? `Asked to link ${count} ${count === 1 ? "environment" : "environments"}`
        : `Tried to ask to link ${count} ${count === 1 ? "environment" : "environments"}`;
      break;
    }
    case "environment-unlink": {
      const count = countEntities(entityIds("environmentId"));
      label = done
        ? `Forgot ${count} linked ${count === 1 ? "environment" : "environments"}`
        : `Tried to forget ${count} linked ${count === 1 ? "environment" : "environments"}`;
      break;
    }
    case "attachment-prepare": {
      const count = countEntities(entityIds("attachmentId"));
      label = done
        ? `Prepared ${count} attachment ${count === 1 ? "upload" : "uploads"}`
        : `Tried to prepare ${count} attachment ${count === 1 ? "upload" : "uploads"}`;
      break;
    }
    case "attachment-discard": {
      const count = countEntities(entityIds("attachmentId"));
      label = done
        ? `Discarded ${count} pending ${count === 1 ? "attachment" : "attachments"}`
        : `Tried to discard ${count} pending ${count === 1 ? "attachment" : "attachments"}`;
      break;
    }
    case "watch-pr": {
      // No watch starts on a pull request that already merged or closed.
      const unwatched = selected.filter((call) => call.output?.watching === false).length;
      const watching = selected.length - unwatched;
      label = !done
        ? `Tried to watch ${selected.length} pull ${selected.length === 1 ? "request" : "requests"}`
        : watching === 0
          ? `Did not watch ${unwatched} pull ${unwatched === 1 ? "request" : "requests"}`
          : unwatched === 0
            ? `Watching ${watching} pull ${watching === 1 ? "request" : "requests"}`
            : `Watching ${watching} pull ${watching === 1 ? "request" : "requests"}, ${unwatched} not watched`;
      break;
    }
    case "unwatch-pr": {
      const count = selected.length;
      label = done
        ? `Stopped watching ${count} pull ${count === 1 ? "request" : "requests"}`
        : `Tried to stop watching ${count} pull ${count === 1 ? "request" : "requests"}`;
      break;
    }
    case "read-pr-guide": {
      const count = selected.length;
      label = done
        ? `Read ${count} review ${count === 1 ? "guide" : "guides"}`
        : `Tried to read ${count} review ${count === 1 ? "guide" : "guides"}`;
      break;
    }
    case "list-issues": {
      const count = selected.length;
      label = done
        ? `Listed issues ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list issues ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "read-issue": {
      const count = selected.length;
      label = done
        ? `Read ${count} ${count === 1 ? "issue" : "issues"}`
        : `Tried to read ${count} ${count === 1 ? "issue" : "issues"}`;
      break;
    }
    case "create-issue": {
      const count = selected.length;
      label = done
        ? `Filed ${count} ${count === 1 ? "issue" : "issues"}`
        : `Tried to file ${count} ${count === 1 ? "issue" : "issues"}`;
      break;
    }
    case "comment-issue": {
      const count = selected.length;
      label = done
        ? `Commented on ${count} ${count === 1 ? "issue" : "issues"}`
        : `Tried to comment on ${count} ${count === 1 ? "issue" : "issues"}`;
      break;
    }
    case "set-issue-state": {
      const count = selected.length;
      label = done
        ? `Changed the state of ${count} ${count === 1 ? "issue" : "issues"}`
        : `Tried to change the state of ${count} ${count === 1 ? "issue" : "issues"}`;
      break;
    }
    case "link-issue": {
      const count = selected.length;
      label = done
        ? `Linked ${count} ${count === 1 ? "issue" : "issues"}`
        : `Tried to link ${count} ${count === 1 ? "issue" : "issues"}`;
      break;
    }
    case "unlink-issue": {
      const count = selected.length;
      label = done
        ? `Unlinked ${count} ${count === 1 ? "issue" : "issues"}`
        : `Tried to unlink ${count} ${count === 1 ? "issue" : "issues"}`;
      break;
    }
    case "list-thread-issues": {
      const count = selected.length;
      if (count === 1) {
        label = done ? "Checked linked issues" : "Tried to check linked issues";
      } else {
        label = done
          ? `Checked linked issues ${count} ${count === 1 ? "time" : "times"}`
          : `Tried to check linked issues ${count} ${count === 1 ? "time" : "times"}`;
      }
      break;
    }
    case "html-preview": {
      const count = selected.length;
      label = done
        ? `Previewed ${count} HTML ${count === 1 ? "page" : "pages"}`
        : `Tried to preview ${count} HTML ${count === 1 ? "page" : "pages"}`;
      break;
    }
    case "html-render": {
      const count = selected.length;
      label = done
        ? `Rendered ${count} HTML ${count === 1 ? "page" : "pages"}`
        : `Tried to render ${count} HTML ${count === 1 ? "page" : "pages"}`;
      break;
    }
    case "send-to-user": {
      const count = selected.length;
      label = done
        ? `Sent ${count} ${count === 1 ? "message" : "messages"}`
        : `Tried to send ${count} ${count === 1 ? "message" : "messages"}`;
      break;
    }
    // In on-request mode the user still decides whether to send, so this says "wrote", not "sent".
    case "feedback": {
      const count = selected.length;
      label = done
        ? `Wrote ${count} maevis feedback ${count === 1 ? "report" : "reports"}`
        : `Tried to write ${count} maevis feedback ${count === 1 ? "report" : "reports"}`;
      break;
    }
    case "tool-search": {
      const count = selected.length;
      label = done
        ? `Searched maevis tools ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to search maevis tools ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-list": {
      const count = selected.length;
      label = done
        ? `Listed threads ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list threads ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "task-status": {
      const count = selected.length;
      label = done
        ? `Checked task status ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check task status ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "background-wait": {
      const count = selected.length;
      label = done
        ? `Updated background waits ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to update background waits ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-configuration": {
      const count = selected.length;
      label = done
        ? `Checked thread configuration ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check thread configuration ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-configure": {
      const count = selected.length;
      label = done
        ? `Set thread model ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to set thread model ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-search": {
      const count = selected.length;
      label = done
        ? `Searched threads ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to search threads ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-transfers": {
      const count = selected.length;
      label = done
        ? `Checked thread transfers ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check thread transfers ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-organize": {
      const count = selected.length;
      label = done
        ? `Organized threads ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to organize threads ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "queue-list": {
      const count = selected.length;
      label = done
        ? `Listed queued messages ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list queued messages ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "question-list": {
      const count = selected.length;
      label = done
        ? `Listed pending questions ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list pending questions ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "worktree-list": {
      const count = selected.length;
      label = done
        ? `Listed workspace branches ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list workspace branches ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "worktree-status": {
      const count = selected.length;
      label = done
        ? `Checked worktree status ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check worktree status ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "project-list": {
      const count = selected.length;
      label = done
        ? `Listed projects ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list projects ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "environment-read": {
      const count = selected.length;
      label = done
        ? `Checked environment preferences ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check environment preferences ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "environment-update": {
      const count = selected.length;
      label = done
        ? `Updated environment preferences ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to update environment preferences ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "theme-read": {
      const count = selected.length;
      label = done
        ? `Checked themes ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check themes ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "widget-set": {
      const count = selected.length;
      label = done
        ? `Set ${count === 1 ? `a Home Screen widget ${count} time` : `Home Screen widgets ${count} times`}`
        : `Tried to set ${count === 1 ? `a Home Screen widget ${count} time` : `Home Screen widgets ${count} times`}`;
      break;
    }
    case "widget-list": {
      const count = selected.length;
      label = done
        ? `Listed Home Screen widgets ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list Home Screen widgets ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "widget-delete": {
      const count = selected.length;
      label = done
        ? `Deleted ${count === 1 ? `a Home Screen widget ${count} time` : `Home Screen widgets ${count} times`}`
        : `Tried to delete ${count === 1 ? `a Home Screen widget ${count} time` : `Home Screen widgets ${count} times`}`;
      break;
    }
    case "theme-set": {
      const count = selected.length;
      label = done
        ? `Set the theme ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to set the theme ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "mcp-server-list": {
      const count = selected.length;
      label = done
        ? `Checked MCP servers ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check MCP servers ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "mcp-server-update": {
      const count = countEntities(mcpServerIds);
      label = done
        ? `Set up ${count} MCP ${count === 1 ? "server" : "servers"}`
        : `Tried to set up ${count} MCP ${count === 1 ? "server" : "servers"}`;
      break;
    }
    case "mcp-server-remove": {
      const count = countEntities(mcpServerIds);
      label = done
        ? `Removed ${count} MCP ${count === 1 ? "server" : "servers"}`
        : `Tried to remove ${count} MCP ${count === 1 ? "server" : "servers"}`;
      break;
    }
    case "environment-links": {
      const count = selected.length;
      label = done
        ? `Listed linked environments ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list linked environments ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "browser": {
      const count = selected.length;
      label = done
        ? `Used browser ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to use browser ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "device": {
      const count = selected.length;
      label = done
        ? `Used device controls ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to use device controls ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "capabilities": {
      const count = selected.length;
      label = done
        ? `Checked orchestration capabilities ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to check orchestration capabilities ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "thread-read": {
      if (threadIds.every((value) => value !== undefined)) {
        const count = new Set(threadIds).size;
        label = done
          ? `Read ${count} ${count === 1 ? "thread" : "threads"}`
          : `Tried to read ${count} ${count === 1 ? "thread" : "threads"}`;
      } else {
        const count = selected.length;
        label = done
          ? `Read threads ${count} ${count === 1 ? "time" : "times"}`
          : `Tried to read threads ${count} ${count === 1 ? "time" : "times"}`;
      }
      break;
    }
    case "thread-wait": {
      if (threadIds.every((value) => value !== undefined)) {
        const count = new Set(threadIds).size;
        label = done
          ? `Waited on ${count} ${count === 1 ? "thread" : "threads"}`
          : `Tried to wait on ${count} ${count === 1 ? "thread" : "threads"}`;
      } else {
        const count = selected.length;
        label = done
          ? `Waited on threads ${count} ${count === 1 ? "time" : "times"}`
          : `Tried to wait on threads ${count} ${count === 1 ? "time" : "times"}`;
      }
      break;
    }
    case "thread-send": {
      const messages = countEntities(selected.map((call) => id(call.output?.messageId)));
      const threads = new Set(threadIds).size;
      if (!threadIds.every((value) => value !== undefined)) {
        const count = messages;
        label = done
          ? `Sent ${count} ${count === 1 ? "message" : "messages"}`
          : `Tried to send ${count} ${count === 1 ? "message" : "messages"}`;
      } else if (messages === threads && messages > 1) {
        label = done
          ? `Sent messages to ${threads} ${threads === 1 ? "thread" : "threads"}`
          : `Tried to send messages to ${threads} ${threads === 1 ? "thread" : "threads"}`;
      } else {
        label = done
          ? `Sent ${messages} ${messages === 1 ? "message" : "messages"} to ${threads} ${threads === 1 ? "thread" : "threads"}`
          : `Tried to send ${messages} ${messages === 1 ? "message" : "messages"} to ${threads} ${threads === 1 ? "thread" : "threads"}`;
      }
      break;
    }
    case "thread-create": {
      const createdIds: string[] = [];
      const resultsKnown =
        completed.length > 0 &&
        completed.every((call) => {
          const threads = Array.isArray(call.output?.threads) ? call.output.threads : [call.output];
          return threads.every((thread) => {
            const record = asRecord(thread);
            if (record?.status === "rolled_back") return true;
            const threadId = id(record?.threadId);
            if (!threadId) return false;
            createdIds.push(threadId);
            return true;
          });
        });
      if (resultsKnown) {
        const count = new Set(createdIds).size;
        label = `Created ${count} ${count === 1 ? "thread" : "threads"}`;
      } else {
        const count = selected.length;
        label = `Requested thread creation ${count} ${count === 1 ? "time" : "times"}`;
      }
      break;
    }
    case "attachment-send": {
      const messages = new Map<string, (typeof selected)[number]>();
      selected.forEach((call, index) =>
        messages.set(id(call.output?.messageId) ?? `call-${index}`, call),
      );
      const attachments = [...messages.values()].reduce(
        (count, call) =>
          count + (Array.isArray(call.input?.attachments) ? call.input.attachments.length : 0),
        0,
      );
      const countsKnown = [...messages.values()].every(
        (call) => Array.isArray(call.input?.attachments) && call.input.attachments.length > 0,
      );
      const threads = new Set(threadIds).size;
      const count = selected.length;
      if (threadIds.every((value) => value !== undefined)) {
        label = countsKnown
          ? done
            ? `Sent ${attachments} ${attachments === 1 ? "attachment" : "attachments"} to ${threads} ${threads === 1 ? "thread" : "threads"}`
            : `Tried to send ${attachments} ${attachments === 1 ? "attachment" : "attachments"} to ${threads} ${threads === 1 ? "thread" : "threads"}`
          : done
            ? `Sent attachments to ${threads} ${threads === 1 ? "thread" : "threads"} ${count} ${count === 1 ? "time" : "times"}`
            : `Tried to send attachments to ${threads} ${threads === 1 ? "thread" : "threads"} ${count} ${count === 1 ? "time" : "times"}`;
      } else {
        label = countsKnown
          ? done
            ? `Sent ${attachments} ${attachments === 1 ? "attachment" : "attachments"}`
            : `Tried to send ${attachments} ${attachments === 1 ? "attachment" : "attachments"}`
          : done
            ? `Sent attachments ${count} ${count === 1 ? "time" : "times"}`
            : `Tried to send attachments ${count} ${count === 1 ? "time" : "times"}`;
      }
      break;
    }
    case "link-pr": {
      const count = pullRequestCount(selected, "linkedCount");
      if (count === null) {
        label = done ? "Linked pull requests" : "Tried to link pull requests";
      } else {
        label = done
          ? `Linked ${count} pull ${count === 1 ? "request" : "requests"}`
          : `Tried to link ${count} pull ${count === 1 ? "request" : "requests"}`;
      }
      break;
    }
    case "unlink-pr": {
      const count = pullRequestCount(selected, "unlinkedCount");
      if (count === null) {
        label = done ? "Unlinked pull requests" : "Tried to unlink pull requests";
      } else {
        label = done
          ? `Unlinked ${count} pull ${count === 1 ? "request" : "requests"}`
          : `Tried to unlink ${count} pull ${count === 1 ? "request" : "requests"}`;
      }
      break;
    }
    case "list-prs": {
      const count = selected.length;
      if (count === 1) {
        label = done ? "Checked linked pull requests" : "Tried to check linked pull requests";
      } else {
        label = done
          ? `Checked linked pull requests ${count} ${count === 1 ? "time" : "times"}`
          : `Tried to check linked pull requests ${count} ${count === 1 ? "time" : "times"}`;
      }
      break;
    }
    case "write-pr-guides": {
      // One call writes many guides, and reports a refusal per guide rather than failing.
      const outcomes = selected.flatMap((call) =>
        Array.isArray(call.output?.guides)
          ? call.output.guides.map((guide) => asRecord(guide)?.outcome)
          : [],
      );
      const started = outcomes.filter((outcome) => outcome !== "failed").length;
      const failed = outcomes.length - started;
      failedCount += failed;
      if (outcomes.length === 0) {
        const count = selected.length;
        label =
          count === 1
            ? done
              ? "Started writing review guides"
              : "Tried to start writing review guides"
            : done
              ? `Started writing review guides ${count} ${count === 1 ? "time" : "times"}`
              : `Tried to start writing review guides ${count} ${count === 1 ? "time" : "times"}`;
      } else if (started === 0) {
        label = `Could not start ${failed} review ${failed === 1 ? "guide" : "guides"}`;
      } else if (failed > 0) {
        label = done
          ? `Started ${started} review ${started === 1 ? "guide" : "guides"}, ${failed} failed`
          : `Tried to start ${started} review ${started === 1 ? "guide" : "guides"}, ${failed} failed`;
      } else {
        label = done
          ? `Started ${started} review ${started === 1 ? "guide" : "guides"}`
          : `Tried to start ${started} review ${started === 1 ? "guide" : "guides"}`;
      }
      break;
    }
    case "read-pr": {
      const count = selected.length;
      label = done
        ? `Read ${count} pull ${count === 1 ? "request" : "requests"}`
        : `Tried to read ${count} pull ${count === 1 ? "request" : "requests"}`;
      break;
    }
    case "list-repo-prs": {
      const count = selected.length;
      label = done
        ? `Listed pull requests ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to list pull requests ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "search-repo-prs": {
      const count = selected.length;
      label = done
        ? `Searched pull requests${count === 1 ? "" : ` ${count} times`}`
        : `Tried to search pull requests${count === 1 ? "" : ` ${count} times`}`;
      break;
    }
    case "create-pr": {
      // An open PR for the branch is returned rather than duplicated.
      const existing = selected.filter((call) => call.output?.created === false).length;
      const opened = selected.length - existing;
      label = !done
        ? `Tried to open ${selected.length} pull ${selected.length === 1 ? "request" : "requests"}`
        : opened === 0
          ? `Found ${existing} open pull ${existing === 1 ? "request" : "requests"}`
          : existing === 0
            ? `Opened ${opened} pull ${opened === 1 ? "request" : "requests"}`
            : `Opened ${opened} pull ${opened === 1 ? "request" : "requests"}, found ${existing} open`;
      break;
    }
    case "update-pr": {
      const count = selected.length;
      label = done
        ? `Updated ${count} pull ${count === 1 ? "request" : "requests"}`
        : `Tried to update ${count} pull ${count === 1 ? "request" : "requests"}`;
      break;
    }
    case "respond-pr": {
      const count = selected.length;
      label = done
        ? `Responded on pull requests ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to respond on pull requests ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "merge-pr": {
      // Auto-merge and merge queues leave the PR open until it lands.
      const queued = selected.filter((call) =>
        call.output?.state === undefined
          ? call.input?.auto === true
          : call.output.state !== "merged",
      ).length;
      const merged = selected.length - queued;
      label = !done
        ? `Tried to merge ${selected.length} pull ${selected.length === 1 ? "request" : "requests"}`
        : merged === 0
          ? `Queued ${queued} pull ${queued === 1 ? "request" : "requests"} to merge`
          : queued === 0
            ? `Merged ${merged} pull ${merged === 1 ? "request" : "requests"}`
            : `Merged ${merged} pull ${merged === 1 ? "request" : "requests"}, queued ${queued}`;
      break;
    }
    case "ci-logs": {
      const count = selected.length;
      label = done
        ? `Read CI logs ${count} ${count === 1 ? "time" : "times"}`
        : `Tried to read CI logs ${count} ${count === 1 ? "time" : "times"}`;
      break;
    }
    case "ci-rerun": {
      // A host can refuse a check it cannot re-run, such as one outside its CI.
      const outcomes = selected.flatMap((call) =>
        Array.isArray(call.output?.checks)
          ? call.output.checks.map((check) => asRecord(check)?.rerun === true)
          : [],
      );
      const rerun = outcomes.filter(Boolean).length;
      const refused = outcomes.length - rerun;
      failedCount += refused;
      if (!done) {
        label = `Tried to re-run CI ${selected.length} ${selected.length === 1 ? "time" : "times"}`;
      } else if (outcomes.length === 0) {
        // An empty list means no check had failed, so nothing was asked of the host.
        label = selected.some((call) => Array.isArray(call.output?.checks))
          ? "Found no failed checks to re-run"
          : `Re-ran CI ${selected.length} ${selected.length === 1 ? "time" : "times"}`;
      } else if (rerun === 0) {
        label = `Could not re-run ${refused} ${refused === 1 ? "check" : "checks"}`;
      } else if (refused === 0) {
        label = `Re-ran ${rerun} ${rerun === 1 ? "check" : "checks"}`;
      } else {
        label = `Re-ran ${rerun} ${rerun === 1 ? "check" : "checks"}, ${refused} refused`;
      }
      break;
    }
    case "review-pr": {
      const count = selected.length;
      label = done
        ? `Reviewed ${count} pull ${count === 1 ? "request" : "requests"}`
        : `Tried to review ${count} pull ${count === 1 ? "request" : "requests"}`;
      break;
    }
  }
  return { label, failedCount };
}
