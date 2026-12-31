import { formatConjunctionList } from "./listFormat.ts";
import type {
  PullRequestDetail,
  PullRequestReaction,
  PullRequestReactionContent,
} from "@maevis/contracts/pullRequest";

export function canReactOnPullRequest(detail: Pick<PullRequestDetail, "capabilities">): boolean {
  return detail.capabilities.reactions === true;
}

export const PULL_REQUEST_REACTION_ORDER: ReadonlyArray<PullRequestReactionContent> = [
  "thumbs-up",
  "thumbs-down",
  "laugh",
  "hooray",
  "confused",
  "heart",
  "rocket",
  "eyes",
];

const REACTION_EMOJI: Record<PullRequestReactionContent, string> = {
  "thumbs-up": "👍",
  "thumbs-down": "👎",
  laugh: "😄",
  hooray: "🎉",
  confused: "😕",
  heart: "❤️",
  rocket: "🚀",
  eyes: "👀",
};

const REACTION_NAME: Record<PullRequestReactionContent, string> = {
  "thumbs-up": "thumbs up",
  "thumbs-down": "thumbs down",
  laugh: "laugh",
  hooray: "hooray",
  confused: "confused",
  heart: "heart",
  rocket: "rocket",
  eyes: "eyes",
};

export function pullRequestReactionEmoji(content: PullRequestReactionContent): string {
  return REACTION_EMOJI[content];
}

export function pullRequestReactionName(content: PullRequestReactionContent): string {
  return REACTION_NAME[content];
}

const NAMED_ACTOR_LIMIT = 3;

function countRemainder(count: number, named: boolean): string {
  return named
    ? `${count} ${count === 1 ? "other" : "others"}`
    : `${count} ${count === 1 ? "person" : "people"}`;
}

function reactedWith(content: PullRequestReactionContent, names: string): string {
  switch (content) {
    case "thumbs-up":
      return `${names} reacted with thumbs up emoji`;
    case "thumbs-down":
      return `${names} reacted with thumbs down emoji`;
    case "laugh":
      return `${names} reacted with laugh emoji`;
    case "hooray":
      return `${names} reacted with hooray emoji`;
    case "confused":
      return `${names} reacted with confused emoji`;
    case "heart":
      return `${names} reacted with heart emoji`;
    case "rocket":
      return `${names} reacted with rocket emoji`;
    case "eyes":
      return `${names} reacted with eyes emoji`;
  }
}

/** Hosts omit the viewer from actors; add You only if count has room, since viewer login is unavailable. */
export function pullRequestReactionTooltip(reaction: PullRequestReaction): string {
  const viewerHasRoom = reaction.actors.length < reaction.count;
  const names =
    reaction.viewerHasReacted && viewerHasRoom ? ["You", ...reaction.actors] : [...reaction.actors];
  const shown = names.slice(0, Math.min(NAMED_ACTOR_LIMIT, reaction.count));
  const others = Math.max(0, reaction.count - shown.length);
  const parts = [...shown, ...(others > 0 ? [countRemainder(others, shown.length > 0)] : [])];
  return reactedWith(reaction.content, formatConjunctionList(parts));
}

/** Its identity tells a request apart from a later toggle of the same reaction. */
interface PendingPullRequestReaction {
  readonly reacted: boolean;
  readonly saved?: boolean;
}

type PendingReactions = ReadonlyMap<PullRequestReactionContent, PendingPullRequestReaction>;

export const EMPTY_PENDING_REACTIONS: PendingReactions = new Map();

export async function togglePullRequestReaction(
  content: PullRequestReactionContent,
  reacted: boolean,
  onReact: (content: PullRequestReactionContent, reacted: boolean) => Promise<boolean>,
  setPending: (update: (current: PendingReactions) => PendingReactions) => void,
) {
  const entry = { reacted };
  setPending((current) => new Map(current).set(content, entry));
  const saved = await onReact(content, reacted);
  setPending((current) => {
    if (current.get(content) !== entry) return current;
    const next = new Map(current);
    if (saved) next.set(content, { ...entry, saved });
    else next.delete(content);
    return next;
  });
  return saved;
}

/** The matching host report and the save can arrive in either order. */
export function retainPendingPullRequestReactions(
  reactions: ReadonlyArray<PullRequestReaction>,
  pending: PendingReactions,
): PendingReactions {
  if (pending.size === 0) return pending;
  const reacted = new Set(
    reactions.filter((reaction) => reaction.viewerHasReacted).map((reaction) => reaction.content),
  );
  return new Map(
    [...pending].filter(
      ([content, entry]) => !entry.saved || reacted.has(content) !== entry.reacted,
    ),
  );
}

export function applyPendingPullRequestReactions(
  reactions: ReadonlyArray<PullRequestReaction>,
  pending: PendingReactions,
): ReadonlyArray<PullRequestReaction> {
  if (pending.size === 0) return reactions;
  const byContent = new Map(reactions.map((reaction) => [reaction.content, reaction] as const));
  for (const [content, { reacted }] of pending) {
    const current = byContent.get(content);
    if (current === undefined) {
      if (reacted) {
        byContent.set(content, { content, count: 1, actors: [], viewerHasReacted: true });
      }
      continue;
    }
    if (current.viewerHasReacted === reacted) continue;
    const count = current.count + (reacted ? 1 : -1);
    if (count <= 0) byContent.delete(content);
    else byContent.set(content, { ...current, count, viewerHasReacted: reacted });
  }
  return PULL_REQUEST_REACTION_ORDER.flatMap((content) => byContent.get(content) ?? []);
}
