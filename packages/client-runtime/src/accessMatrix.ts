import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthAccessStreamEvent,
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  type AuthClientMetadata,
  type AuthSessionState,
  AuthTerminalOperateScope,
  sessionGrantsScope,
} from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";
import { AUTH_SCOPE_OPTIONS } from "@maevis/shared/authScopeOptions";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { toServerClock } from "./clock.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { managedCapabilityDenial } from "@maevis/contracts/managedPolicy";
import {
  type AccessClientSession,
  type AccessPairingLink,
  canRevokeOtherClients,
  clientSessionName,
  type EnvironmentAccessLists,
  environmentAccessLists,
  isClientSessionLive,
  matchingPairingScopePreset,
  revokeClientConsequence,
} from "./environmentAccess.ts";
import {
  type EnvironmentWriteOutcome,
  type MatrixEnvironment,
  type MatrixRow,
  type MatrixState,
  matrixStateLabel,
  writeToEnvironments,
} from "./environmentMatrix.ts";
import { errorDisplayMessage } from "./errors/index.ts";
import { formatRelativeTimeLabel } from "./relativeTime.ts";
import { environmentRequestFailure } from "./rpc/http.ts";
import type { AtomCommandResult } from "./state/runtime.ts";

// The server's `MCP_CLIENT_SUBJECT` and `LINK_CLIENT_NAME_PREFIX`.
const MCP_CLIENT_SUBJECT = "mcp-client";
const LINKED_MACHINE_PREFIX = "maevis · ";

export interface AccessEnvironment extends MatrixEnvironment {
  /** "denied": this client may not see who has access. "pending" also while offline. */
  readonly read: "ready" | "pending" | "failed" | "denied";
  readonly failure: { readonly error: unknown } | null;
  readonly retrying: boolean;
  readonly canWrite: boolean;
  readonly canCreateLink: boolean;
  readonly lists: EnvironmentAccessLists | null;
  /** What this client's own session may do there, null until the environment has said. */
  readonly scopes: ReadonlyArray<AuthEnvironmentScope> | null;
}

interface AccessReads {
  readonly sessionStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<AuthSessionState, unknown>>;
  readonly accessChanges: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: null;
  }) => Atom.Atom<AsyncResult.AsyncResult<AuthAccessStreamEvent, unknown>>;
}

/** Repeats the read behind an environment's "failed": this client's session check, or the list. */
export function refreshAccessEnvironment(
  registry: AtomRegistry.AtomRegistry,
  reads: AccessReads,
  environmentId: EnvironmentId,
): void {
  const session = reads.sessionStateAtom(environmentId);
  if (registry.get(session)._tag === "Failure") registry.refresh(session);
  else registry.refresh(reads.accessChanges({ environmentId, input: null }));
}

/** Who can reach each environment that is switched on, whatever the Settings filter shows. */
export function createAccessEnvironmentsAtom(
  input: AccessReads & {
    readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  },
): Atom.Atom<ReadonlyArray<AccessEnvironment>> {
  const listsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      // Lost connections are retried within the stream, so a failure is final and the snapshot it
      // still carries is out of date.
      const changes = get(input.accessChanges({ environmentId, input: null }));
      const event = AsyncResult.isSuccess(changes) ? changes.value : null;
      return event?.type === "snapshot" ? environmentAccessLists(event.payload) : null;
    }).pipe(Atom.withLabel(`access-lists:${environmentId}`)),
  );
  const environmentAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AccessEnvironment | null => {
      const presentation = get(input.presentationsAtom).get(environmentId);
      if (presentation === undefined || !presentation.entry.enabled) return null;
      const online = presentation.connection.phase === "connected";
      const config = presentation.serverConfig;
      const sessionResult = online ? get(input.sessionStateAtom(environmentId)) : null;
      const session =
        sessionResult === null || sessionResult._tag === "Failure"
          ? null
          : AsyncResult.getOrElse(sessionResult, () => null);
      const canRead = session !== null && sessionGrantsScope(session, AuthAccessReadScope);
      const canWrite = session !== null && sessionGrantsScope(session, AuthAccessWriteScope);
      const changes = canRead ? get(input.accessChanges({ environmentId, input: null })) : null;
      const lists = canRead ? get(listsAtom(environmentId)) : null;
      const failed =
        lists !== null
          ? null
          : sessionResult?._tag === "Failure"
            ? sessionResult
            : changes?._tag === "Failure"
              ? changes
              : null;
      return {
        environmentId,
        label: presentation.entry.target.label,
        machine: resolveEnvironmentMachineKind(config),
        online,
        read:
          lists !== null
            ? "ready"
            : failed !== null
              ? "failed"
              : session !== null && !canRead
                ? "denied"
                : "pending",
        failure: failed === null ? null : { error: Cause.squash(failed.cause) },
        retrying: failed?.waiting ?? false,
        canWrite,
        canCreateLink:
          canWrite && managedCapabilityDenial(config?.managedPolicy, "remoteClients") === undefined,
        lists,
        scopes:
          session === null
            ? null
            : AUTH_SCOPE_OPTIONS.flatMap(({ scope }) =>
                sessionGrantsScope(session, scope) ? [scope] : [],
              ),
      };
    }).pipe(Atom.withLabel(`access-environment:${environmentId}`)),
  );
  return Atom.make((get) =>
    [...get(input.presentationsAtom).keys()].flatMap((id) => get(environmentAtom(id)) ?? []),
  ).pipe(Atom.withLabel("access-environments"));
}

/** What one environment reports about a client. */
export interface AccessPlace {
  readonly environment: AccessEnvironment;
  /** The one connected last comes first. */
  readonly sessions: ReadonlyArray<AccessClientSession>;
}

interface Client {
  /** Null for a session the environment names no key for. */
  readonly proofKey: string | null;
  readonly self: boolean;
  readonly place: AccessPlace;
}

const lastConnectedMs = (session: AccessClientSession) =>
  isClientSessionLive(session)
    ? Number.POSITIVE_INFINITY
    : session.lastConnectedAt === null
      ? Number.NEGATIVE_INFINITY
      : Date.parse(session.lastConnectedAt);

/**
 * An environment's clients. Sessions are one client only when they share a device key. `deviceKey`
 * is this device's own; an environment's word for which key this device has is never taken.
 */
function environmentClients(environment: AccessEnvironment, deviceKey: string | null): Client[] {
  const { lists } = environment;
  if (lists === null) return [];
  const own: AccessClientSession[] = [];
  const byKey = new Map<string, AccessClientSession[]>();
  const clients: Client[] = [];
  for (const session of lists.clientSessions) {
    const key = session.proofKeyThumbprint;
    if (session.current || (key !== undefined && key === deviceKey)) own.push(session);
    else if (key === undefined) {
      clients.push({
        proofKey: null,
        self: false,
        place: { environment, sessions: [session] },
      });
    } else byKey.set(key, [...(byKey.get(key) ?? []), session]);
  }
  const recent = (sessions: ReadonlyArray<AccessClientSession>) =>
    [...sessions].sort((left, right) => lastConnectedMs(right) - lastConnectedMs(left) || 0);
  if (own.length > 0) {
    clients.push({
      proofKey: deviceKey,
      self: true,
      place: { environment, sessions: recent(own) },
    });
  }
  for (const [key, sessions] of byKey) {
    if (key === deviceKey) continue;
    clients.push({
      proofKey: key,
      self: false,
      place: { environment, sessions: recent(sessions) },
    });
  }
  return clients;
}

/** When a client last connected to a place, on this device's clock so that places compare. */
const placeConnectedMs = ({ environment, sessions: [session] }: AccessPlace) =>
  session === undefined
    ? Number.NEGATIVE_INFINITY
    : lastConnectedMs(session) - toServerClock(environment.environmentId, 0);

const latestPlace = (places: ReadonlyArray<AccessPlace>) =>
  places.reduce((left, right) => (placeConnectedMs(right) > placeConnectedMs(left) ? right : left));

/** The name an environment has for a client. */
function accessPlaceName({ sessions }: Pick<AccessPlace, "sessions">): string {
  const session = sessions[0];
  return session === undefined ? "Unknown device" : clientSessionName(session);
}

const isLive = ({ sessions }: AccessPlace) => sessions.some(isClientSessionLive);

const serverNow = (environment: MatrixEnvironment, nowMs: number) =>
  toServerClock(environment.environmentId, nowMs);

/** Whether a place is only remembered, because its environment stopped answering. */
const isUnanswered = ({ environment }: AccessPlace) => environment.read !== "ready";

/** What a client's page says about its access to an environment. */
export const accessPlaceLabel = (place: AccessPlace, nowMs: number): string =>
  isUnanswered(place) ? "Unknown" : accessPlaceState(place, nowMs).text;

/** When a client last connected to an environment, or that it can without ever having. */
function accessPlaceState(
  place: AccessPlace,
  nowMs: number,
): { readonly kind: "on"; readonly text: string } | Extract<MatrixState, { kind: "time" }> {
  if (isLive(place)) {
    return { kind: "time", now: true, text: "Now" };
  }
  const last = place.sessions[0]?.lastConnectedAt;
  return last == null
    ? { kind: "on", text: "Can connect" }
    : {
        kind: "time",
        now: false,
        text: formatRelativeTimeLabel(last, serverNow(place.environment, nowMs)),
      };
}

/** What one environment says about a client on its page: name, address, and when it paired. */
export function accessPlaceDetails(
  place: AccessPlace,
  kind: AccessClientRow["kind"],
  formatDate: (iso: string) => string,
): string {
  const [session] = place.sessions;
  const address = session?.client.ipAddress;
  return [
    // The sessions on a look-alikes page share their name, which is its title.
    kind === "sessions" ? null : accessPlaceName(place),
    address,
    kind === "sessions" && session !== undefined ? `Paired ${formatDate(session.issuedAt)}` : null,
    place.sessions.length > 1 ? sessionCount(place.sessions.length) : null,
  ]
    .filter((part) => typeof part === "string")
    .join(" · ");
}

/** `accessPlaceDetails` cut to what fits one line on a phone. */
export function accessPlaceSummary(
  { sessions }: AccessPlace,
  kind: AccessClientRow["kind"],
  formatDate: (iso: string) => string,
): string | null {
  const [session] = sessions;
  if (session === undefined) return null;
  return kind === "sessions"
    ? `Paired ${formatDate(session.issuedAt)}`
    : sessions.length > 1
      ? sessionCount(sessions.length)
      : (session.client.ipAddress ?? null);
}

/** What a client's page explains about it, or null when its rows say enough. */
export function clientPageNote(
  row: AccessClientRow,
  revocation: DeviceRevocation | null,
): string | null {
  const lines: Array<string> = [];
  const unanswered = row.places.filter(isUnanswered).map(({ environment }) => environment);
  if (unanswered.length > 0) {
    lines.push(`May still have access to ${labels([...new Set(unanswered)])}.`);
  }
  const locked =
    revocation?.locked ??
    (row.kind === "sessions"
      ? row.places
          .filter((place) => !isUnanswered(place) && !place.environment.canWrite)
          .map(({ environment }) => environment)
      : []);
  if (row.kind === "device" && revocation === null) {
    // A browser without secure storage or a secure address has no key to compare with.
    lines.push("This may be the device you're using.");
  } else if (row.kind === "self") {
    lines.push("You can't revoke the device you're using.");
  } else if (row.kind === "sessions" && row.machine === null && row.places.length > 1) {
    lines.push("They look the same, but may be different devices.");
  } else if (locked.length > 0) {
    lines.push(`You can't revoke clients on ${labels(locked)}.`);
  }
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * A client's row for its open page. `seen` is what the page showed before: an environment that has
 * stopped answering since keeps its place there, because the client may still have access to it.
 */
export function withUnansweredPlaces(
  row: AccessClientRow | undefined,
  seen: AccessClientRow | undefined,
  environments: ReadonlyArray<AccessEnvironment>,
): AccessClientRow | undefined {
  const unanswered = (seen?.places ?? []).flatMap((place): AccessPlace[] => {
    const environment = environments.find(
      ({ environmentId }) => environmentId === place.environment.environmentId,
    );
    return environment?.read === "pending" || environment?.read === "failed"
      ? [{ ...place, environment }]
      : [];
  });
  const base = row ?? seen;
  return base === undefined || (row === undefined && unanswered.length === 0)
    ? undefined
    : { ...base, places: [...(row?.places ?? []), ...unanswered] };
}

/** Changes when a client's page has other places to remember. */
export const accessPlacesKey = (row: AccessClientRow | undefined): string =>
  JSON.stringify(
    row?.places.map(({ environment, sessions }) => [
      environment.environmentId,
      ...sessions.map(({ sessionId }) => sessionId),
    ]) ?? null,
  );

export interface AccessClientRow extends MatrixRow {
  /**
   * "self": this device. "device": one device key. "sessions": sessions without a key that look
   * alike, one per place, and which may be different devices.
   * "link": a pairing link nobody has used yet.
   */
  readonly kind: "self" | "device" | "sessions" | "link";
  readonly deviceType: AuthClientMetadata["deviceType"];
  /** The icon of a row that is another machine linked to these, see `linkedMachineName`. */
  readonly machine: AccessEnvironment["machine"] | null;
  readonly proofKey: string | null;
  readonly places: ReadonlyArray<AccessPlace>;
  /** The second line where the row has no columns. */
  readonly note: { readonly tone: "warning" | "muted"; readonly text: string } | null;
  /** What a "link" row stands for. */
  readonly link: AccessPairingLink | null;
}

/** The environments that get a column: reachable, and willing to say who has access. */
export const accessColumns = (environments: ReadonlyArray<AccessEnvironment>) =>
  environments.filter(({ online, read }) => online && read !== "denied");

const canOperate = (session: AccessClientSession) =>
  session.scopes.includes(AuthTerminalOperateScope) ||
  session.scopes.includes(AuthOrchestrationOperateScope);

/** The key of a device's row, for opening its page. */
const deviceRowKey = (proofKeyThumbprint: string) => `device:${proofKeyThumbprint}`;

/**
 * Every client once: this device, the others by name, then the pairing
 * links still open.
 */
export function buildAccessClientRows(
  environments: ReadonlyArray<AccessEnvironment>,
  deviceKey: string | null,
  nowMs: number,
): AccessClientRow[] {
  const columns = accessColumns(environments);
  const single = columns.length === 1;
  const groups = new Map<
    string,
    Pick<AccessClientRow, "key" | "kind" | "proofKey"> & { readonly places: AccessPlace[] }
  >();
  const links: AccessClientRow[] = [];
  const statesOf = (
    has: (environment: AccessEnvironment) => MatrixState | undefined,
  ): ReadonlyMap<EnvironmentId, MatrixState> =>
    new Map(
      columns.map((environment) => [
        environment.environmentId,
        environment.read === "ready"
          ? (has(environment) ?? { kind: "none", text: "No access" })
          : { kind: "unknown", failed: environment.read === "failed" },
      ]),
    );

  for (const environment of columns) {
    for (const { proofKey, self, place } of environmentClients(environment, deviceKey)) {
      const kind = self ? "self" : proofKey === null ? "sessions" : "device";
      const key = self
        ? "self"
        : proofKey === null
          ? `sessions:${lookAlikeKey(place.sessions[0]!)}`
          : deviceRowKey(proofKey);
      const group = groups.get(key) ?? { key, kind, proofKey, places: [] };
      group.places.push(place);
      groups.set(key, group);
    }
    for (const link of openLinks(environment, nowMs)) {
      const left = openLinkLeft(Date.parse(link.expiresAt) - serverNow(environment, nowMs));
      const open = "Pairing link open";
      links.push({
        key: linkRowKey(environment.environmentId, link.id),
        kind: "link",
        name: link.label ?? "Pairing link",
        detail: open,
        note: { tone: "muted", text: single ? open : `${open} · ${left}` },
        count: single ? left : environment.label,
        link,
        deviceType: "unknown",
        machine: null,
        proofKey: null,
        places: [{ environment, sessions: [] }],
        states: statesOf((column) =>
          column === environment ? { kind: "time", now: false, text: left } : undefined,
        ),
        added: new Set([environment.environmentId]),
      });
    }
  }

  const rows = [...groups.values()].map(({ key, kind, proofKey, places }): AccessClientRow => {
    const best = latestPlace(places);
    const linked = linkedMachine(kind, places);
    const limited =
      places.some(({ sessions }) => sessions.length > 0) &&
      places.every(({ sessions }) => !sessions.some(canOperate));
    const marks = [
      ...(linked !== null
        ? ["Linked machine"]
        : kind === "sessions" && places.length > 1
          ? [sessionCount(places.length)]
          : []),
      ...(limited ? ["Limited"] : []),
    ];
    const has = new Set(places.map(({ environment }) => environment.environmentId));
    const thisDevice = "This device";
    return {
      key,
      kind,
      name: linked ?? reportedName(places),
      ...(kind === "self"
        ? { detail: thisDevice }
        : marks.length > 0
          ? { detail: marks.join(" · ") }
          : {}),
      note:
        kind === "self"
          ? { tone: "muted", text: thisDevice }
          : single
            ? marks.length === 0
              ? null
              : { tone: "muted", text: marks.join(" · ") }
            : {
                tone: "muted",
                text: [
                  ...(linked === null ? [] : [marks[0]!]),
                  activityLabel(best, nowMs),
                  ...(limited ? [marks.at(-1)!] : []),
                ].join(" · "),
              },
      link: null,
      count: single
        ? accessPlaceState(best, nowMs).text
        : kind === "sessions" && places.length > 1 && linked === null
          ? sessionCount(places.length)
          : has.size === 1
            ? places[0]!.environment.label
            : `${has.size} of ${columns.length}`,
      deviceType: best.sessions[0]?.client.deviceType ?? "unknown",
      machine:
        linked === null
          ? null
          : (environments.find(({ label }) => label === linked)?.machine ?? "server"),
      proofKey,
      places,
      states: statesOf((environment) => {
        const here = places.filter((place) => place.environment === environment);
        if (here.length === 0) return undefined;
        return accessPlaceState(latestPlace(here), nowMs);
      }),
      added: has,
    };
  });
  const rank = { self: 0, device: 1, sessions: 2, link: 3 } as const;
  return [...rows, ...links].sort(
    (left, right) =>
      rank[left.kind] - rank[right.kind] ||
      left.name.localeCompare(right.name) ||
      left.key.localeCompare(right.key),
  );
}

/**
 * The machine a session says it is, for one signed in with the machine-to-machine flow. Only for
 * display: outside agents use the same flow, and any of them can take such a name.
 */
function linkedMachineName(
  session: Pick<AccessClientSession, "subject" | "client">,
): string | null {
  const label = session.client.label;
  return session.subject === MCP_CLIENT_SUBJECT && label?.startsWith(LINKED_MACHINE_PREFIX)
    ? label.slice(LINKED_MACHINE_PREFIX.length).trim() || null
    : null;
}

const linkedMachine = (kind: AccessClientRow["kind"], places: ReadonlyArray<AccessPlace>) =>
  kind === "sessions" ? linkedMachineName(places[0]!.sessions[0]!) : null;

const lookAlikeKey = (session: AccessClientSession) =>
  JSON.stringify([
    linkedMachineName(session) !== null,
    clientSessionName(session),
    session.client.deviceType,
    session.client.os ?? null,
    session.client.browser ?? null,
  ]);

const sessionCount = (count: number) => `${count} ${count === 1 ? "session" : "sessions"}`;

/** The name most environments report, and among equals the one from the latest connection. */
function reportedName(places: ReadonlyArray<AccessPlace>): string {
  const names = new Map<string, { count: number; last: number }>();
  for (const place of places) {
    const name = accessPlaceName(place);
    const last = placeConnectedMs(place);
    const seen = names.get(name);
    names.set(name, {
      count: (seen?.count ?? 0) + 1,
      last: Math.max(seen?.last ?? Number.NEGATIVE_INFINITY, last),
    });
  }
  return [...names].reduce((left, right) =>
    right[1].count > left[1].count ||
    (right[1].count === left[1].count && right[1].last > left[1].last)
      ? right
      : left,
  )[0];
}

function activityLabel(place: AccessPlace, nowMs: number): string {
  const state = accessPlaceState(place, nowMs);
  if (state.kind === "on") return state.text;
  return state.now ? "Connected now" : `Last connected ${state.text}`;
}

const openLinks = (environment: AccessEnvironment, nowMs: number) =>
  (environment.lists?.pairingLinks ?? []).filter(
    (link) => Date.parse(link.expiresAt) > serverNow(environment, nowMs),
  );

const linkRowKey = (environmentId: EnvironmentId, linkId: string) =>
  `link:${environmentId}:${linkId}`;

/** Whether time runs down on the list, which then needs a clock that is right to the second. */
export const hasOpenAccessLinks = (environments: ReadonlyArray<AccessEnvironment>) =>
  environments.some(({ lists }) => lists !== null && lists.pairingLinks.length > 0);

/** How long a link still works, in whole minutes, hours or days. */
export function openLinkLeft(leftMs: number): string {
  const minutes = Math.floor(leftMs / 60_000);
  if (minutes < 1) return "<1m left";
  if (minutes < 60) {
    return `${minutes}m left`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h left` : `${Math.floor(hours / 24)}d left`;
}

/** Why some environments are missing from the clients list, or null when none are. */
export function hiddenAccessNote(environments: ReadonlyArray<AccessEnvironment>): string | null {
  const hidden = environments.filter(({ online, read }) => online && read === "denied");
  return hidden.length === 0 ? null : `Can't see clients on ${labels(hidden)}.`;
}

/** Where an organization's policy forbids new pairing links, or null when nowhere does. */
export function pairingLinksDeniedNote(
  environments: ReadonlyArray<AccessEnvironment>,
): string | null {
  const denied = environments.filter(
    ({ online, canWrite, canCreateLink }) => online && canWrite && !canCreateLink,
  );
  return denied.length === 0 ? null : `Pairing links are off by policy on ${labels(denied)}.`;
}

/**
 * What an empty clients list says. A failed or denied read doesn't mean that nobody has access: a
 * failed one has its own row and no text here, and denied ones are named.
 */
export function emptyAccessNote(environments: ReadonlyArray<AccessEnvironment>): string | null {
  const columns = accessColumns(environments);
  if (columns.some(({ read }) => read === "pending")) return "Checking…";
  if (!environments.some(({ online }) => online)) return "No connected environments.";
  const hidden = hiddenAccessNote(environments);
  if (hidden !== null) return hidden;
  return columns.every(({ read }) => read === "ready") ? "No authorized clients." : null;
}

/** Which environments the clients list leaves out while they're offline, or null for none. */
export function offlineAccessNote(environments: ReadonlyArray<AccessEnvironment>): string | null {
  const offline = environments.filter(({ online }) => !online);
  return offline.length === 0 ? null : `Not shown while offline: ${labels(offline)}`;
}

const labels = (environments: ReadonlyArray<MatrixEnvironment>) =>
  environments.map(({ label }) => label).join(", ");

/** Where a device can be revoked from here. Empty when nothing can be. */
export interface DeviceRevocation {
  readonly proofKey: string;
  readonly name: string;
  /** The only environments a confirmed revoke writes to. */
  readonly targets: ReadonlyArray<AccessEnvironment>;
  /** It has access there, and this client may not take it away. */
  readonly locked: ReadonlyArray<AccessEnvironment>;
  /** Whether it has access there can't be known now. */
  readonly unknown: ReadonlyArray<AccessEnvironment>;
}

/**
 * What revoking a device would do, or null for anything but another device's row. The key only
 * groups sessions, because an environment can claim any key: `targets` never holds more than the
 * environments that list it themselves. While this device's own key is unknown, the row could be
 * this device, and a revoke would lock its user out.
 */
export function deviceRevocation(
  row: AccessClientRow,
  environments: ReadonlyArray<AccessEnvironment>,
  deviceKey: string | null,
): DeviceRevocation | null {
  if (
    row.kind !== "device" ||
    row.proofKey === null ||
    deviceKey === null ||
    row.proofKey === deviceKey
  ) {
    return null;
  }
  const holders = row.places
    .filter((place) => !isUnanswered(place))
    .map(({ environment }) => environment);
  return {
    proofKey: row.proofKey,
    name: row.name,
    targets: holders.filter(({ canWrite }) => canWrite),
    locked: holders.filter(({ canWrite }) => !canWrite),
    unknown: environments.filter(({ read }) => read !== "ready"),
  };
}

/**
 * Revokes the device on `environments`, one write each. An environment the confirmation didn't name
 * is left alone.
 */
export const revokeDevice = (
  { proofKey, targets }: DeviceRevocation,
  environments: ReadonlyArray<AccessEnvironment>,
  commands: {
    readonly isConnected: (environmentId: EnvironmentId) => boolean;
    readonly canWrite: (environmentId: EnvironmentId) => boolean;
    readonly revoke: (
      environmentId: EnvironmentId,
      proofKeyThumbprint: string,
    ) => Promise<AtomCommandResult<unknown, unknown>>;
  },
): Promise<EnvironmentWriteOutcome<AccessEnvironment>> =>
  revokeOnEnvironments(
    environments.filter(({ environmentId }) =>
      targets.some((target) => target.environmentId === environmentId),
    ),
    { ...commands, revoke: (environmentId) => commands.revoke(environmentId, proofKey) },
  );

const notConnected = (environment: string) => `${environment} isn't connected.`;

/** One revoke per environment, refused where this client has lost the connection or permission. */
export const revokeOnEnvironments = (
  environments: ReadonlyArray<AccessEnvironment>,
  commands: {
    readonly isConnected: (environmentId: EnvironmentId) => boolean;
    readonly canWrite: (environmentId: EnvironmentId) => boolean;
    readonly revoke: (environmentId: EnvironmentId) => Promise<AtomCommandResult<unknown, unknown>>;
  },
): Promise<EnvironmentWriteOutcome<AccessEnvironment>> =>
  writeToEnvironments(environments, async ({ environmentId, label }) => {
    if (!commands.isConnected(environmentId)) {
      return { refused: notConnected(label) };
    }
    return commands.canWrite(environmentId)
      ? commands.revoke(environmentId)
      : { refused: `You can't manage access to ${label}.` };
  });

export function deviceRevocationCopy({ name, targets, locked, unknown }: DeviceRevocation): {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
} {
  const kept = [...unknown, ...locked];
  const lookAlike = targets.some(({ lists }) =>
    lists?.clientSessions.some(
      (session) =>
        !session.current &&
        session.proofKeyThumbprint === undefined &&
        clientSessionName(session) === name,
    ),
  );
  const single = targets.length === 1;
  return {
    title: single
      ? `Revoke ${name} on ${targets[0]!.label}?`
      : `Revoke ${name} on ${targets.length} environments?`,
    message: [
      `This signs this client out of ${labels(targets)}.`,
      ...(lookAlike ? [`If the other ${name} is the same device, revoke that one too.`] : []),
      ...(kept.length === 0 ? [] : [`It may keep its access to ${labels(kept)}.`]),
    ].join("\n\n"),
    confirm: single ? "Revoke" : `Revoke on ${targets.length}`,
  };
}

/** Where a device still has access after a revoke that partly failed, or null when it all worked. */
export function deviceRevocationFailure(
  { saved, failed }: EnvironmentWriteOutcome<MatrixEnvironment>,
  name: string,
): { readonly title: string; readonly message: string } | null {
  return writeFailure({ saved, failed }, `${name} may still have access`);
}

function writeFailure(
  { saved, failed }: EnvironmentWriteOutcome<MatrixEnvironment>,
  title: string,
): { readonly title: string; readonly message: string } | null {
  if (failed.length === 0) return null;
  return {
    title,
    message: [
      ...failed.map(({ environment: { label }, error, reason, refused }) => {
        if (refused === true) return reason();
        // Nothing is known of an interrupted write but that its connection went away.
        if (error === undefined) return notConnected(label);
        const failure = environmentRequestFailure(error, label);
        return failure === null ? `${label}: ${reason()}` : failure;
      }),
      ...(saved.length === 0 ? [] : [`Revoked on: ${labels(saved)}`]),
    ].join("\n"),
  };
}

/** Shown before one session is revoked. */
export function sessionRevocationCopy(
  { environment, sessions }: AccessPlace,
  deviceKey: string | null,
  formatDate: (iso: string) => string,
): { readonly title: string; readonly message: string } {
  const session = sessions[0]!;
  const name = clientSessionName(session);
  const address = session.client.ipAddress;
  const paired = formatDate(session.issuedAt);
  return {
    title: `Revoke this session on ${environment.label}?`,
    message: [
      address === undefined
        ? `${name}, paired ${paired}.`
        : `${name} at ${address}, paired ${paired}.`,
      revokeClientConsequence(session, deviceKey),
    ].join("\n\n"),
  };
}

/** Why a change to one environment's access failed, or null when nothing is known. */
export const accessFailureMessage = (error: unknown, environment: string): string | null => {
  const failure = environmentRequestFailure(error, environment);
  return failure === null ? errorDisplayMessage(error) : failure;
};

/** What this client may do on the environments in view, or null until one has said. */
export function permissionsSummary(
  environments: ReadonlyArray<Pick<AccessEnvironment, "scopes">>,
): string | null {
  const [first, ...others] = environments.flatMap(({ scopes }) =>
    scopes === null ? [] : [scopes],
  );
  if (first === undefined) return null;
  const key = (scopes: ReadonlyArray<string>) => scopes.join();
  return others.some((scopes) => key(scopes) !== key(first))
    ? "Mixed"
    : grantedPermissionsLabel(first);
}

/** Every permission once, with the environments that grant it to this client. */
export const permissionRows = (
  environments: ReadonlyArray<AccessEnvironment>,
): ReadonlyArray<MatrixRow> =>
  AUTH_SCOPE_OPTIONS.map(({ scope, title }): MatrixRow => {
    const states = environments.map(
      ({ environmentId, scopes, read }): [EnvironmentId, MatrixState] => [
        environmentId,
        scopes === null
          ? { kind: "unknown", failed: read === "failed" }
          : scopes.includes(scope)
            ? { kind: "on", text: "Allowed" }
            : { kind: "none", text: "Not granted" },
      ],
    );
    const added = new Set(states.flatMap(([id, { kind }]) => (kind === "on" ? [id] : [])));
    return {
      key: scope,
      name: title,
      states: new Map(states),
      added,
    };
  });

/** One permission on every environment, for a row whose columns don't fit. */
export const permissionDetails = (
  row: MatrixRow,
  environments: ReadonlyArray<AccessEnvironment>,
): string =>
  environments
    .map(
      (environment) =>
        `${environment.label}: ${matrixStateLabel(row.states.get(environment.environmentId) ?? { kind: "none" })}`,
    )
    .join("\n");

/** What a set of scopes amounts to, in a word. */
export function grantedPermissionsLabel(scopes: ReadonlyArray<AuthEnvironmentScope>): string {
  const known = AUTH_SCOPE_OPTIONS.map(({ scope }) => scope);
  if (known.every((scope) => scopes.includes(scope))) {
    return "Full";
  }
  const granted = known.filter((scope) => scopes.includes(scope));
  switch (matchingPairingScopePreset(granted, known)) {
    case "standard":
      return "Standard";
    case "read-only":
      return "Read only";
    case null:
      return "Custom";
  }
}

/**
 * A client as the columns of a permission table: its environments with what it was granted there, or
 * the first one alone when all of them agree.
 */
export function clientPermissions(
  row: Pick<AccessClientRow, "places" | "link">,
): ReadonlyArray<AccessEnvironment> {
  const granted = new Map<EnvironmentId, AccessEnvironment>();
  for (const { environment, sessions } of row.places) {
    const scopes =
      row.link === null ? sessions.flatMap((session) => session.scopes) : row.link.scopes;
    if (scopes.length === 0) continue;
    const known = granted.get(environment.environmentId)?.scopes ?? [];
    const all = new Set([...known, ...scopes]);
    granted.set(environment.environmentId, {
      ...environment,
      scopes: AUTH_SCOPE_OPTIONS.flatMap(({ scope }) => (all.has(scope) ? [scope] : [])),
    });
  }
  const columns = [...granted.values()];
  const key = ({ scopes }: AccessEnvironment) => scopes?.join();
  return columns.every((column) => key(column) === key(columns[0]!))
    ? columns.slice(0, 1)
    : columns;
}

/** The environments where "revoke others" has something to revoke and this client may do it. */
export const otherClientsTargets = (environments: ReadonlyArray<AccessEnvironment>) =>
  environments.filter(
    ({ online, canWrite, read, lists }) =>
      online &&
      canWrite &&
      read !== "pending" &&
      (canRevokeOtherClients(lists) || (lists?.pairingLinks.length ?? 0) > 0),
  );

/** Where "sign out all other clients" applies, for the line under it. */
export const otherClientsScope = (environments: ReadonlyArray<AccessEnvironment>): string =>
  environments.length === 1
    ? `On ${environments[0]!.label}`
    : `On ${environments.length} environments`;

/** Shown before every other client is revoked, which also cancels unused pairing links. */
export function otherClientsRevocationCopy(environments: ReadonlyArray<AccessEnvironment>): {
  readonly title: string;
  readonly message: string;
} {
  const [first] = environments;
  const machines = new Set(
    environments.flatMap(({ lists }) =>
      (lists?.clientSessions ?? []).flatMap((session) => linkedMachineName(session) ?? []),
    ),
  );
  return {
    title:
      environments.length === 1 && first !== undefined
        ? `Sign out all other clients on ${first.label}?`
        : `Sign out all other clients on ${environments.length} environments?`,
    message: [
      `This signs every other client out of ${labels(environments)} and ends unused pairing links.`,
      ...(machines.size === 0
        ? []
        : [`Links from other machines stop working: ${[...machines].join(", ")}.`]),
    ].join("\n\n"),
  };
}

/** Where other clients may still be signed in after a revoke, or null when it worked everywhere. */
export const otherClientsRevocationFailure = (
  outcome: EnvironmentWriteOutcome<MatrixEnvironment>,
) => writeFailure(outcome, "Could not revoke other clients");
