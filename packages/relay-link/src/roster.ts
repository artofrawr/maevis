// oxlint-disable effecttsgo/extends-native-error -- Callers outside Effect catch these as ordinary errors.
// The device list: an append-only, hash-chained log in which every entry is
// signed by a device that was already on it. The relay stores it but can't
// forge an entry, and machines and devices refuse a log that is shorter than,
// or differs from, the one they last saw.

import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";

import { concat, fromBase64, text, toBase64, utf8 } from "./bytes.ts";

export type RosterAction =
  | {
      readonly type: "add-device";
      /** X25519 key the device proves in the Noise handshake. */
      readonly key: string;
      /** Ed25519 key the device signs later entries with. */
      readonly signKey: string;
      readonly name: string;
    }
  | { readonly type: "remove-device"; readonly key: string }
  | {
      readonly type: "add-machine";
      readonly id: string;
      readonly key: string;
      readonly name: string;
      /**
       * Also ends every pairing with this device, which was never on the list. It sits on an
       * action that changes nothing else because older versions refuse a list with an unknown
       * action, and ignore an unknown field.
       */
      readonly unpair?: string;
    }
  | { readonly type: "remove-machine"; readonly id: string };

/** What the relay stores: the exact signed bytes, so no re-encoding can break a signature. */
export interface RosterEntry {
  readonly body: string;
  readonly sig: string;
}

interface RosterBody {
  readonly v: 1;
  readonly seq: number;
  /** Hash of the previous entry's body; empty for the first. */
  readonly prev: string;
  readonly by: string;
  readonly at: number;
  readonly action: RosterAction;
}

export interface RosterDevice {
  readonly key: string;
  readonly signKey: string;
  readonly name: string;
}

export interface RosterMachine {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

export interface RosterHead {
  /** Entries in the list. */
  readonly length: number;
  /** Hash of the first entry: which list this is. */
  readonly root: string;
  /** Hash of the last entry: which version of it. */
  readonly hash: string;
}

export interface Roster extends RosterHead {
  readonly entries: ReadonlyArray<RosterEntry>;
  /** Hash of every entry, to compare against a pinned head. */
  readonly hashes: ReadonlyArray<string>;
  readonly devices: ReadonlyMap<string, RosterDevice>;
  readonly machines: ReadonlyMap<string, RosterMachine>;
}

export class RosterError extends Error {
  override readonly name = "RosterError";
}

export const emptyRoster: Roster = {
  length: 0,
  root: "",
  hash: "",
  entries: [],
  hashes: [],
  devices: new Map(),
  machines: new Map(),
};

const DOMAIN = utf8("maevis device list v1\n");
const MAX_ENTRIES = 10_000;

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

function isKey(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 44) return false;
  try {
    const bytes = fromBase64(value);
    // One spelling per key, so two entries can't name the same key differently.
    return bytes.length === 32 && toBase64(bytes) === value;
  } catch {
    return false;
  }
}

function isAction(value: unknown): value is RosterAction {
  if (typeof value !== "object" || value === null) return false;
  const action = value as Record<string, unknown>;
  switch (action.type) {
    case "add-device":
      return isKey(action.key) && isKey(action.signKey) && isText(action.name, 200);
    case "remove-device":
      return isKey(action.key);
    case "add-machine":
      return (
        isText(action.id, 64) &&
        isKey(action.key) &&
        isText(action.name, 200) &&
        (action.unpair === undefined || isKey(action.unpair))
      );
    case "remove-machine":
      return isText(action.id, 64);
    default:
      return false;
  }
}

/** Checks `entries` as a continuation of `roster` and returns the longer list. */
export function extendRoster(roster: Roster, entries: ReadonlyArray<unknown>): Roster {
  if (roster.length + entries.length > MAX_ENTRIES) throw new RosterError("device list too long");
  const devices = new Map(roster.devices);
  const machines = new Map(roster.machines);
  const all = [...roster.entries];
  const hashes = [...roster.hashes];
  let { root, hash } = roster;
  for (const raw of entries) {
    const entry = raw as Partial<RosterEntry> | null;
    if (typeof entry?.body !== "string" || typeof entry.sig !== "string") {
      throw new RosterError("malformed entry");
    }
    let bodyBytes: Uint8Array;
    let body: Partial<RosterBody>;
    let signature: Uint8Array;
    try {
      bodyBytes = fromBase64(entry.body);
      signature = fromBase64(entry.sig);
      body = JSON.parse(text(bodyBytes)) as Partial<RosterBody>;
    } catch {
      throw new RosterError("malformed entry");
    }
    if (body.v !== 1 || !isAction(body.action) || !isKey(body.by)) {
      throw new RosterError("unknown entry");
    }
    if (body.seq !== all.length || body.prev !== hash) throw new RosterError("broken chain");
    const { action, by } = body;
    // The first entry is a device adding itself; whoever pins it decides to trust it.
    const signer =
      all.length === 0
        ? action.type === "add-device" && action.signKey === by
        : [...devices.values()].some((device) => device.signKey === by);
    if (!signer) throw new RosterError("signed by a device that is not on the list");
    if (!ed25519.verify(signature, concat(DOMAIN, bodyBytes), fromBase64(by))) {
      throw new RosterError("bad signature");
    }
    switch (action.type) {
      case "add-device":
        if (
          devices.has(action.key) ||
          [...devices.values()].some((device) => device.signKey === action.signKey)
        ) {
          throw new RosterError("device already on the list");
        }
        devices.set(action.key, {
          key: action.key,
          signKey: action.signKey,
          name: action.name,
        });
        break;
      case "remove-device":
        if (!devices.delete(action.key)) throw new RosterError("no such device");
        // An empty list could never be signed again and would lock everyone out.
        if (devices.size === 0) throw new RosterError("the last device can't be removed");
        break;
      case "add-machine":
        machines.set(action.id, { id: action.id, key: action.key, name: action.name });
        break;
      case "remove-machine":
        if (!machines.delete(action.id)) throw new RosterError("no such machine");
        break;
    }
    hash = toBase64(sha256(bodyBytes));
    if (all.length === 0) root = hash;
    all.push({ body: entry.body, sig: entry.sig });
    hashes.push(hash);
  }
  return { length: all.length, root, hash, entries: all, hashes, devices, machines };
}

/**
 * Checks a whole list from the relay against the head last accepted. A relay
 * that hides recent entries, or serves a different list, fails here.
 */
export function readRoster(entries: ReadonlyArray<unknown>, pinned: RosterHead | null): Roster {
  const roster = extendRoster(emptyRoster, entries);
  if (pinned !== null && pinned.length > 0) {
    if (roster.root !== pinned.root) throw new RosterError("this is a different device list");
    if (roster.length < pinned.length) throw new RosterError("the device list went backwards");
    if (roster.hashes[pinned.length - 1] !== pinned.hash) {
      throw new RosterError("the device list was rewritten");
    }
  }
  return roster;
}

/** Keys that `entries`, which have been checked, take access from. */
export function removedKeys(entries: ReadonlyArray<RosterEntry>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const { body } of entries) {
    const { action } = JSON.parse(text(fromBase64(body))) as RosterBody;
    if (action.type === "remove-device") keys.add(action.key);
    if (action.type === "add-machine" && action.unpair !== undefined) keys.add(action.unpair);
  }
  return keys;
}

/** Machines that `entries`, which have been checked, take off the list. */
export function removedMachines(entries: ReadonlyArray<RosterEntry>): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const { body } of entries) {
    const { action } = JSON.parse(text(fromBase64(body))) as RosterBody;
    if (action.type === "remove-machine") ids.add(action.id);
    if (action.type === "add-machine") ids.delete(action.id);
  }
  return ids;
}

/** Signs `action` as the next entry of `roster`. */
export function signEntry(
  roster: Roster,
  action: RosterAction,
  signPrivateKey: Uint8Array,
  at: number,
): RosterEntry {
  const body: RosterBody = {
    v: 1,
    seq: roster.length,
    prev: roster.hash,
    by: toBase64(ed25519.getPublicKey(signPrivateKey)),
    at,
    action,
  };
  const bytes = utf8(JSON.stringify(body));
  return {
    body: toBase64(bytes),
    sig: toBase64(ed25519.sign(concat(DOMAIN, bytes), signPrivateKey)),
  };
}

/** Shows the relay that a device joining with an invite holds its signing key. */
export const joinProof = (invite: string, key: string, signPrivateKey: Uint8Array): string =>
  toBase64(ed25519.sign(utf8(`maevis join v1\n${invite}\n${key}`), signPrivateKey));

export const rosterHead = (roster: Roster): RosterHead => ({
  length: roster.length,
  root: roster.root,
  hash: roster.hash,
});

const CODE_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/**
 * What two screens show so a person can check they mean the same device. It is
 * 80 bits long because the relay could search offline for keys that match a
 * shorter code.
 */
export function deviceCode(key: string, signKey: string): string {
  const digest = sha256(concat(utf8("maevis device code\n"), fromBase64(key), fromBase64(signKey)));
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of digest.subarray(0, 10)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CODE_ALPHABET[(value >> bits) & 31];
      value &= (1 << bits) - 1;
    }
  }
  return out.match(/.{4}/g)!.join("-");
}
