import { scopeThreadRef } from "@maevis/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@maevis/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { type ClosedViewEntry, useClosedViewStore } from "./closedViewStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const diff = (threadRef: typeof refA) =>
  ({ kind: "panel-tab", threadRef, surface: { kind: "diff", id: "diff" } }) as const;

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
});

describe("closedViewStore", () => {
  it("drops browser tabs and malformed entries from history saved by earlier versions", async () => {
    const store = useClosedViewStore.getState();
    const sideChatId = store.remember({
      kind: "panel-tab",
      threadRef: refA,
      // Saved before a side chat's tab became a `thread` surface.
      surface: { id: "side-chat:side", kind: "side-chat", threadId: "side" } as never,
    });
    const publicId = store.remember(diff(refA));
    const { storage, name } = useClosedViewStore.persist.getOptions();
    await storage!.setItem(name!, {
      state: {
        entries: [
          null,
          {},
          {
            id: "browser",
            kind: "browser",
            threadRef: refA,
            snapshot: {
              threadId: refA.threadId,
              tabId: "tab-1",
              navStatus: { _tag: "Success", url: "https://private.example", title: "Private page" },
              canGoBack: false,
              canGoForward: false,
              updatedAt: "2026-10-06T17:00:00.000Z",
            },
          },
          {
            id: "browser-new",
            kind: "panel-tab",
            threadRef: refA,
            surface: { id: "browser:new", kind: "preview", resourceId: null },
          },
          ...useClosedViewStore.getState().entries,
        ] as unknown as ClosedViewEntry[],
      },
      version: 3,
    });
    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.persist.hasHydrated()).toBe(true);
    expect(useClosedViewStore.getState().entries.map((entry) => entry.id)).toEqual([
      publicId,
      sideChatId,
    ]);
    expect(useClosedViewStore.getState().entries.at(-1)).toMatchObject({
      surface: { id: "thread:side", kind: "thread", threadId: "side" },
    });
    const saved = JSON.stringify(await storage!.getItem(name!));
    expect(saved).not.toContain("private.example");
    expect(saved).not.toContain("Private page");
  });
});
