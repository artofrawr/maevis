import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "../connection/catalog.ts";
import { BearerConnectionTarget, PrimaryConnectionTarget } from "../connection/model.ts";
import {
  makePullRequestRoutingPermissions,
  pullRequestRoutingConnectionKey,
} from "../connection/pullRequestRoutingPermissions.ts";
import {
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  catalogRoutes,
  setRoutesInCatalog,
  registerConnectionInCatalog,
  removeConnectionFromCatalog,
  setConnectionEnabledInCatalog,
  setConnectionPinnedInCatalog,
} from "./storageDocument.ts";

const decodeConnectionCatalogDocument = Schema.decodeUnknownEffect(ConnectionCatalogDocument);

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const decodeCatalogDocument = Schema.decodeUnknownSync(ConnectionCatalogDocument);
const encodeCatalogDocument = Schema.encodeSync(ConnectionCatalogDocument);

const BEARER_TARGET = new BearerConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Remote",
  connectionId: "bearer-1",
});
const BEARER_PROFILE = new BearerConnectionProfile({
  connectionId: BEARER_TARGET.connectionId,
  environmentId: ENVIRONMENT_ID,
  label: BEARER_TARGET.label,
  httpBaseUrl: "https://remote.machine.invalid",
  wsBaseUrl: "wss://remote.machine.invalid",
});
const BEARER_CREDENTIAL = new BearerConnectionCredential({
  token: "bearer-token",
});
const LOCAL_TARGET = new BearerConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Remote",
  connectionId: "bearer-local",
});
const LOCAL_REGISTRATION = new BearerConnectionRegistration({
  target: LOCAL_TARGET,
  profile: new BearerConnectionProfile({
    ...BEARER_PROFILE,
    connectionId: LOCAL_TARGET.connectionId,
    httpBaseUrl: "http://127.0.0.1:3773",
    wsBaseUrl: "ws://127.0.0.1:3773",
  }),
  credential: BEARER_CREDENTIAL,
});

describe("ConnectionCatalogDocument", () => {
  it.effect("persists explicit GitHub trust and forgets it when a connection is removed", () =>
    Effect.gen(function* () {
      let document = EMPTY_CONNECTION_CATALOG_DOCUMENT;
      const entry = { target: BEARER_TARGET, profile: Option.some(BEARER_PROFILE), enabled: true };
      const storage = {
        read: Effect.sync(() => document.githubRoutingPermissions ?? []),
        write: (githubRoutingPermissions: NonNullable<typeof document.githubRoutingPermissions>) =>
          Effect.gen(function* () {
            document = yield* decodeConnectionCatalogDocument({
              ...document,
              githubRoutingPermissions,
            }).pipe(Effect.orDie);
          }),
      };
      const permissions = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* permissions.get(entry)).toBe("off");
      yield* permissions.set(entry, "read");
      const restarted = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* restarted.get(entry)).toBe("read");

      const changedEndpoint = {
        ...entry,
        profile: Option.some(
          new BearerConnectionProfile({
            ...BEARER_PROFILE,
            httpBaseUrl: "https://different.machine.invalid",
          }),
        ),
      };
      expect(yield* restarted.get(changedEndpoint)).toBe("off");
      expect(
        yield* restarted.get({
          ...entry,
          profile: Option.some(
            new BearerConnectionProfile({
              ...BEARER_PROFILE,
              wsBaseUrl: "wss://different.machine.invalid",
            }),
          ),
        }),
      ).toBe("off");
      yield* restarted.set(entry, "read-write");
      expect(yield* restarted.get(entry)).toBe("read-write");
      yield* restarted.forget(ENVIRONMENT_ID);
      expect(yield* restarted.get(entry)).toBe("off");
      const afterRemoval = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* afterRemoval.get(entry)).toBe("off");

      yield* permissions.set(entry, "read");
      document = removeConnectionFromCatalog(document, ENVIRONMENT_ID);
      const afterCatalogRemoval = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* afterCatalogRemoval.get(entry)).toBe("off");
    }),
  );

  it.effect("requires explicit trust for primary and saved connections independently", () =>
    Effect.gen(function* () {
      const permissions = yield* makePullRequestRoutingPermissions({
        read: Effect.succeed([]),
        write: () => Effect.void,
      });
      const entries = [
        {
          target: new PrimaryConnectionTarget({
            environmentId: ENVIRONMENT_ID,
            label: "Local",
            httpBaseUrl: "http://localhost:3000",
            wsBaseUrl: "ws://localhost:3000",
          }),
          profile: Option.none(),
          enabled: true,
        },
        { target: BEARER_TARGET, profile: Option.some(BEARER_PROFILE), enabled: true },
      ];
      for (const entry of entries) {
        expect(yield* permissions.get(entry)).toBe("off");
        yield* permissions.set(entry, "read");
        expect(yield* permissions.get(entry)).toBe("read");
        yield* permissions.set(entry, "off");
        expect(yield* permissions.get(entry)).toBe("off");
      }
    }),
  );

  it("removes every catalog record owned by an explicit disconnect", () => {
    const registration = new BearerConnectionRegistration({
      target: BEARER_TARGET,
      profile: BEARER_PROFILE,
      credential: BEARER_CREDENTIAL,
    });
    const registered = registerConnectionInCatalog(EMPTY_CONNECTION_CATALOG_DOCUMENT, registration);

    expect(removeConnectionFromCatalog(registered, ENVIRONMENT_ID)).toEqual(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
    );
  });

  it("decodes a document written before the disabled list existed", () => {
    const decoded = decodeCatalogDocument({
      schemaVersion: 1,
      targets: [],
      profiles: [],
      credentials: [],
      remoteDpopTokens: [],
    });

    expect(decoded.disabledEnvironmentIds).toEqual([]);
    expect(decoded.pinnedEnvironmentIds).toEqual([]);
  });

  it("pins saved and platform environments without touching records, and clears pin on removal", () => {
    const platformId = EnvironmentId.make("platform-1");
    const registered = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    const pinned = setConnectionPinnedInCatalog(registered, ENVIRONMENT_ID, true);
    expect(pinned.pinnedEnvironmentIds).toEqual([ENVIRONMENT_ID]);
    expect(pinned.targets).toEqual(registered.targets);
    expect(pinned.credentials).toEqual(registered.credentials);
    expect(setConnectionPinnedInCatalog(pinned, ENVIRONMENT_ID, true)).toBe(pinned);

    const withPlatform = setConnectionPinnedInCatalog(pinned, platformId, true);
    expect(withPlatform.pinnedEnvironmentIds).toEqual([ENVIRONMENT_ID, platformId]);

    expect(
      setConnectionPinnedInCatalog(withPlatform, platformId, false).pinnedEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);
    expect(
      registerConnectionInCatalog(
        pinned,
        new BearerConnectionRegistration({
          target: BEARER_TARGET,
          profile: BEARER_PROFILE,
          credential: BEARER_CREDENTIAL,
        }),
      ).pinnedEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);
    expect(removeConnectionFromCatalog(withPlatform, ENVIRONMENT_ID).pinnedEnvironmentIds).toEqual([
      platformId,
    ]);
  });

  it("switches a saved environment off and back on without touching its records", () => {
    const registered = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    const disabled = setConnectionEnabledInCatalog(registered, ENVIRONMENT_ID, false);
    expect(disabled.disabledEnvironmentIds).toEqual([ENVIRONMENT_ID]);
    expect(disabled.targets).toEqual(registered.targets);
    expect(disabled.credentials).toEqual(registered.credentials);
    expect(
      setConnectionEnabledInCatalog(disabled, ENVIRONMENT_ID, false).disabledEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);

    expect(
      setConnectionEnabledInCatalog(disabled, ENVIRONMENT_ID, true).disabledEnvironmentIds,
    ).toEqual([]);
    expect(
      registerConnectionInCatalog(
        disabled,
        new BearerConnectionRegistration({
          target: BEARER_TARGET,
          profile: BEARER_PROFILE,
          credential: BEARER_CREDENTIAL,
        }),
      ).disabledEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);
    expect(removeConnectionFromCatalog(disabled, ENVIRONMENT_ID).disabledEnvironmentIds).toEqual(
      [],
    );
  });

  it("keeps every route of an environment and drops only a removed route's records", () => {
    const withBearer = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );
    const withLocal = registerConnectionInCatalog(withBearer, LOCAL_REGISTRATION, [
      BEARER_TARGET,
      LOCAL_TARGET,
    ]);
    expect(catalogRoutes(withLocal, ENVIRONMENT_ID)).toEqual([BEARER_TARGET, LOCAL_TARGET]);
    expect(withLocal.credentials).toHaveLength(2);

    const localOnly = setRoutesInCatalog(withLocal, ENVIRONMENT_ID, [LOCAL_TARGET]);
    expect(localOnly.targets).toEqual([LOCAL_TARGET]);
    expect(localOnly.profiles).toEqual([LOCAL_REGISTRATION.profile]);
    expect(localOnly.credentials).toHaveLength(1);

    const bearerOnly = setRoutesInCatalog(withLocal, ENVIRONMENT_ID, [BEARER_TARGET]);
    expect(bearerOnly.credentials).toHaveLength(1);
  });

  describe("a document that still holds removed connection kinds", () => {
    const id = (name: string) => EnvironmentId.make(`environment-${name}`);
    const bearer = (
      name: string,
      connectionId: string,
      httpBaseUrl: string,
      extra: Record<string, unknown> = {},
    ) => ({
      target: {
        _tag: "BearerConnectionTarget",
        environmentId: id(name),
        label: name,
        connectionId,
      },
      profile: {
        _tag: "BearerConnectionProfile",
        connectionId,
        environmentId: id(name),
        label: name,
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace("http", "ws"),
        ...extra,
      },
      credential: {
        connectionId,
        credential: { _tag: "BearerConnectionCredential", token: `token-${connectionId}` },
      },
    });
    const ssh = {
      target: {
        _tag: "SshConnectionTarget",
        environmentId: id("ssh"),
        label: "ssh",
        connectionId: "ssh-1",
      },
      profile: {
        _tag: "SshConnectionProfile",
        connectionId: "ssh-1",
        environmentId: id("ssh"),
        label: "ssh",
        target: { alias: "box", hostname: "box.internal", username: "maria", port: 22 },
      },
      credential: {
        connectionId: "ssh-1",
        credential: { _tag: "BearerConnectionCredential", token: "token-ssh" },
      },
    };
    const mixedRelay = bearer("mixed", "mixed-relay", "https://mixed.machine.invalid");
    const mixedLan = bearer("mixed", "mixed-lan", "http://192.168.1.10:3773");
    const records = [
      ssh,
      bearer("lan", "lan-1", "http://192.168.1.20:3773"),
      bearer("tailnet", "tailnet-1", "http://100.101.102.103:3773", { network: "tailscale" }),
      bearer("public", "public-1", "https://desk.example.test"),
      mixedLan,
      mixedRelay,
      bearer("mixed", "learned:mixed:http://10.0.0.5:3773@mixed-lan", "http://10.0.0.5:3773", {
        learned: true,
        network: "vpn",
      }),
      bearer("local", "local-1", "http://127.0.0.1:3774"),
    ];
    const wslCredential = {
      connectionId: "platform:wsl",
      credential: { _tag: "BearerConnectionCredential", token: "token-wsl" },
    };
    const everyone = ["ssh", "lan", "tailnet", "public", "mixed", "local"].map(id);
    const routingKey = (record: typeof mixedRelay) =>
      pullRequestRoutingConnectionKey({
        target: new BearerConnectionTarget({ ...mixedRelay.target, ...record.target } as never),
        profile: Option.some(new BearerConnectionProfile(record.profile as never)),
        enabled: true,
      })!;
    const saved = {
      schemaVersion: 1,
      targets: records.map((record) => record.target),
      profiles: records.map((record) => record.profile),
      credentials: [...records.map((record) => record.credential), wslCredential],
      remoteDpopTokens: [],
      githubRoutingPermissions: [
        {
          environmentId: id("mixed"),
          connectionKey: JSON.stringify([routingKey(mixedLan), routingKey(mixedRelay)]),
          permission: "read-write",
        },
        { environmentId: id("lan"), connectionKey: "gone", permission: "read" },
        { environmentId: id("local"), connectionKey: "untouched", permission: "read" },
      ],
      disabledEnvironmentIds: everyone,
      pinnedEnvironmentIds: everyone,
      lastConnectedRoutes: [{ environmentId: id("mixed"), routeId: "mixed-lan" }],
    };

    it("keeps relay and local routes, and drops the rest with the environments they leave", () => {
      const document = decodeCatalogDocument(saved);
      expect(document.targets.map((target) => target.connectionId)).toEqual([
        "mixed-relay",
        "local-1",
      ]);
      expect(document.profiles.map((profile) => profile.connectionId)).toEqual([
        "mixed-relay",
        "local-1",
      ]);
      // The desktop app's WSL backends have a credential here and no target.
      expect(document.credentials.map((entry) => entry.connectionId)).toEqual([
        "mixed-relay",
        "local-1",
        "platform:wsl",
      ]);
      expect(document.disabledEnvironmentIds).toEqual([id("mixed"), id("local")]);
      expect(document.pinnedEnvironmentIds).toEqual([id("mixed"), id("local")]);
      // Trust given to all of an environment's addresses still covers the one that is left.
      expect(document.githubRoutingPermissions).toEqual([
        {
          environmentId: id("mixed"),
          connectionKey: routingKey(mixedRelay),
          permission: "read-write",
        },
        { environmentId: id("local"), connectionKey: "untouched", permission: "read" },
      ]);
    });

    // The desktop app keeps a copy of a catalog it cannot decode, so nothing is lost silently.
    it("refuses what a newer version saved instead of dropping it", () => {
      const newer = { ...saved, targets: [...saved.targets, { _tag: "FutureConnectionTarget" }] };
      expect(() => decodeCatalogDocument(newer)).toThrow();
    });

    it("writes back a document that reads the same", () => {
      const document = decodeCatalogDocument(saved);
      const written = encodeCatalogDocument(document);
      expect(decodeCatalogDocument(JSON.parse(JSON.stringify(written)))).toEqual(document);
    });
  });
});
