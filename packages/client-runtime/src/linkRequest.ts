import { errorDisplayMessage } from "./errors/translatable.ts";
import type { AuthMcpClientAccess } from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@maevis/contracts/environment";
import type { OrchestrationV2TurnItem } from "@maevis/contracts/orchestrationV2";
import type {
  PeerLinkRequestAnswerInput,
  PeerLinkName,
  PeerLinkSummary,
} from "@maevis/contracts/peerLink";
import { resolveEnvironmentMachineKind, type ServerConfig } from "@maevis/contracts/server";

import {
  connectionErrorText,
  type EnvironmentConnectionPresentation,
  type EnvironmentPresentation,
} from "./connection/presentation.ts";
import { addressKind, relayAddress } from "./connection/routes.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export type LinkRequestItem = Extract<OrchestrationV2TurnItem, { readonly type: "link_request" }>;

/** Whether an environment offers links: it supports them and no managed policy turns them off. */
export const offersLinkedEnvironments = (
  config: Pick<ServerConfig, "environment" | "managedPolicy"> | null | undefined,
): boolean =>
  config?.environment.capabilities.peerLinks === true &&
  config.managedPolicy?.limits?.linkedEnvironments !== false;

/**
 * The machines an environment's agents can work on, by name: its unexpired links (the server
 * leaves out expired ones), named as this client names them, else as the link does.
 */
export function linkedEnvironmentNames(input: {
  readonly links: ReadonlyArray<PeerLinkName>;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
}): ReadonlyMap<EnvironmentId, string> {
  const names = new Map(
    input.environments.map((environment) => [environment.environmentId, environment.label]),
  );
  return new Map(
    input.links.map(
      (link) => [link.environmentId, linkName(link, names.get(link.environmentId))] as const,
    ),
  );
}

/** `linkedEnvironmentNames` for one machine, for callers that watch only that machine's local label. */
export function linkedEnvironmentName(input: {
  readonly links: ReadonlyArray<PeerLinkName>;
  readonly environmentId: EnvironmentId;
  readonly localLabel: string | null;
}): string | undefined {
  const link = input.links.findLast((entry) => entry.environmentId === input.environmentId);
  return link === undefined ? undefined : linkName(link, input.localLabel);
}

const linkName = (link: PeerLinkName, localLabel: string | null | undefined): string =>
  localLabel ?? link.label;

/** The access a request opens with: the agent's suggestion, else supervised. */
export const linkRequestDefaultAccess = (
  item: Pick<LinkRequestItem, "requestedAccess">,
): AuthMcpClientAccess => item.requestedAccess ?? "approval-required";

const parsedUrl = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
};

/** The http or https origin of an address: what the server links, and nothing else in it. */
const originOf = (url: string) => {
  const parsed = parsedUrl(url);
  return parsed?.protocol === "http:" || parsed?.protocol === "https:" ? parsed.origin : undefined;
};

/** The address a request named, unless it is one inside the relay, which says nothing to a reader. */
const requestedAddress = (url: string | undefined): string | undefined =>
  url === undefined || addressKind(url) === "relay" ? undefined : (originOf(url) ?? url.trim());

/** What the card calls the other environment until a machine is picked. */
export const linkRequestTargetName = (
  item: Pick<LinkRequestItem, "url">,
  resolve: M = mSource,
): string => requestedAddress(item.url) ?? resolve(msg("a machine"));

/** A machine the user could link a thread's environment to. */
export interface LinkableMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
  readonly connected: boolean;
  /** Whether the thread's environment already has a link to it. */
  readonly linked: boolean;
  /** This client's saved connection to it. */
  readonly saved: {
    readonly enabled: boolean;
    readonly connection: EnvironmentConnectionPresentation;
  };
  /** Its address on the relay, the only one other machines reach; empty when it is on none. */
  readonly urls: ReadonlyArray<string>;
}

/** Why no other machine can be linked to this one, or null when one can. */
export const linkBlockedReason = (
  machine: Pick<LinkableMachine, "label" | "urls">,
  resolve: M = mSource,
): string | null =>
  machine.urls.length > 0
    ? null
    : resolve(
        msg`${{ label: machine.label }} is not on your relay, so no other machine can reach it. Run maevis up there first.`,
      );

/**
 * The catalog's machines other than the thread's own, in catalog order. `links` are the thread
 * environment's; an expired one no longer counts as linked.
 */
export function linkableMachines(input: {
  readonly environments: ReadonlyArray<
    EnvironmentPresentation & { readonly environmentId: EnvironmentId }
  >;
  /** Null lists every machine, for a view that is not about one environment. */
  readonly threadEnvironmentId: EnvironmentId | null;
  readonly links: ReadonlyArray<Pick<PeerLinkSummary, "environmentId" | "status">>;
  /** The app's own computer, which it reaches directly, so the catalog lacks its relay address. */
  readonly own?: { readonly environmentId: EnvironmentId; readonly url: string } | null;
}): ReadonlyArray<LinkableMachine> {
  const linkedIds = new Set(
    input.links.flatMap((link) => (link.status === "expired" ? [] : [link.environmentId])),
  );
  return input.environments
    .filter((environment) => environment.environmentId !== input.threadEnvironmentId)
    .map((environment) => {
      const address =
        input.own?.environmentId === environment.environmentId
          ? input.own.url
          : relayAddress(environment.entry);
      return {
        environmentId: environment.environmentId,
        label: environment.entry.target.label,
        machine: resolveEnvironmentMachineKind(environment.serverConfig),
        connected: environment.connection.phase === "connected",
        linked: linkedIds.has(environment.environmentId),
        saved: { enabled: environment.entry.enabled, connection: environment.connection },
        urls: address === null ? [] : [address],
      };
    });
}

const words = (text: string) =>
  ` ${text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .join(" ")
    .trim()} `;
const NO_MATCH = 4;

/**
 * How well a machine's name matches the agent's hint, which is often the
 * user's own words ("my box"): exact, prefix, substring, then a hint that
 * names it among other words ("the box on hetzner").
 */
const hintRank = (label: string, hint: string) => {
  const name = label.trim().toLowerCase();
  const wanted = hint
    .trim()
    .toLowerCase()
    .replace(/^(?:my|our|the)\s+/, "");
  if (name === wanted) return 0;
  if (name.startsWith(wanted)) return 1;
  if (name.includes(wanted)) return 2;
  if (words(wanted).includes(words(name))) return 3;
  return NO_MATCH;
};

/** The machines best match for the agent's hint first, each rank in catalog order. */
export function rankMachinesByHint<T extends { readonly label: string }>(
  machines: ReadonlyArray<T>,
  hint: string | undefined,
): ReadonlyArray<T> {
  if (hint === undefined || hint.trim().length === 0) return machines;
  return machines
    .map((machine, index) => ({ machine, index, rank: hintRank(machine.label, hint) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ machine }) => machine);
}

/** The machine a card opens on: the one it names, else the hint's best match. */
export function linkRequestInitialMachine(
  item: Pick<LinkRequestItem, "environmentId" | "hint">,
  machines: ReadonlyArray<LinkableMachine>,
): EnvironmentId | null {
  if (item.environmentId !== undefined) return item.environmentId;
  if (item.hint === undefined) return null;
  const [best] = rankMachinesByHint(machines, item.hint);
  return best !== undefined && hintRank(best.label, item.hint) < NO_MATCH
    ? best.environmentId
    : null;
}

/** What a link request links: one of the user's machines, once one is picked. */
export type LinkRequestTarget =
  | { readonly kind: "none" }
  | {
      readonly kind: "machine";
      readonly environmentId: EnvironmentId;
      readonly label: string;
      /** Empty when it is not on the relay; `linkBlockedReason` says so. */
      readonly urls: ReadonlyArray<string>;
      readonly linked: boolean;
    };

/**
 * An address the agent gave picks the machine this client already reaches there. Any other
 * address picks nothing: anything can answer at one, so the user chooses the machine.
 */
export function linkRequestTarget(
  item: Pick<LinkRequestItem, "environmentId" | "url">,
  machines: ReadonlyArray<LinkableMachine>,
  choice: EnvironmentId | null,
  resolve: M = mSource,
): LinkRequestTarget {
  const asked = item.url === undefined ? undefined : originOf(item.url);
  const reached =
    asked === undefined
      ? undefined
      : machines.find((machine) => machine.urls.some((url) => originOf(url) === asked));
  const chosen = reached?.environmentId ?? item.environmentId ?? choice;
  if (chosen === null) return { kind: "none" };
  const machine = machines.find((candidate) => candidate.environmentId === chosen);
  return {
    kind: "machine",
    environmentId: chosen,
    label: machine?.label ?? linkRequestTargetName(item, resolve),
    urls: machine?.urls ?? [],
    linked: machine?.linked ?? false,
  };
}

/** Whether this client's session on a machine may create pairing codes there. */
export type LinkMintAccess = "granted" | "denied" | "pending";

/**
 * How a link gets its pairing code. `mint`: this client creates it. `checking`: connected, still
 * asking the machine what this session may do. `unavailable`: a saved machine this client is not
 * connected to, so it cannot create one yet. `manual`: the user pastes one.
 */
export type LinkPairing =
  | { readonly kind: "mint" }
  | { readonly kind: "checking" }
  | {
      readonly kind: "unavailable";
      readonly reason: "disabled" | "connecting" | "failed" | "offline";
    }
  | { readonly kind: "manual"; readonly denied: boolean };

/** What decides how a link gets its pairing code. */
export interface LinkPairingInput {
  /** The picked machine, or undefined for one not in the list. */
  readonly machine: Pick<LinkableMachine, "saved"> | undefined;
  readonly prepared: boolean;
  readonly access: LinkMintAccess;
  /** Creating a code failed while connected; ignored while the machine is unavailable. */
  readonly mintFailed: boolean;
  /** A code is typed for this target. */
  readonly pasted: boolean;
  /** The user asked to paste a code for this target. */
  readonly pasteChosen: boolean;
}

/**
 * Codes are created on the picked machine with this client's session there. A code typed for the target is always used; asking to paste one counts only until minting can.
 */
export function linkPairing(input: LinkPairingInput): LinkPairing {
  const pairing = automaticPairing(input);
  return pairing.kind !== "manual" &&
    (input.pasted || (input.pasteChosen && pairing.kind !== "mint"))
    ? { kind: "manual", denied: false }
    : pairing;
}

/**
 * The choices a link dialog drops as its saved machine comes and goes: a failed code once the
 * machine is unavailable, so it tries again once back, and a choice to paste once codes can be
 * created again, so a later outage offers Reconnect.
 */
export function staleLinkChoices(input: LinkPairingInput): {
  readonly mintFailed: boolean;
  readonly pasteChosen: boolean;
} {
  const pairing = automaticPairing(input);
  return {
    mintFailed: input.mintFailed && pairing.kind === "unavailable",
    pasteChosen: input.pasteChosen && pairing.kind === "mint",
  };
}

const automaticPairing = (input: LinkPairingInput): LinkPairing => {
  const saved = input.machine?.saved;
  if (saved === undefined) return { kind: "manual", denied: false };
  if (!saved.enabled) return { kind: "unavailable", reason: "disabled" };
  const { connection } = saved;
  if (connection.phase !== "connected") {
    return {
      kind: "unavailable",
      reason:
        connection.phase === "connecting"
          ? "connecting"
          : connection.phase === "error" || connection.phase === "unsupported"
            ? "failed"
            : "offline",
    };
  }
  if (input.mintFailed) return { kind: "manual", denied: false };
  if (!input.prepared || input.access === "pending") return { kind: "checking" };
  return input.access === "granted" ? { kind: "mint" } : { kind: "manual", denied: true };
};

/** What a link dialog says about a saved machine it cannot create a code on yet. */
export function linkPairingNotice(
  pairing: Extract<LinkPairing, { kind: "checking" | "unavailable" }>,
  machine: Pick<LinkableMachine, "label" | "saved">,
  resolve: M = mSource,
): { readonly title: string; readonly detail: string | null; readonly reconnect: boolean } {
  const target = machine.label;
  const error = connectionErrorText(machine.saved.connection, resolve);
  if (pairing.kind === "checking") {
    return {
      title: resolve(msg`Checking access on ${{ target }}…`),
      detail: null,
      reconnect: false,
    };
  }
  switch (pairing.reason) {
    case "disabled":
      return {
        title: resolve(msg`${{ target }} is turned off in this app.`),
        detail: resolve(msg("Turn it on to link without a pairing code.")),
        reconnect: true,
      };
    case "connecting":
      return { title: resolve(msg`Connecting to ${{ target }}…`), detail: null, reconnect: false };
    case "failed":
      return {
        title: resolve(msg`Could not connect to ${{ target }}.`),
        detail: error,
        reconnect: true,
      };
    case "offline":
      return {
        title: resolve(msg`${{ target }} is not online in maevis.`),
        detail: resolve(msg("Start maevis there, then reconnect to link without a pairing code.")),
        reconnect: true,
      };
  }
}

/** What a link request card shows: the actions while pending, otherwise a one-line outcome. */
export type LinkRequestDisplay =
  | { readonly kind: "pending" }
  | { readonly kind: "pending-elsewhere"; readonly label: string }
  | {
      readonly kind: "answered";
      readonly outcome: "linked" | "declined" | "ended" | "failed";
      readonly label: string;
    };

/**
 * `visibility` is the projected row's: a request inherited from another
 * thread (a fork) can only be answered where it was asked. `accessLabel`
 * names an access level the way the client's access picker does.
 */
export function linkRequestDisplay(
  item: Pick<LinkRequestItem, "linkStatus" | "url" | "linkedLabel" | "linkedAccess" | "failure">,
  visibility: "local" | "inherited" | "synthetic",
  accessLabel: (access: AuthMcpClientAccess) => string,
  resolve: M = mSource,
): LinkRequestDisplay {
  switch (item.linkStatus) {
    case "pending":
      return visibility === "local"
        ? { kind: "pending" }
        : {
            kind: "pending-elsewhere",
            label: resolve(msg("Waiting for an answer in the original thread")),
          };
    case "linked": {
      const target = item.linkedLabel ?? requestedAddress(item.url);
      const access = item.linkedAccess === undefined ? undefined : accessLabel(item.linkedAccess);
      return {
        kind: "answered",
        outcome: "linked",
        label:
          access === undefined
            ? target === undefined
              ? resolve(msg("Linked a machine"))
              : resolve(msg`Linked ${{ target }}`)
            : target === undefined
              ? resolve(msg`Linked a machine · ${{ access }}`)
              : resolve(msg`Linked ${{ target }} · ${{ access }}`),
      };
    }
    case "declined":
      return { kind: "answered", outcome: "declined", label: resolve(msg("Declined")) };
    case "failed":
      return {
        kind: "answered",
        outcome: "failed",
        label:
          item.failure === undefined
            ? resolve(msg("Could not link: the other environment refused"))
            : resolve(msg`Could not link: ${{ failure: item.failure }}`),
      };
    case "cancelled":
      return { kind: "answered", outcome: "ended", label: resolve(msg("Request ended")) };
  }
}

/**
 * Builds the RPC payload for an answer. A link with a blank code returns null,
 * since the server rejects it, and so does one to a machine that is not on
 * the relay; callers keep Link disabled instead.
 */
export function linkRequestAnswerInput(
  item: Pick<LinkRequestItem, "id" | "threadId">,
  answer:
    | {
        readonly type: "link";
        readonly target: Pick<LinkableMachine, "environmentId" | "label" | "urls">;
        readonly access: AuthMcpClientAccess;
        readonly pairingCode: string;
      }
    | { readonly type: "use-existing"; readonly environmentId: EnvironmentId }
    | { readonly type: "decline" },
): PeerLinkRequestAnswerInput | null {
  const base = { threadId: item.threadId, turnItemId: item.id };
  if (answer.type !== "link") return { ...base, answer };
  const pairingCode = answer.pairingCode.trim();
  if (pairingCode.length === 0) return null;
  const { target } = answer;
  const [url] = target.urls;
  if (url === undefined) return null;
  return {
    ...base,
    answer: {
      type: "link",
      environmentId: target.environmentId,
      label: target.label,
      urls: [url],
      access: answer.access,
      pairingCode,
    },
  };
}

/** Failures whose message is written for the user and never echoes the request payload. */
const USER_FACING_FAILURE_TAGS = new Set([
  "PeerLinkRequestError",
  "EnvironmentAuthorizationError",
  "PeerPairingCodeError",
]);

/**
 * Inline error copy for a failed answer. Only known errors pass their message
 * through: anything else (transport or encoding failures) gets the generic
 * copy, so the pairing code can never surface in the UI.
 */
export function linkRequestFailureMessage(failure: unknown, resolve: M = mSource): string {
  if (
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    typeof failure._tag === "string" &&
    USER_FACING_FAILURE_TAGS.has(failure._tag) &&
    "message" in failure &&
    typeof failure.message === "string" &&
    failure.message.trim().length > 0
  ) {
    return errorDisplayMessage(failure, resolve) ?? failure.message;
  }
  return resolve(msg("Could not answer the request. Try again."));
}
