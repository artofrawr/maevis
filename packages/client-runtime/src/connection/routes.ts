import { machineIdFromUrl } from "@maevis/relay-link";
import { isLocalLoopbackHost } from "@maevis/shared/hostClassification";
import { parseUrl } from "@maevis/shared/url";
import * as Option from "effect/Option";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import { BearerConnectionTarget, type ConnectionTarget, PrimaryConnectionTarget } from "./model.ts";

/** An environment runs on this computer or is reached through a relay. There is no other way. */
export type ConnectionRouteKind = "loopback" | "relay";

export function connectionRouteId(target: ConnectionTarget): string {
  return target._tag === "PrimaryConnectionTarget" ? "primary" : target.connectionId;
}

export function connectionRoutes(entry: ConnectionCatalogEntry): ReadonlyArray<ConnectionRoute> {
  return [{ target: entry.target, profile: entry.profile }, ...(entry.alternateRoutes ?? [])];
}

export function entryWithRoutes(
  entry: ConnectionCatalogEntry,
  routes: ReadonlyArray<ConnectionRoute>,
): ConnectionCatalogEntry {
  const [first, ...rest] = routes;
  if (first === undefined) {
    throw new Error("A saved environment needs at least one route.");
  }
  const { alternateRoutes: _previous, ...base } = entry;
  return {
    ...base,
    target: first.target,
    profile: first.profile,
    ...(rest.length === 0 ? {} : { alternateRoutes: rest }),
  };
}

export function routeEntry(
  entry: ConnectionCatalogEntry,
  route: ConnectionRoute,
): ConnectionCatalogEntry {
  return entryWithRoutes(entry, [route]);
}

function targetWithLabel(target: ConnectionTarget, label: string): ConnectionTarget {
  switch (target._tag) {
    case "PrimaryConnectionTarget":
      return new PrimaryConnectionTarget({ ...target, label });
    case "BearerConnectionTarget":
      return new BearerConnectionTarget({ ...target, label });
  }
}

/** Every route of an environment shows the name its server reports; null when all already do. */
export function routesWithLabel(
  routes: ReadonlyArray<ConnectionRoute>,
  label: string,
): ReadonlyArray<ConnectionRoute> | null {
  if (routes.every(({ target }) => target.label === label)) return null;
  return routes.map((route) => ({ ...route, target: targetWithLabel(route.target, label) }));
}

export function entryWithLabel(
  entry: ConnectionCatalogEntry,
  label: string,
): ConnectionCatalogEntry {
  const routes = routesWithLabel(connectionRoutes(entry), label);
  return routes === null ? entry : entryWithRoutes(entry, routes);
}

export function routeHttpBaseUrl(route: ConnectionRoute): string | null {
  if (route.target._tag === "PrimaryConnectionTarget") return route.target.httpBaseUrl;
  return Option.getOrNull(route.profile)?.httpBaseUrl ?? null;
}

/**
 * Anything but a relay address is this computer, whatever it looks like: the desktop app reaches
 * a WSL backend at an address of its own when loopback is not forwarded.
 */
export const addressKind = (httpBaseUrl: string): ConnectionRouteKind =>
  machineIdFromUrl(httpBaseUrl) === null ? "loopback" : "relay";

export function connectionRouteKind(route: ConnectionRoute): ConnectionRouteKind {
  return addressKind(routeHttpBaseUrl(route) ?? "");
}

/** Whether a client may save an address itself: one on a relay, or loopback. */
export function isSavableAddress(httpBaseUrl: string): boolean {
  if (addressKind(httpBaseUrl) === "relay") return true;
  const hostname = parseUrl(httpBaseUrl)?.hostname;
  return hostname !== undefined && isLocalLoopbackHost(hostname);
}

/** The environment's address on a relay, which its other machines and devices can use too. */
export function relayAddress(entry: ConnectionCatalogEntry): string | null {
  for (const route of connectionRoutes(entry)) {
    const url = routeHttpBaseUrl(route);
    if (url !== null && addressKind(url) === "relay") return url;
  }
  return null;
}

/** Whether uploads reach the server with no relay between, so a file may pass the usual size cap. */
export function isDirectUploadConnection(
  connection: { readonly httpBaseUrl: string } | null | undefined,
): boolean {
  return connection != null && addressKind(connection.httpBaseUrl) === "loopback";
}

/** This computer first: its own server answers, or refuses, at once. */
export function orderRoutes(
  routes: ReadonlyArray<ConnectionRoute>,
): ReadonlyArray<ConnectionRoute> {
  const local = routes.filter((route) => connectionRouteKind(route) === "loopback");
  return local.length === 0 || local.length === routes.length
    ? routes
    : [...local, ...routes.filter((route) => connectionRouteKind(route) === "relay")];
}

const routeAddressKey = (route: ConnectionRoute) =>
  routeHttpBaseUrl(route)?.replace(/\/+$/, "") ?? null;

export function findRouteToSameAddress(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
): ConnectionRoute | undefined {
  const key = routeAddressKey(route);
  return key === null ? undefined : routes.find((existing) => routeAddressKey(existing) === key);
}

/** Replaces the route with the same id or address, else adds one ahead of others of its kind. */
export function upsertRoute(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
): ReadonlyArray<ConnectionRoute> {
  const id = connectionRouteId(route.target);
  const same = findRouteToSameAddress(routes, route);
  return orderRoutes([
    route,
    ...routes.filter((existing) => existing !== same && connectionRouteId(existing.target) !== id),
  ]);
}

/** @public */
export function connectionRouteLabelText(route: ConnectionRoute, resolve: M = mSource): string {
  return resolve(connectionRouteKind(route) === "relay" ? msg("Relay") : msg("This computer"));
}
