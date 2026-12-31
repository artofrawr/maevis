import type { IssueDetail, IssueEvent, ThreadIssueLink } from "@maevis/contracts/issue";

type IssueKeyFields = Pick<IssueDetail, "scope" | "displayKey">;

/** A team key already includes its scope, while an issue number needs its repository. */
export function issueKeyIncludesScope({ scope, displayKey }: IssueKeyFields) {
  return displayKey.startsWith(`${scope}-`);
}

export function issueDisplayKey(issue: IssueKeyFields) {
  return issueKeyIncludesScope(issue) ? issue.displayKey : `${issue.scope} ${issue.displayKey}`;
}

/** iOS fits a choice on one line, so the repository shows only when the issues are from several. */
export function issueChoiceLabels(issues: ReadonlyArray<ThreadIssueLink>) {
  const sameScope = issues.every((issue) => issue.scope === issues[0]?.scope);
  return issues.map(
    (issue) => `${sameScope ? issue.displayKey : issueDisplayKey(issue)} · ${issue.title}`,
  );
}

/** "completed" → "Completed"; a reason the tracker spells with a dash reads as words. */
function issueCloseReasonLabel(reason: string): string {
  const words = reason.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function issueEventSentence(event: IssueEvent): string {
  switch (event.kind) {
    case "closed":
      return event.detail
        ? `closed this as ${issueCloseReasonLabel(event.detail).toLowerCase()}`
        : "closed this";
    case "reopened":
      return "reopened this";
    case "labeled":
      return event.detail ? `added the ${event.detail} label` : "added a label";
    case "unlabeled":
      return event.detail ? `removed the ${event.detail} label` : "removed a label";
    case "assigned":
      return event.detail ? `assigned ${event.detail}` : "assigned someone";
    case "unassigned":
      return event.detail ? `unassigned ${event.detail}` : "unassigned someone";
    case "renamed":
      return event.detail ? `renamed this to “${event.detail}”` : "renamed this";
    case "referenced":
      return event.detail ? `referenced this from ${event.detail}` : "referenced this";
    case "state-changed":
      return event.detail ? `moved this to ${event.detail}` : "changed the state";
  }
}

/**
 * What the viewer may do to an issue here: the client's write scope, the issue being inside a
 * project's scope, what the tracker can do at all, and what it grants this account.
 */
export function issueWriteAccess(detail: IssueDetail, canWrite: boolean) {
  const blocked = !canWrite
    ? "Writing to this tracker needs the source-control write scope."
    : !detail.writable
      ? "This issue is outside every project's own scope, so it is read-only here."
      : null;
  const may = (capability: boolean, permission: boolean) =>
    blocked === null && capability && permission;
  return {
    blocked,
    comment: may(detail.capabilities.comment, detail.viewerPermissions.comment),
    edit: may(detail.capabilities.edit, detail.viewerPermissions.edit),
    labels: may(detail.capabilities.labels, detail.viewerPermissions.labels),
    assignees: may(detail.capabilities.assignees, detail.viewerPermissions.assignees),
    react: blocked === null && detail.capabilities.reactions,
    /** The states the issue can move to; empty when the viewer may not move it. */
    states: may(true, detail.viewerPermissions.setState)
      ? detail.states.filter((state) => state.name !== detail.state.name)
      : [],
  };
}
