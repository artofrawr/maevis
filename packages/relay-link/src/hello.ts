import type { RosterHead } from "./roster.ts";

/** Encrypted in the device's first handshake message. */
export interface Hello {
  readonly v: 1;
  readonly name: string;
  readonly signKey: string;
  /** From a pairing link; admits a device this machine doesn't know yet. */
  readonly secret?: string;
  /** Length of the device list this device last saw, so a machine kept behind finds out. */
  readonly length: number;
}

/** Encrypted in the machine's answer. */
export type Welcome =
  | { readonly ok: true; readonly head: RosterHead | null }
  | { readonly ok: false; readonly code: "not-approved" | "bad-pairing"; readonly reason: string };
