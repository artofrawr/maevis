import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { PeerLinkSummary } from "@maevis/contracts/peerLink";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  buildFleetGraph,
  FLEET_CLIENT_NODE_ID,
  fleetEnvironmentNodeId,
  FLEET_STACK_SHOWN_MAX,
  fleetLinkAction,
  fleetLinkOffer,
  fleetNameMatches,
  fleetSearch,
  fleetStacks,
  isRouteEdge,
  layoutFleetGraph,
  type FleetEnvironmentInput,
  type FleetLayout,
  type FleetRect,
} from "./environmentsMap.ts";

const now = DateTime.makeUnsafe("2026-11-19T12:00:00.000Z");
const id = (value: string) => EnvironmentId.make(value);
const node = (value: string) => fleetEnvironmentNodeId(id(value));

const link = (target: string, overrides: Partial<PeerLinkSummary> = {}): PeerLinkSummary => ({
  environmentId: id(target),
  label: target,
  urls: [`https://${target}.machine.invalid`],
  access: "approval-required",
  linkedAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2027-01-01T00:00:00.000Z"),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
  ...overrides,
});

const environment = (
  name: string,
  links: ReadonlyArray<PeerLinkSummary> | FleetEnvironmentInput["outgoing"]["state"] = [],
  overrides: Partial<FleetEnvironmentInput> = {},
): FleetEnvironmentInput => ({
  environmentId: id(name),
  label: name,
  machine: "server",
  phase: "connected",
  enabled: true,
  routes: [{ id: "relay", kind: "relay" }],
  activeRouteId: "relay",
  offersLinks: true,
  canWriteAccess: true,
  onRelay: true,
  outgoing:
    typeof links !== "string"
      ? { state: "loaded", links }
      : links === "error"
        ? { state: "error", message: "boom" }
        : links === "loaded"
          ? { state: "loaded", links: [] }
          : { state: links },
  ...overrides,
});

const build = (environments: ReadonlyArray<FleetEnvironmentInput>) =>
  buildFleetGraph({ clientLabel: "This browser", environments, now });

const vms = (count: number, prefix = "vm", overrides: Partial<PeerLinkSummary> = {}) =>
  Array.from({ length: count }, (_, index) => link(`${prefix}-${index + 1}`, overrides));

const routeStates = (graph: ReturnType<typeof build>, name: string) =>
  Object.fromEntries(
    graph.edges
      .filter(isRouteEdge)
      .filter((edge) => edge.to === node(name))
      .map((edge) => [edge.routeId, edge.state]),
  );

/** Six environments in every state, 45 link targets, 40 of them under one host. */
const largeSetup = () =>
  build([
    environment(
      "nucbox",
      [...vms(40, "fs", { access: "full-access" }), link("ci"), link("cups", { access: "auto" })],
      {
        routes: [
          { id: "local", kind: "loopback" },
          { id: "relay", kind: "relay" },
        ],
      },
    ),
    environment("cups", [link("nucbox"), link("staging", { access: "read-only" }), link("ci")]),
    environment("mbp", "unknown", { phase: "offline" }),
    environment("win", "unknown", { phase: "error" }),
    environment("vps", [
      link("db-1"),
      link("db-2"),
      link("db-3"),
      link("ci", { access: "read-only" }),
      link("staging", { access: "auto" }),
      link("cups", { access: "full-access" }),
    ]),
    environment("old", "unknown", { enabled: false, phase: "available" }),
  ]);

const overlaps = (a: FleetRect, b: FleetRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Every box the layout draws that must not sit on another. */
const solidRects = (layout: FleetLayout) => [
  ...[...layout.nodes].map(([key, rect]) => ({ key, rect, within: null as string | null })),
  ...[...layout.routes].map(([key, geometry]) => ({ key, rect: geometry.pill, within: null })),
  ...[...layout.stacks].map(([key, geometry]) => ({ key, rect: geometry.rect, within: key })),
];

function expectNoOverlap(layout: FleetLayout, members: ReadonlyMap<string, string>) {
  const rects = solidRects(layout);
  for (const [index, left] of rects.entries()) {
    for (const right of rects.slice(index + 1)) {
      // An open stack's frame holds its own machines.
      if (members.get(left.key) === right.within || members.get(right.key) === left.within) {
        if (left.within !== null || right.within !== null) continue;
      }
      expect(overlaps(left.rect, right.rect), `${left.key} overlaps ${right.key}`).toBe(false);
    }
    expect(left.rect.x).toBeGreaterThanOrEqual(0);
    expect(left.rect.y).toBeGreaterThanOrEqual(0);
    expect(left.rect.x + left.rect.width).toBeLessThanOrEqual(layout.width);
    expect(left.rect.y + left.rect.height).toBeLessThanOrEqual(layout.height);
  }
}

describe("buildFleetGraph", () => {
  it("draws each saved route as its own edge and reads its state from what the client knows", () => {
    const routes = [
      { id: "local", kind: "loopback" as const },
      { id: "relay", kind: "relay" as const },
    ];
    const graph = build([
      environment("up", [], { routes, activeRouteId: "local" }),
      environment("dialling", "unknown", { routes, phase: "connecting", activeRouteId: null }),
      environment("gone", "unknown", { routes, phase: "error", activeRouteId: null }),
      environment("off", "unknown", { routes, enabled: false, phase: "available" }),
      environment("old", "unknown", { routes, phase: "unsupported" }),
    ]);
    expect(routeStates(graph, "up")).toEqual({ local: "in-use", relay: "standby" });
    expect(routeStates(graph, "dialling")).toEqual({ local: "trying", relay: "trying" });
    expect(routeStates(graph, "gone")).toEqual({ local: "down", relay: "down" });
    expect(routeStates(graph, "off")).toEqual({ local: "idle", relay: "idle" });
    expect(routeStates(graph, "old")).toEqual({ local: "idle", relay: "idle" });
  });

  it("keeps unknown, off, loading and failed link lists apart from an empty one", () => {
    const graph = build([
      environment("a", "loaded"),
      environment("b", "loading"),
      environment("c", "error"),
      environment("d", "off", { offersLinks: false }),
      environment("e", "unknown", { phase: "offline" }),
      environment("f", [], { canWriteAccess: false }),
    ]);
    const states = graph.nodes.flatMap((entry) =>
      entry.kind === "environment"
        ? [[entry.label, entry.outgoing, entry.linking, entry.outgoingError]]
        : [],
    );
    expect(states).toEqual([
      ["a", "loaded", "ready", null],
      ["b", "loading", "ready", null],
      ["c", "error", "ready", "boom"],
      ["d", "off", "off", null],
      ["e", "unknown", "disconnected", null],
      ["f", "loaded", "forbidden", null],
    ]);
  });
});

describe("fleetStacks", () => {
  it("collapses many machines under one host and one access level, and nothing smaller", () => {
    const graph = build([
      environment("nucbox", [
        ...vms(40, "fs", { access: "full-access" }),
        ...vms(4, "few"),
        link("fs-41", { access: "full-access", status: "unreachable" }),
      ]),
    ]);
    const stacks = fleetStacks(graph, new Set());
    expect(
      stacks.map((stack) => [
        stack.id,
        stack.memberIds.length,
        stack.reachable,
        stack.firstLabel,
        stack.lastLabel,
        stack.expanded,
      ]),
    ).toEqual([[`stack:${node("nucbox")}:full-access`, 41, 40, "fs-1", "fs-41", false]]);
    const [open] = fleetStacks(graph, new Set([stacks[0]!.id]));
    expect(open!.expanded).toBe(true);
    // An open stack draws its first machines; the rest stay in the details.
    expect(open!.shownIds).toEqual(open!.memberIds.slice(0, FLEET_STACK_SHOWN_MAX));
  });
});

describe("fleetLinkOffer", () => {
  const graph = build([
    environment("cups", [link("vm"), link("old", { status: "expired" }), link("nucbox")]),
    environment("nucbox"),
    environment("guest", [], { canWriteAccess: false }),
    environment("nolabs", "off", { offersLinks: false }),
    environment("local-only", [], { onRelay: false }),
    environment("asleep", "unknown", { phase: "offline" }),
  ]);
  const offer = (source: string, target: string) =>
    fleetLinkOffer(graph, node(source), target === "client" ? FLEET_CLIENT_NODE_ID : node(target));

  it("links without a code only where the client can mint one on the target", () => {
    expect(offer("nucbox", "cups")).toEqual({
      kind: "link",
      sourceEnvironmentId: id("nucbox"),
      path: "code-less",
      renews: false,
      targetEnvironmentId: id("cups"),
    });
    expect(offer("cups", "nucbox")).toMatchObject({ path: "code-less", renews: true });
    for (const target of ["guest", "asleep"]) {
      expect(offer("cups", target), target).toMatchObject({
        path: "pairing-code",
        targetEnvironmentId: id(target),
      });
    }
  });

  it("says what keeps a machine from being linked", () => {
    expect(offer("cups", "local-only")).toEqual({
      kind: "unavailable",
      reason: "target-not-on-relay",
    });
    // Known only from another machine's link, so this client has nothing to link it by.
    expect(offer("nucbox", "vm")).toEqual({ kind: "unavailable", reason: "target-not-in-app" });
    expect(offer("nolabs", "cups")).toEqual({ kind: "unavailable", reason: "source-off" });
  });
});

describe("fleetLinkAction", () => {
  const graph = build([
    environment("nucbox", [...vms(6, "fs")]),
    environment("cups"),
    environment("mbp", "unknown", { phase: "offline" }),
    environment("vps", [], { canWriteAccess: false }),
  ]);
  const stacks = fleetStacks(graph, new Set());
  const batch = (environmentIds: ReadonlyArray<string>) => ({
    kind: "batch",
    sourceEnvironmentId: id("nucbox"),
    environmentIds: environmentIds.map(id),
  });

  it("links to the selection when the drop lands on it, or the handle is pressed with one", () => {
    const selected = new Set([node("cups"), node("mbp"), node("nucbox"), FLEET_CLIENT_NODE_ID]);
    // The source and the client are never among the machines to link.
    expect(fleetLinkAction(graph, stacks, selected, node("nucbox"), node("cups"))).toEqual(
      batch(["cups", "mbp"]),
    );
    expect(fleetLinkAction(graph, stacks, selected, node("nucbox"), null)).toEqual(
      batch(["cups", "mbp"]),
    );
  });
});

describe("selecting and finding machines", () => {
  it("finds machines by name wherever they are drawn, in name order", () => {
    const graph = largeSetup();
    expect(fleetSearch(graph, " FS-1 ").slice(0, 3)).toEqual(["fs-1", "fs-10", "fs-11"].map(node));
    expect(fleetSearch(graph, "")).toEqual([]);
    expect(fleetSearch(graph, "this browser")).toEqual([]);
  });

  it("matches names when the query leaves out accents", () => {
    expect(fleetNameMatches("Büro-Mac", "buro")).toBe(true);
    expect(fleetNameMatches("Büro-Mac", "kitchen")).toBe(false);
  });
});

describe("layoutFleetGraph", () => {
  const membersOf = (stacks: ReturnType<typeof fleetStacks>) =>
    new Map(stacks.flatMap((stack) => stack.memberIds.map((member) => [member, stack.id])));

  it("places one environment, and a large setup, with nothing overlapping or out of bounds", () => {
    const one = build([environment("cups")]);
    expectNoOverlap(layoutFleetGraph(one), new Map());
    const large = largeSetup();
    const closed = fleetStacks(large, new Set());
    const layout = layoutFleetGraph(large, closed);
    expectNoOverlap(layout, membersOf(closed));
    // Forty machines cost one node: 6 environments, the client, 5 targets.
    expect(layout.nodes.size).toBe(12);
    expect(layout.stacks.size).toBe(1);
    expect(layout.routes.size).toBe(7);
    expect(layout.columns.map((column) => column.id)).toEqual([
      "client",
      "environments",
      "targets",
    ]);
  });
});
