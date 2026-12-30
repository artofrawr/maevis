import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import {
  type ConnectionRegistration,
  ConnectionCredential,
  ConnectionProfile,
} from "../connection/catalog.ts";
import { type ConnectionTarget, PersistedConnectionTarget } from "../connection/model.ts";
import { entryWithRoutes, isSavableAddress } from "../connection/routes.ts";
import {
  pullRequestRoutingConnectionKey,
  StoredPullRequestRoutingPermission,
} from "../connection/pullRequestRoutingPermissions.ts";

export const StoredConnectionCredential = Schema.Struct({
  connectionId: Schema.String,
  credential: ConnectionCredential,
});
export type StoredConnectionCredential = typeof StoredConnectionCredential.Type;

const CurrentCatalogDocument = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  targets: Schema.Array(PersistedConnectionTarget),
  profiles: Schema.Array(ConnectionProfile),
  credentials: Schema.Array(StoredConnectionCredential),
  // Always empty: released clients that share this document refuse one without it.
  remoteDpopTokens: Schema.Array(Schema.Unknown),
  // Pull request routing grants. The field name predates the rename and stays, so older and
  // newer clients sharing this document keep reading and revoking the same grants.
  githubRoutingPermissions: Schema.optionalKey(Schema.Array(StoredPullRequestRoutingPermission)),
  disabledEnvironmentIds: Schema.Array(EnvironmentId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  pinnedEnvironmentIds: Schema.Array(EnvironmentId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
});

const SavedCatalogDocument = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  targets: Schema.Array(Schema.Unknown),
  profiles: Schema.Array(Schema.Unknown),
  credentials: Schema.Array(Schema.Unknown),
  remoteDpopTokens: Schema.Array(Schema.Unknown),
  githubRoutingPermissions: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  disabledEnvironmentIds: Schema.optionalKey(Schema.Array(Schema.String)),
  pinnedEnvironmentIds: Schema.optionalKey(Schema.Array(Schema.String)),
});

const savedRouteOwner = Schema.decodeUnknownOption(
  Schema.Struct({ environmentId: Schema.String, connectionId: Schema.String }),
);

/** What only earlier versions saved. */
const REMOVED_KINDS = new Set(["SshConnectionTarget", "SshConnectionProfile"]);

/** Whether `values` hold something this version never knew, such as what a newer one saved. */
function holdsUnknown<A, I>(schema: Schema.Codec<A, I>, values: ReadonlyArray<unknown>): boolean {
  const isKnown = Schema.decodeUnknownOption(schema);
  return values.some(
    (value) =>
      !REMOVED_KINDS.has(String((value as { readonly _tag?: unknown } | null)?._tag)) &&
      Option.isNone(isKnown(value)),
  );
}

/** Keeps the values that still decode, as they were saved. */
function readable<A, I>(
  schema: Schema.Codec<A, I>,
  values: ReadonlyArray<unknown>,
): ReadonlyArray<{ readonly saved: I; readonly value: A }> {
  const decode = Schema.decodeUnknownOption(schema);
  return values.flatMap((saved) =>
    Option.match(decode(saved), {
      onNone: () => [],
      onSome: (value) => [{ saved: saved as I, value }],
    }),
  );
}

/** The keys inside a routing key, which is one route's key or a list of them. */
function routingKeyParts(connectionKey: string): ReadonlyArray<string> {
  try {
    const parts: unknown = JSON.parse(connectionKey);
    return Array.isArray(parts) && parts.every((part) => String(part).startsWith("["))
      ? parts.map(String)
      : [connectionKey];
  } catch {
    return [connectionKey];
  }
}

/**
 * Earlier versions also saved SSH hosts and direct addresses, some learned from the server. Those
 * routes go, and an environment left without a route goes with everything saved about it.
 */
function dropRemovedRoutes(
  saved: typeof SavedCatalogDocument.Type,
): typeof CurrentCatalogDocument.Encoded {
  // Left as it is, the document fails to decode. The caller then keeps a copy instead of losing it.
  if (
    holdsUnknown(PersistedConnectionTarget, saved.targets) ||
    holdsUnknown(ConnectionProfile, saved.profiles) ||
    holdsUnknown(StoredConnectionCredential, saved.credentials)
  ) {
    return saved as typeof CurrentCatalogDocument.Encoded;
  }
  const profiles = readable(ConnectionProfile, saved.profiles);
  const profileOf = new Map(profiles.map(({ value }) => [value.connectionId, value]));
  const targets = readable(PersistedConnectionTarget, saved.targets).filter(({ value }) => {
    const profile = profileOf.get(value.connectionId);
    return (
      profile !== undefined &&
      isSavableAddress(profile.httpBaseUrl) &&
      !value.connectionId.startsWith("learned:")
    );
  });
  const keptIds = new Set(targets.map(({ value }) => value.connectionId));
  const keptEnvironments = new Set<string>(targets.map(({ value }) => value.environmentId));
  // Credentials without a target belong to backends the desktop app registers itself.
  const droppedIds = new Set<string>();
  const changed = new Set<string>();
  for (const target of saved.targets) {
    const owner = Option.getOrNull(savedRouteOwner(target));
    if (owner === null || keptIds.has(owner.connectionId)) continue;
    droppedIds.add(owner.connectionId);
    changed.add(owner.environmentId);
  }
  const isGone = (environmentId: string) =>
    changed.has(environmentId) && !keptEnvironments.has(environmentId);
  const ofKeptRoutes = <A extends { readonly value: { readonly connectionId: string } }>(
    records: ReadonlyArray<A>,
  ) => records.filter(({ value }) => !droppedIds.has(value.connectionId));

  // Trust covers all of an environment's addresses, so it still covers the ones that are left.
  const permissions = readable(
    StoredPullRequestRoutingPermission,
    saved.githubRoutingPermissions ?? [],
  ).flatMap(({ saved: permission }) => {
    const { environmentId, connectionKey } = permission;
    if (isGone(environmentId)) return [];
    if (!changed.has(environmentId)) return [permission];
    const routes = targets
      .filter(({ value }) => value.environmentId === environmentId)
      .map(({ value }) => ({
        target: value,
        profile: Option.fromUndefinedOr(profileOf.get(value.connectionId)),
      }));
    const next = pullRequestRoutingConnectionKey(
      entryWithRoutes({ ...routes[0]!, enabled: true }, routes),
    );
    const trusted = new Set(routingKeyParts(connectionKey));
    return next !== null && routingKeyParts(next).every((key) => trusted.has(key))
      ? [{ ...permission, connectionKey: next }]
      : [];
  });

  return {
    schemaVersion: 1,
    targets: targets.map((target) => target.saved),
    profiles: ofKeptRoutes(profiles).map((profile) => profile.saved),
    credentials: ofKeptRoutes(readable(StoredConnectionCredential, saved.credentials)).map(
      (credential) => credential.saved,
    ),
    remoteDpopTokens: saved.remoteDpopTokens,
    ...(saved.githubRoutingPermissions === undefined
      ? {}
      : { githubRoutingPermissions: permissions }),
    disabledEnvironmentIds: (saved.disabledEnvironmentIds ?? []).filter((id) => !isGone(id)),
    pinnedEnvironmentIds: (saved.pinnedEnvironmentIds ?? []).filter((id) => !isGone(id)),
  };
}

export const ConnectionCatalogDocument = SavedCatalogDocument.pipe(
  Schema.decodeTo(
    CurrentCatalogDocument,
    SchemaTransformation.transform<
      typeof CurrentCatalogDocument.Encoded,
      typeof SavedCatalogDocument.Type
    >({
      decode: dropRemovedRoutes,
      encode: (document) => document,
    }),
  ),
);
export type ConnectionCatalogDocument = typeof ConnectionCatalogDocument.Type;

export const EMPTY_CONNECTION_CATALOG_DOCUMENT: ConnectionCatalogDocument = Object.freeze({
  schemaVersion: 1,
  targets: [],
  profiles: [],
  credentials: [],
  remoteDpopTokens: [],
  disabledEnvironmentIds: [],
  pinnedEnvironmentIds: [],
});

export function replaceCatalogValue<A>(
  values: ReadonlyArray<A>,
  key: (value: A) => string,
  next: A,
): ReadonlyArray<A> {
  const nextKey = key(next);
  return [...values.filter((value) => key(value) !== nextKey), next];
}

export function removeCatalogValue<A>(
  values: ReadonlyArray<A>,
  key: (value: A) => string,
  removedKey: string,
): ReadonlyArray<A> {
  return values.filter((value) => key(value) !== removedKey);
}

function connectionIdOf(target: ConnectionTarget): string | null {
  switch (target._tag) {
    case "PrimaryConnectionTarget":
      return null;
    case "BearerConnectionTarget":
      return target.connectionId;
  }
}

function routeKey(target: ConnectionTarget): string {
  return connectionIdOf(target) ?? target._tag;
}

function removeRouteMetadata(
  document: ConnectionCatalogDocument,
  removed: ReadonlyArray<ConnectionTarget>,
): ConnectionCatalogDocument {
  const connectionIds = new Set(removed.flatMap((target) => connectionIdOf(target) ?? []));
  return {
    ...document,
    profiles: document.profiles.filter((value) => !connectionIds.has(value.connectionId)),
    credentials: document.credentials.filter((value) => !connectionIds.has(value.connectionId)),
  };
}

export function catalogRoutes(
  document: ConnectionCatalogDocument,
  environmentId: EnvironmentId,
): ReadonlyArray<PersistedConnectionTarget> {
  return document.targets.filter((target) => target.environmentId === environmentId);
}

/**
 * Records owned by a dropped route go with it; the environment keeps its
 * position in the catalog. An empty list leaves the environment's other records
 * in place; use `removeConnectionFromCatalog` to forget the environment.
 */
export function setRoutesInCatalog(
  document: ConnectionCatalogDocument,
  environmentId: EnvironmentId,
  routes: ReadonlyArray<PersistedConnectionTarget>,
): ConnectionCatalogDocument {
  const kept = new Set(routes.map(routeKey));
  const dropped = catalogRoutes(document, environmentId).filter(
    (target) => !kept.has(routeKey(target)),
  );
  const firstIndex = document.targets.findIndex((target) => target.environmentId === environmentId);
  const others = document.targets.filter((target) => target.environmentId !== environmentId);
  const insertAt =
    firstIndex === -1
      ? others.length
      : document.targets.slice(0, firstIndex).filter((t) => t.environmentId !== environmentId)
          .length;
  return {
    ...removeRouteMetadata(document, dropped),
    targets: [...others.slice(0, insertAt), ...routes, ...others.slice(insertAt)],
  };
}

export function registerConnectionInCatalog(
  document: ConnectionCatalogDocument,
  registration: ConnectionRegistration,
  routes: ReadonlyArray<PersistedConnectionTarget> = [registration.target],
): ConnectionCatalogDocument {
  const environmentId = registration.target.environmentId;
  const next = setRoutesInCatalog(document, environmentId, routes);
  return {
    ...next,
    profiles: replaceCatalogValue(
      next.profiles,
      (value) => value.connectionId,
      registration.profile,
    ),
    credentials: replaceCatalogValue(next.credentials, (value) => value.connectionId, {
      connectionId: registration.target.connectionId,
      credential: registration.credential,
    }),
  };
}

export function removeConnectionFromCatalog(
  document: ConnectionCatalogDocument,
  environmentId: EnvironmentId,
  options?: { readonly preservePin?: boolean },
): ConnectionCatalogDocument {
  const next = setRoutesInCatalog(document, environmentId, []);
  return {
    ...next,
    disabledEnvironmentIds: removeCatalogValue(
      next.disabledEnvironmentIds,
      (value) => value,
      environmentId,
    ),
    pinnedEnvironmentIds: options?.preservePin
      ? next.pinnedEnvironmentIds
      : removeCatalogValue(next.pinnedEnvironmentIds, (value) => value, environmentId),
    ...(next.githubRoutingPermissions === undefined
      ? {}
      : {
          githubRoutingPermissions: next.githubRoutingPermissions.filter(
            (permission) => permission.environmentId !== environmentId,
          ),
        }),
  };
}

export function setConnectionEnabledInCatalog(
  document: ConnectionCatalogDocument,
  environmentId: EnvironmentId,
  enabled: boolean,
): ConnectionCatalogDocument {
  const registered = document.targets.some((target) => target.environmentId === environmentId);
  const without = removeCatalogValue(
    document.disabledEnvironmentIds,
    (value) => value,
    environmentId,
  );
  return {
    ...document,
    disabledEnvironmentIds: registered && !enabled ? [...without, environmentId] : without,
  };
}

export function setConnectionPinnedInCatalog(
  document: ConnectionCatalogDocument,
  environmentId: EnvironmentId,
  pinned: boolean,
): ConnectionCatalogDocument {
  const alreadyPinned = document.pinnedEnvironmentIds.includes(environmentId);
  if (alreadyPinned === pinned) {
    return document;
  }
  const without = removeCatalogValue(
    document.pinnedEnvironmentIds,
    (value) => value,
    environmentId,
  );
  return {
    ...document,
    pinnedEnvironmentIds: pinned ? [...without, environmentId] : without,
  };
}
