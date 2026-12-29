// A pairing link is shown by a machine, as text or a QR code. Everything after
// `#` stays in the client: browsers never send it to the relay.

import { fromBase64, toBase64, toBase64Url } from "./bytes.ts";

export interface PairingLink {
  readonly relayUrl: string;
  readonly machineId: string;
  /** The machine's X25519 key, standard base64. */
  readonly machineKey: string;
  readonly machineName: string;
  /** Lets one device join the relay. */
  readonly invite: string;
  /** Proves to the machine that this device saw its screen. The relay never learns it. */
  readonly secret: string;
}

export const PAIRING_PATH = "/link";
const HOST_SUFFIX = ".machine.invalid";

export function relayOrigin(value: string): string {
  const trimmed = value.trim();
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  if (url.protocol === "wss:") url.protocol = "https:";
  if (url.protocol === "ws:") url.protocol = "http:";
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("not a relay address");
  return url.origin;
}

export function buildPairingLink(link: PairingLink): string {
  const params = new URLSearchParams([
    ["m", link.machineId],
    ["k", toBase64Url(fromBase64(link.machineKey))],
    ["i", link.invite],
    ["s", link.secret],
    ["n", link.machineName],
  ]);
  return `${relayOrigin(link.relayUrl)}${PAIRING_PATH}#${params.toString()}`;
}

/** Null when `value` is not a relay pairing link, so callers can try other formats. */
export function readPairingLink(value: string): PairingLink | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  // Also accept the link wrapped in the app's own scheme, which is how a phone opens it.
  const wrapped = url.searchParams.get("pairingUrl");
  if (wrapped !== null && url.protocol !== "https:" && url.protocol !== "http:") {
    return readPairingLink(wrapped);
  }
  if (url.pathname !== PAIRING_PATH) return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const params = new URLSearchParams(url.hash.slice(1));
  const machineId = params.get("m") ?? "";
  const invite = params.get("i") ?? "";
  const secret = params.get("s") ?? "";
  let key: Uint8Array;
  try {
    key = fromBase64(params.get("k") ?? "");
  } catch {
    return null;
  }
  if (!/^[0-9a-f]{32}$/.test(machineId) || key.length !== 32 || !invite || !secret) return null;
  return {
    relayUrl: url.origin,
    machineId,
    machineKey: toBase64(key),
    machineName: params.get("n") || machineId.slice(0, 8),
    invite,
    secret,
  };
}

/**
 * The address a machine has inside the app. `.invalid` never resolves, so a
 * request that misses the tunnel fails instead of reaching someone's server.
 */
export const machineOrigin = (machineId: string): string => `https://${machineId}${HOST_SUFFIX}`;

export function machineIdFromUrl(value: string | URL): string | null {
  const text = typeof value === "string" ? value : value.href;
  if (!text.includes(HOST_SUFFIX)) return null;
  try {
    const { hostname } = new URL(text);
    return hostname.endsWith(HOST_SUFFIX) ? hostname.slice(0, -HOST_SUFFIX.length) : null;
  } catch {
    return null;
  }
}
