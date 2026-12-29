// Encrypts a notification to the browser that subscribed (RFC 8291, RFC 8188), so neither the
// relay nor the browser's push service can read it.

import { gcm } from "@noble/ciphers/aes.js";
import { p256 } from "@noble/curves/nist";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";

import { concat, fromBase64, random, utf8 } from "./bytes.ts";

export interface PushKeys {
  /** The browser's P-256 key and shared secret, base64url as `PushSubscription.toJSON` gives them. */
  readonly p256dh: string;
  readonly auth: string;
}

const RECORD_SIZE = 4096;
// Leaves room for the header, the tag and the delimiter in the 4096 bytes push services take.
export const MAX_NOTIFICATION_BYTES = 3_800;

export function encryptNotification(
  plaintext: Uint8Array,
  keys: PushKeys,
  // Fixed only by the RFC's own example.
  secrets: { readonly key: Uint8Array; readonly salt: Uint8Array } = {
    key: p256.utils.randomPrivateKey(),
    salt: random(16),
  },
): Uint8Array {
  if (plaintext.length > MAX_NOTIFICATION_BYTES) throw new Error("notification too large");
  const theirs = fromBase64(keys.p256dh);
  const ours = p256.getPublicKey(secrets.key, false);
  // Rejects a point that is not on the curve. The first byte only says the form.
  const shared = p256.getSharedSecret(secrets.key, theirs, true).slice(1);
  const ikm = hkdf(
    sha256,
    shared,
    fromBase64(keys.auth),
    concat(utf8("WebPush: info\0"), theirs, ours),
    32,
  );
  const key = hkdf(sha256, ikm, secrets.salt, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(sha256, ikm, secrets.salt, utf8("Content-Encoding: nonce\0"), 12);
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD_SIZE);
  return concat(
    secrets.salt,
    size,
    new Uint8Array([ours.length]),
    ours,
    gcm(key, nonce).encrypt(concat(plaintext, new Uint8Array([2]))),
  );
}
