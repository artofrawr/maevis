// oxlint-disable effecttsgo/global-date -- relative labels default to the wall clock.

/** `label` is the whole phrase ("5m ago"); `value` and `suffix` split it for styled layouts. */
export type RelativeTimeParts = { value: string; suffix: string | null; label: string };

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function relativeTimeUnitMs(elapsedMs: number): number {
  if (elapsedMs < HOUR_MS) return MINUTE_MS;
  if (elapsedMs < DAY_MS) return HOUR_MS;
  return DAY_MS;
}

/** Elapsed time floored to label precision; equal labels yield equal values. */
export function relativeTimeElapsedMs(
  date: string | number,
  nowMs: number = Date.now(),
): number | null {
  const timestamp = typeof date === "number" ? date : Date.parse(date);
  if (Number.isNaN(timestamp)) return null;
  const elapsedMs = Math.max(0, nowMs - timestamp);
  const unitMs = relativeTimeUnitMs(elapsedMs);
  return Math.floor(elapsedMs / unitMs) * unitMs;
}

/** Milliseconds until the relative-time label next changes. */
export function msUntilRelativeTimeChange(
  isoDate: string,
  nowMs: number = Date.now(),
): number | null {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return null;
  const elapsedMs = Math.max(0, nowMs - timestamp);
  const unitMs = relativeTimeUnitMs(elapsedMs);
  const nextChangeMs = timestamp + (Math.floor(elapsedMs / unitMs) + 1) * unitMs;
  // Delays above 2^31-1 fire immediately; cap safely and let callers reschedule.
  return Math.min(nextChangeMs - nowMs, DAY_MS);
}

export type ElapsedUnit = {
  readonly unit: "now" | "minutes" | "hours" | "days";
  readonly count: number;
};

function elapsedUnit(elapsedMs: number): ElapsedUnit {
  const minutes = Math.floor(elapsedMs / MINUTE_MS);
  if (minutes < 1) return { unit: "now", count: 0 };
  if (minutes < 60) return { unit: "minutes", count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: "hours", count: hours };
  return { unit: "days", count: Math.floor(hours / 24) };
}

function compactValue({ unit, count }: ElapsedUnit): string {
  switch (unit) {
    case "now":
      return "now";
    case "minutes":
      return `${count}m`;
    case "hours":
      return `${count}h`;
    case "days":
      return `${count}d`;
  }
}

function phraseLabel({ unit, count }: ElapsedUnit): string {
  switch (unit) {
    case "now":
      return "just now";
    case "minutes":
      return `${count}m ago`;
    case "hours":
      return `${count}h ago`;
    case "days":
      return `${count}d ago`;
  }
}

export function formatRelativeElapsed(elapsedMs: number): RelativeTimeParts {
  const elapsed = elapsedUnit(elapsedMs);
  const label = phraseLabel(elapsed);
  if (elapsed.unit === "now") return { value: label, suffix: null, label };
  return {
    value: compactValue(elapsed),
    suffix: "ago",
    label,
  };
}

/** A standalone phrase: "just now", "5m ago", "3h ago", "2d ago"; "" for an unparseable date. */
export function formatRelativeTimeLabel(isoDate: string, nowMs: number = Date.now()): string {
  const elapsedMs = relativeTimeElapsedMs(isoDate, nowMs);
  return elapsedMs === null ? "" : phraseLabel(elapsedUnit(elapsedMs));
}

/** A row's compact label: "now", "5m", "3h", "2d". */
export function formatCompactRelativeElapsed(elapsedMs: number): string {
  return compactValue(elapsedUnit(elapsedMs));
}

/** A row's compact label: "now", "5m", "3h", "2d"; "" for an unparseable date. */
export function formatCompactRelativeTime(isoDate: string, nowMs: number = Date.now()): string {
  const elapsedMs = relativeTimeElapsedMs(isoDate, nowMs);
  return elapsedMs === null ? "" : formatCompactRelativeElapsed(elapsedMs);
}

/** A sentence around an elapsed time, one message so translators see it whole. */
export type RelativeTimeSentence = (elapsed: ElapsedUnit) => string;

/** "" for an unparseable date, so callers can hide the whole sentence. */
export function formatRelativeTimeSentence(
  isoDate: string,
  sentence: RelativeTimeSentence,
  nowMs: number = Date.now(),
): string {
  const elapsedMs = relativeTimeElapsedMs(isoDate, nowMs);
  return elapsedMs === null ? "" : sentence(elapsedUnit(elapsedMs));
}

export const openedAgo = ({ unit, count }: ElapsedUnit): string =>
  `Opened ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const closedAgo = ({ unit, count }: ElapsedUnit): string =>
  `Closed ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const updatedAgo = ({ unit, count }: ElapsedUnit): string =>
  `Updated ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const askedAgo = ({ unit, count }: ElapsedUnit): string =>
  `asked ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const answeredAgo = ({ unit, count }: ElapsedUnit): string =>
  `answered ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const answeredByYouAgo = ({ unit, count }: ElapsedUnit): string =>
  `by you, ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const answeredByAgo =
  (who: string): RelativeTimeSentence =>
  ({ unit, count }) =>
    `by ${who}, ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

export const workflowStartedAgo =
  (workflow: string): RelativeTimeSentence =>
  ({ unit, count }) =>
    `${workflow} · started ${unit === "now" ? "just now" : unit === "minutes" ? `${count}m ago` : unit === "hours" ? `${count}h ago` : `${count}d ago`}`;

const secondsLabel = (count: number) => `${count}s`;
const minutesLabel = (count: number) => `${count}m`;
const hoursLabel = (count: number) => `${count}h`;
const daysLabel = (count: number) => `${count}d`;

/** Pass nowMs to match a parent-driven render tick. */
export function formatExpiresInLabel(isoDate: string, nowMs: number = Date.now()): string {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return "";
  const diffMs = timestamp - nowMs;
  if (diffMs <= 0) return "Expired";

  const totalSeconds = Math.floor(diffMs / 1000);
  if (totalSeconds < 5) return "Expires in a moment";
  const expiresIn = (parts: string[]) => `Expires in ${parts.join(" ")}`;
  if (totalSeconds < 60) return expiresIn([secondsLabel(totalSeconds)]);

  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds === 0
      ? expiresIn([minutesLabel(minutes)])
      : expiresIn([minutesLabel(minutes), secondsLabel(seconds)]);
  }

  if (totalSeconds < 86_400) {
    const hours = Math.floor(totalSeconds / 3600);
    const rem = totalSeconds % 3600;
    const minutes = Math.floor(rem / 60);
    const seconds = rem % 60;
    const parts = [hoursLabel(hours)];
    if (minutes > 0) parts.push(minutesLabel(minutes));
    if (seconds > 0) parts.push(secondsLabel(seconds));
    return expiresIn(parts);
  }

  const days = Math.floor(totalSeconds / 86_400);
  const remAfterDays = totalSeconds % 86_400;
  if (remAfterDays === 0) return expiresIn([daysLabel(days)]);
  const hours = Math.floor(remAfterDays / 3600);
  const rem = remAfterDays % 3600;
  const minutes = Math.floor(rem / 60);
  const seconds = rem % 60;
  const parts = [daysLabel(days)];
  if (hours > 0) parts.push(hoursLabel(hours));
  if (minutes > 0) parts.push(minutesLabel(minutes));
  if (seconds > 0) parts.push(secondsLabel(seconds));
  return expiresIn(parts);
}
