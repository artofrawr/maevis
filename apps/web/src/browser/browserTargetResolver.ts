import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { isLoopbackHost, normalizePreviewUrl } from "@maevis/shared/preview";
import {
  isLocalLoopbackHost,
  isPrivateNetworkHost,
  isWildcardHost,
} from "@maevis/shared/hostClassification";

import type { ConnectionTarget } from "@maevis/client-runtime/connection";

import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { isElectron } from "~/env";
import { readPreparedConnection } from "~/state/session";

const readEnvironmentUrl = (environmentId: EnvironmentId): URL => {
  const connection = readPreparedConnection(environmentId);
  if (!connection) throw new Error(`Environment ${environmentId} is not connected.`);
  return new URL(connection.httpBaseUrl);
};

const resolveEnvironmentPortUrl = (environmentUrl: URL, sourceUrl: URL): string => {
  if (!isPrivateNetworkHost(environmentUrl.hostname)) {
    throw new Error(
      "This environment port needs the planned authenticated preview gateway; its server address is not directly private-network reachable.",
    );
  }
  const environmentHost = environmentUrl.hostname.replace(/^\[|\]$/g, "");
  const resolved = new URL(sourceUrl);
  // Keep explicit loopback hosts on web; fall back to localhost so Chromium reaches IPv4 or IPv6.
  resolved.hostname = isLocalLoopbackHost(environmentHost)
    ? !isElectron && isLocalLoopbackHost(sourceUrl.hostname)
      ? sourceUrl.hostname
      : "localhost"
    : environmentHost.includes(":")
      ? `[${environmentHost}]`
      : environmentHost;
  resolved.port = sourceUrl.port || (sourceUrl.protocol === "https:" ? "443" : "80");
  return resolved.toString();
};

// Loopback servers on the desktop's own primary and WSL backends answer on this machine's localhost.
const reachesEnvironmentLoopback = (target: ConnectionTarget): boolean =>
  isElectron &&
  (target._tag === "PrimaryConnectionTarget" || isDesktopLocalConnectionTarget(target));

/** Desktop reaches every other environment's loopback servers through forwarded ports. */
export const tunnelsEnvironmentLoopback = (target: ConnectionTarget | undefined): boolean =>
  isElectron && !(target !== undefined && reachesEnvironmentLoopback(target));

/**
 * The URL the system browser can reach, which has no tunnel. Throws when this machine has no route
 * to the environment's loopback.
 */
export const resolveReachableExternalServerUrl = (
  environmentId: EnvironmentId,
  rawUrl: string,
): string => {
  const normalizedUrl = normalizePreviewUrl(rawUrl);
  const parsed = new URL(normalizedUrl);
  if (!isLoopbackHost(parsed.hostname) && !isWildcardHost(parsed.hostname)) return normalizedUrl;
  const target = readPreparedConnection(environmentId)?.target;
  if (target && reachesEnvironmentLoopback(target)) return normalizedUrl;
  return resolveEnvironmentPortUrl(readEnvironmentUrl(environmentId), parsed);
};

/** Like `resolveReachableExternalServerUrl`, but keeps the given URL when there is no route. */
export const resolveExternalServerUrl = (environmentId: EnvironmentId, rawUrl: string): string => {
  try {
    return resolveReachableExternalServerUrl(environmentId, rawUrl);
  } catch {
    return rawUrl;
  }
};
