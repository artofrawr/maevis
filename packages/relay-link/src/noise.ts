// Noise_IK_25519_ChaChaPoly_BLAKE2s on @noble primitives, so it runs the same in
// browsers, React Native and Node. Devices are initiators, machines responders.
// Names follow the spec: https://noiseprotocol.org/noise.html (rev 34).

import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519";
import { blake2s } from "@noble/hashes/blake2";
import { hmac } from "@noble/hashes/hmac";

import { concat, random, utf8 } from "./bytes.ts";

export const PROTOCOL_NAME = "Noise_IK_25519_ChaChaPoly_BLAKE2s";
const HASHLEN = 32;
const DHLEN = 32;
const TAGLEN = 16;

/** The largest message Noise allows, and the largest plaintext that fits in one. */
export const MAX_MESSAGE = 65535;
export const MAX_PLAINTEXT = MAX_MESSAGE - TAGLEN;

const EMPTY = new Uint8Array(0);

function hash(data: Uint8Array): Uint8Array {
  return blake2s(data);
}

/** HKDF from the Noise spec (§4.3), with HMAC-BLAKE2s. Returns n outputs of HASHLEN. */
function hkdf(ck: Uint8Array, ikm: Uint8Array, n: 2 | 3): Uint8Array[] {
  const tempKey = hmac(blake2s, ck, ikm);
  const out1 = hmac(blake2s, tempKey, Uint8Array.of(1));
  const out2 = hmac(blake2s, tempKey, concat(out1, Uint8Array.of(2)));
  if (n === 2) return [out1, out2];
  const out3 = hmac(blake2s, tempKey, concat(out2, Uint8Array.of(3)));
  return [out1, out2, out3];
}

function dh(priv: Uint8Array, pub: Uint8Array): Uint8Array {
  return x25519.getSharedSecret(priv, pub);
}

export function publicKey(priv: Uint8Array): Uint8Array {
  return x25519.getPublicKey(priv);
}

export function generateKeypair(): { priv: Uint8Array; pub: Uint8Array } {
  const priv = random(32);
  return { priv, pub: x25519.getPublicKey(priv) };
}

/** ChaChaPoly nonce: 32 bits of zeros followed by the 64-bit little-endian counter. */
function nonceBytes(n: bigint): Uint8Array {
  const b = new Uint8Array(12);
  new DataView(b.buffer).setBigUint64(4, n, true);
  return b;
}

const MAX_NONCE = (1n << 64n) - 1n; // reserved by the spec

export class CipherState {
  private k: Uint8Array | null = null;
  private n = 0n;

  initializeKey(k: Uint8Array | null) {
    this.k = k;
    this.n = 0n;
  }

  hasKey(): boolean {
    return this.k !== null;
  }

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (!this.k) return plaintext;
    if (this.n >= MAX_NONCE) throw new Error("noise: nonce exhausted");
    const ct = chacha20poly1305(this.k, nonceBytes(this.n), ad).encrypt(plaintext);
    this.n++;
    return ct;
  }

  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.k) return ciphertext;
    if (this.n >= MAX_NONCE) throw new Error("noise: nonce exhausted");
    // Throws on authentication failure; the nonce only advances on success.
    const pt = chacha20poly1305(this.k, nonceBytes(this.n), ad).decrypt(ciphertext);
    this.n++;
    return pt;
  }
}

class SymmetricState {
  cs = new CipherState();
  ck: Uint8Array;
  h: Uint8Array;

  constructor(protocolName: string) {
    const name = utf8(protocolName);
    if (name.length <= HASHLEN) {
      this.h = new Uint8Array(HASHLEN);
      this.h.set(name);
    } else {
      this.h = hash(name);
    }
    this.ck = this.h.slice();
  }

  mixKey(ikm: Uint8Array) {
    const [ck, tempK] = hkdf(this.ck, ikm, 2) as [Uint8Array, Uint8Array];
    this.ck = ck;
    this.cs.initializeKey(tempK); // HASHLEN == 32, no truncation needed
  }

  mixHash(data: Uint8Array) {
    this.h = hash(concat(this.h, data));
  }

  encryptAndHash(pt: Uint8Array): Uint8Array {
    const ct = this.cs.encryptWithAd(this.h, pt);
    this.mixHash(ct);
    return ct;
  }

  decryptAndHash(ct: Uint8Array): Uint8Array {
    const pt = this.cs.decryptWithAd(this.h, ct);
    this.mixHash(ct);
    return pt;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = hkdf(this.ck, EMPTY, 2) as [Uint8Array, Uint8Array];
    const c1 = new CipherState();
    const c2 = new CipherState();
    c1.initializeKey(k1);
    c2.initializeKey(k2);
    return [c1, c2];
  }
}

/** Binds a handshake to one machine and to this version of the protocol. */
export function prologue(machineId: string): Uint8Array {
  return utf8(`maevis/2 ${machineId}`);
}

/** An established channel. Messages must arrive in the order they were sealed. */
export class Session {
  private send: CipherState;
  private recv: CipherState;

  constructor(send: CipherState, recv: CipherState) {
    this.send = send;
    this.recv = recv;
  }

  seal(plaintext: Uint8Array): Uint8Array {
    if (plaintext.length > MAX_PLAINTEXT) throw new Error("noise: plaintext too large");
    return this.send.encryptWithAd(EMPTY, plaintext);
  }

  open(ciphertext: Uint8Array): Uint8Array {
    return this.recv.decryptWithAd(EMPTY, ciphertext);
  }
}

export interface InitiatorOptions {
  staticPriv: Uint8Array;
  remoteStatic: Uint8Array;
  prologue: Uint8Array;
  /** Injected ephemeral private key (tests only). */
  ephemeralPriv?: Uint8Array;
}

/** The IK initiator: `-> e, es, s, ss`, then `<- e, ee, se`. */
export class Initiator {
  private ss = new SymmetricState(PROTOCOL_NAME);
  private s: { priv: Uint8Array; pub: Uint8Array };
  private e: { priv: Uint8Array; pub: Uint8Array };
  private rs: Uint8Array;
  private sentFirst = false;

  constructor(o: InitiatorOptions) {
    if (o.remoteStatic.length !== DHLEN) throw new Error("noise: remote static must be 32 bytes");
    this.s = { priv: o.staticPriv, pub: publicKey(o.staticPriv) };
    const ePriv = o.ephemeralPriv ?? random(32);
    this.e = { priv: ePriv, pub: publicKey(ePriv) };
    this.rs = o.remoteStatic;
    this.ss.mixHash(o.prologue);
    this.ss.mixHash(this.rs); // pre-message: responder's static
  }

  /** Handshake message 1. */
  writeMessage1(payload: Uint8Array = EMPTY): Uint8Array {
    if (this.sentFirst) throw new Error("noise: message 1 already written");
    this.sentFirst = true;
    const ss = this.ss;
    ss.mixHash(this.e.pub);
    ss.mixKey(dh(this.e.priv, this.rs));
    const encS = ss.encryptAndHash(this.s.pub);
    ss.mixKey(dh(this.s.priv, this.rs));
    const encP = ss.encryptAndHash(payload);
    return concat(this.e.pub, encS, encP);
  }

  /** Consumes handshake message 2 and returns the transport session. */
  readMessage2(msg: Uint8Array): { session: Session; payload: Uint8Array } {
    if (!this.sentFirst) throw new Error("noise: message 1 not written");
    if (msg.length < DHLEN + TAGLEN) throw new Error("noise: short message 2");
    const ss = this.ss;
    const re = msg.subarray(0, DHLEN);
    ss.mixHash(re);
    ss.mixKey(dh(this.e.priv, re));
    ss.mixKey(dh(this.s.priv, re));
    const payload = ss.decryptAndHash(msg.subarray(DHLEN));
    const [c1, c2] = ss.split();
    return { session: new Session(c1, c2), payload };
  }
}

export interface ResponderOptions {
  staticPriv: Uint8Array;
  prologue: Uint8Array;
  ephemeralPriv?: Uint8Array;
}

/** IK responder (the machine's side). */
export class Responder {
  private ss = new SymmetricState(PROTOCOL_NAME);
  private s: { priv: Uint8Array; pub: Uint8Array };
  private e: { priv: Uint8Array; pub: Uint8Array };
  private re: Uint8Array | null = null;
  /** The initiator's static key, known after readMessage1. */
  remoteStatic: Uint8Array | null = null;

  constructor(o: ResponderOptions) {
    this.s = { priv: o.staticPriv, pub: publicKey(o.staticPriv) };
    const ePriv = o.ephemeralPriv ?? random(32);
    this.e = { priv: ePriv, pub: publicKey(ePriv) };
    this.ss.mixHash(o.prologue);
    this.ss.mixHash(this.s.pub);
  }

  readMessage1(msg: Uint8Array): Uint8Array {
    if (msg.length < DHLEN + DHLEN + TAGLEN + TAGLEN) throw new Error("noise: short message 1");
    const ss = this.ss;
    const re = msg.subarray(0, DHLEN);
    ss.mixHash(re);
    ss.mixKey(dh(this.s.priv, re));
    const rs = ss.decryptAndHash(msg.subarray(DHLEN, DHLEN + DHLEN + TAGLEN));
    ss.mixKey(dh(this.s.priv, rs));
    const payload = ss.decryptAndHash(msg.subarray(DHLEN + DHLEN + TAGLEN));
    this.re = re.slice();
    this.remoteStatic = rs.slice();
    return payload;
  }

  writeMessage2(payload: Uint8Array = EMPTY): { msg: Uint8Array; session: Session } {
    if (!this.re || !this.remoteStatic) throw new Error("noise: message 1 not read");
    const ss = this.ss;
    ss.mixHash(this.e.pub);
    ss.mixKey(dh(this.e.priv, this.re));
    ss.mixKey(dh(this.e.priv, this.remoteStatic));
    const encP = ss.encryptAndHash(payload);
    const [c1, c2] = ss.split();
    // The responder sends with the second cipher state.
    return { msg: concat(this.e.pub, encP), session: new Session(c2, c1) };
  }
}
