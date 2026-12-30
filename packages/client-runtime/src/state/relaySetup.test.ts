import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import {
  buildPairingLink,
  LinkError,
  machineOrigin,
  type RelayClient,
  RelayRequestError,
  type RelayView,
} from "@maevis/relay-link";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { BearerConnectionProfile, type ConnectionCatalogEntry } from "../connection/catalog.ts";
import { BearerConnectionTarget } from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { RelayTunnel } from "../relayMachines.ts";
import * as RpcHttp from "../rpc/http.ts";
import {
  awaitComputer,
  createComputerJoin,
  matchRelayComputers,
  readRelaySetupInput,
  relaySetupState,
} from "./relaySetup.ts";

const RELAY = "https://relay.example.com";
const JOIN_LINK = `${RELAY}/join#i=x`;

const view = (overrides: Partial<RelayView> = {}): RelayView => ({
  url: RELAY,
  machines: [],
  devices: [],
  approved: true,
  problem: null,
  ...overrides,
});
const machine = (id: string) => ({ id, online: true }) as RelayView["machines"][number];

const entry = (environmentId: EnvironmentId, machineId: string): ConnectionCatalogEntry => {
  const shared = { environmentId, label: "Desk", connectionId: machineId };
  const httpBaseUrl = `${machineOrigin(machineId)}/`;
  return {
    target: new BearerConnectionTarget(shared),
    profile: Option.some(
      new BearerConnectionProfile({ ...shared, httpBaseUrl, wsBaseUrl: httpBaseUrl }),
    ),
    enabled: true,
  };
};

const withRelay = Effect.fn("withRelay")(function* (relay: {
  readonly overview: () => Promise<ReadonlyArray<RelayView>>;
  readonly createJoinLink?: () => Promise<string>;
}) {
  const entries = yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
    new Map(),
  );
  const layer = Layer.mergeAll(
    Layer.succeed(RelayTunnel, {
      createJoinLink: async () => JOIN_LINK,
      unadded: async () => [],
      ...relay,
    } as unknown as RelayClient),
    Layer.succeed(EnvironmentRegistry, {
      entries,
    } as unknown as EnvironmentRegistry["Service"]),
    RpcHttp.layerRemoteHttpClient(async () => Promise.reject(new TypeError("unused"))),
  );
  return { entries, layer };
});

describe("relaySetupState", () => {
  it("counts the relay that works best", () => {
    const waiting = view({
      url: "https://b.example.com",
      approved: false,
      devices: [{ current: true, code: "12-34" }] as unknown as RelayView["devices"],
    });
    const broken = view({ problem: "It does not answer." });
    expect(relaySetupState(null)).toBeNull();
    expect(relaySetupState([])).toEqual({ kind: "none" });
    expect(relaySetupState([broken])).toEqual({
      kind: "problem",
      relayUrl: RELAY,
      problem: "It does not answer.",
    });
    expect(relaySetupState([broken, waiting])).toEqual({
      kind: "waiting",
      relayUrl: "https://b.example.com",
      code: "12-34",
    });
    expect(relaySetupState([waiting, view()])).toEqual({ kind: "ready", relayUrl: RELAY });
  });
});

describe("readRelaySetupInput", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const link = `${RELAY}/join#i=invite&s=secret&l=2.${key}.${key}`;

  it("knows a join link, with or without the command around it", () => {
    const join = { kind: "join-link", link, relayUrl: RELAY };
    expect(readRelaySetupInput(` ${link}\n`)).toEqual(join);
    expect(readRelaySetupInput(`maevis up '${link}'`)).toEqual(join);
    expect(readRelaySetupInput(link.split("&l=")[0]!)).toMatchObject({ kind: "invalid" });
  });

  it("takes a relay address as people type it", () => {
    expect(readRelaySetupInput("  ")).toEqual({ kind: "empty" });
    for (const typed of ["relay.example.com", RELAY, `${RELAY}/`]) {
      expect(readRelaySetupInput(typed), typed).toEqual({ kind: "address", relayUrl: RELAY });
    }
    expect(readRelaySetupInput("not a relay")).toMatchObject({ kind: "invalid" });
  });

  it("points a link made for a phone to the right one", () => {
    const pairing = buildPairingLink({
      relayUrl: RELAY,
      machineId: "0".repeat(32),
      machineKey: key,
      machineName: "Desk",
      invite: "invite",
      secret: "secret",
    });
    const result = readRelaySetupInput(pairing);
    expect(result.kind === "invalid" && result.message).toContain("Add a computer");
  });
});

it("tells saved computers from those only a relay lists", () => {
  const desk = EnvironmentId.make("desk");
  const [saved, removedHere] = ["0".repeat(32), "1".repeat(32)];
  const relay = view({ machines: [machine(saved), machine(removedHere)] });
  const { listed, missing } = matchRelayComputers(new Map([[desk, entry(desk, saved)]]), [relay]);
  expect([...listed]).toEqual([[desk, { relay, id: saved }]]);
  expect(missing.map(({ machine: { id } }) => id)).toEqual([removedHere]);
});

describe("createComputerJoin and awaitComputer", () => {
  it.effect("invites a computer and says when it is there, past a relay that fails once", () =>
    Effect.gen(function* () {
      let looks = 0;
      const { entries, layer } = yield* withRelay({
        overview: async () => {
          looks += 1;
          if (looks === 2) throw new RelayRequestError(0, "no answer");
          return [
            view({ machines: looks < 4 ? [machine("old")] : [machine("old"), machine("new")] }),
          ];
        },
      });
      const desk = EnvironmentId.make("environment-desk");
      yield* SubscriptionRef.set(entries, new Map([[desk, entry(desk, "old")]]));
      yield* Effect.gen(function* () {
        const join = yield* createComputerJoin(RELAY);
        expect(join.command).toBe(`maevis up '${JOIN_LINK}'`);
        expect(join.knownMachineIds).toEqual(["old"]);

        const waiting = yield* awaitComputer(join).pipe(
          Effect.forkScoped({ startImmediately: true }),
        );
        yield* TestClock.adjust("3 seconds");
        expect(waiting.pollUnsafe()).toBeUndefined();
        const added = EnvironmentId.make("environment-new");
        yield* SubscriptionRef.update(entries, (all) =>
          new Map(all).set(added, entry(added, "new")),
        );
        yield* TestClock.adjust("3 seconds");
        expect(yield* Fiber.join(waiting)).toEqual({
          kind: "arrived",
          environmentId: added,
          label: "Desk",
        });
        const asked = looks;
        yield* TestClock.adjust("1 minute");
        expect(looks).toBe(asked);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.effect("stops looking when the link ends", () =>
    Effect.gen(function* () {
      const { layer } = yield* withRelay({ overview: async () => [view()] });
      yield* Effect.gen(function* () {
        const join = yield* createComputerJoin(RELAY);
        const waiting = yield* awaitComputer(join).pipe(
          Effect.forkScoped({ startImmediately: true }),
        );
        yield* TestClock.adjust("15 minutes");
        expect(yield* Fiber.join(waiting)).toEqual({ kind: "expired" });
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.effect("says what to do when the relay refuses", () =>
    Effect.gen(function* () {
      const detail = (cause: unknown) =>
        Effect.gen(function* () {
          const { layer } = yield* withRelay({
            overview: async () => [view()],
            createJoinLink: () => Promise.reject(cause),
          });
          const error = yield* createComputerJoin(RELAY).pipe(Effect.flip, Effect.provide(layer));
          return error.detail;
        });
      expect(yield* detail(new LinkError("outdated", "x"))).toContain("Update the relay");
      expect(yield* detail(new LinkError("not-approved", "x"))).toContain("Approve it on a device");
      expect(yield* detail(new RelayRequestError(0, "x"))).toContain("does not answer");
    }),
  );
});
