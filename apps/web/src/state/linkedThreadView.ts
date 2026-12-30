import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@maevis/client-runtime/environment";
import type { SideThreadOpenIntent } from "@maevis/client-runtime/side-thread";
import {
  type LinkedThreadOpen,
  resolveLinkedThreadOpen,
} from "@maevis/client-runtime/linked-thread";
import type { EnvironmentId, ThreadId } from "@maevis/contracts/baseSchemas";
import type { ScopedThreadRef } from "@maevis/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { TurnItemSource } from "../components/chat/timelineRowContext";
import { useRightPanelStore } from "../rightPanelStore";
import { openLinkedThreadRead } from "../lib/sideChatPane";
import type { LinkedThreadSurface } from "../linkedThreadSurface";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { executeAtomQuery } from "@maevis/client-runtime/state/runtime";
import { buildThreadRouteParams } from "../threadRoutes";
import { readEnvironment, useEnvironmentConnected, useEnvironmentLabel } from "./environments";
import { peerLinkEnvironment, useLinkedEnvironments } from "./peerLinks";
import { useEnvironmentQuery } from "./query";

/**
 * Whether this client opens a thread on `environmentId` directly, or read-only through
 * `viaEnvironmentId`, which links there. A saved environment whose link is gone opens directly.
 */
function useLinkedThreadOpen(
  viaEnvironmentId: EnvironmentId,
  environmentId: EnvironmentId | null,
): Exclude<LinkedThreadOpen, "unavailable"> {
  const saved = useEnvironmentLabel(environmentId) !== null;
  const connected = useEnvironmentConnected(environmentId);
  const asks = environmentId !== null && environmentId !== viaEnvironmentId && !connected;
  const links = useLinkedEnvironments(asks ? viaEnvironmentId : null, environmentId ?? undefined);
  if (environmentId === null) return "direct";
  const resolved = resolveLinkedThreadOpen({
    environmentId,
    viaEnvironmentId,
    own: saved ? { connected } : undefined,
    linked: links.has(environmentId),
  });
  return resolved === "direct" ? "direct" : "linked";
}

/**
 * How a click opens a thread `panelRef` says is on a linked environment: in place when this client
 * is connected there, else read-only through `panelRef`'s environment, in its right panel or on
 * the main screen as the click asks.
 */
export function useLinkedThreadOpener(
  panelRef: ScopedThreadRef,
  thread:
    | {
        readonly environmentId: EnvironmentId;
        readonly threadId: ThreadId;
        readonly label: string;
      }
    | undefined,
  title: string | null,
): {
  readonly mode: Exclude<LinkedThreadOpen, "unavailable">;
  readonly open: (intent: SideThreadOpenIntent) => void;
} | null {
  const navigate = useNavigate();
  const viaEnvironmentId = panelRef.environmentId;
  const ownLabel = useEnvironmentLabel(thread?.environmentId ?? null);
  const mode = useLinkedThreadOpen(viaEnvironmentId, thread?.environmentId ?? null);
  if (thread === undefined) return null;
  return {
    mode,
    open: (intent) => {
      if (mode === "linked") {
        openLinkedThreadRead({
          panelRef,
          target: {
            viaEnvironmentId,
            environmentId: thread.environmentId,
            threadId: thread.threadId,
            label: ownLabel ?? thread.label,
            title,
          },
          intent,
          navigate,
        });
        return;
      }
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.threadId)),
      });
    },
  };
}

/**
 * `useLinkedThreadOpen` for a link that never asked whether `viaEnvironmentId` links to the thread's
 * environment, such as the name of a message's sender: it asks when the link is clicked.
 * "unavailable" does not say a link was removed: a thread that came from there needed none back.
 */
export async function readLinkedThreadOpen(
  viaEnvironmentId: EnvironmentId,
  environmentId: EnvironmentId,
): Promise<LinkedThreadOpen> {
  if (environmentId === viaEnvironmentId) return "direct";
  const own = readEnvironment(environmentId);
  if (own?.connection.phase === "connected") return "direct";
  // Unanswered, the read-only view says why.
  if (own === null && readEnvironment(viaEnvironmentId)?.connection.phase !== "connected") {
    return "linked";
  }
  peerLinkEnvironment.refreshNamesLacking(appAtomRegistry, viaEnvironmentId, [environmentId]);
  const names = await executeAtomQuery(
    appAtomRegistry,
    peerLinkEnvironment.names({ environmentId: viaEnvironmentId, input: {} }),
    { label: "linked thread open", reportFailure: false },
  );
  if (names._tag !== "Success") return own === null ? "linked" : "direct";
  return resolveLinkedThreadOpen({
    environmentId,
    viaEnvironmentId,
    own: own === null ? undefined : { connected: false },
    linked: names.value.links.some((link) => link.environmentId === environmentId),
  });
}

type TabKey = readonly [
  /** Null on the main screen, where no tab shows the title. */
  panelEnvironmentId: EnvironmentId | null,
  panelThreadId: ThreadId | null,
  surfaceId: string,
  viaEnvironmentId: EnvironmentId,
  environmentId: EnvironmentId,
  threadId: ThreadId,
];

const targetOf = (
  surface: Pick<LinkedThreadSurface, "viaEnvironmentId" | "environmentId" | "threadId">,
) => ({
  environmentId: surface.viaEnvironmentId,
  input: { environmentId: surface.environmentId, threadId: surface.threadId },
});

/** One tab's subscription, which also keeps the tab's title to the thread's own. */
const tabViewAtom = Atom.family((key: string) => {
  const [panelEnvironmentId, panelThreadId, surfaceId, viaEnvironmentId, environmentId, threadId] =
    JSON.parse(key) as TabKey;
  const panelRef =
    panelEnvironmentId === null || panelThreadId === null
      ? null
      : scopeThreadRef(panelEnvironmentId, panelThreadId);
  const view = peerLinkEnvironment.threadView(
    targetOf({ viaEnvironmentId, environmentId, threadId }),
  );
  return Atom.readable(
    (get) => {
      const live = get(view);
      const title = AsyncResult.getOrElse(live, () => null)?.thread.projection?.thread.title;
      if (title && panelRef !== null) {
        useRightPanelStore.getState().setLinkedThreadTitle(panelRef, surfaceId, title);
      }
      return live;
    },
    (refresh) => refresh(view),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`linked-thread-tab-view:${key}`));
});

/**
 * The thread of `surface`, streamed through the environment that links to it, for the tab in
 * `panelRef`'s panel or, with null, the main screen. The stream runs only while `visible`; what
 * it last showed stays.
 */
export function useLinkedThreadView(
  panelRef: ScopedThreadRef | null,
  surface: Pick<LinkedThreadSurface, "id" | "viaEnvironmentId" | "environmentId" | "threadId">,
  visible: boolean,
) {
  const key: TabKey = [
    panelRef?.environmentId ?? null,
    panelRef?.threadId ?? null,
    surface.id,
    surface.viaEnvironmentId,
    surface.environmentId,
    surface.threadId,
  ];
  const live = useEnvironmentQuery(visible ? tabViewAtom(JSON.stringify(key)) : null);
  const view = useAtomValue(peerLinkEnvironment.lastThreadView(targetOf(surface)));
  return {
    view,
    /** Why the stream is not running: it ended, or it waits to ask again. */
    error: live.failure ?? view?.error ?? null,
    /** Asks again now. */
    retry: live.refresh,
  };
}

/** Where a linked thread's expanded rows read an item in full: through the linking environment. */
export const linkedThreadItemSource = (
  target: Pick<LinkedThreadSurface, "viaEnvironmentId" | "environmentId">,
): TurnItemSource => ({
  detail: (input) =>
    peerLinkEnvironment.threadItem({
      environmentId: target.viaEnvironmentId,
      input: { environmentId: target.environmentId, ...input },
    }),
});
