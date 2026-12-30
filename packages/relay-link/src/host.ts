// oxlint-disable effecttsgo/global-timers -- This package runs outside Effect, in plain callbacks; every timer is cleared with its connection.
// The machine side: one connection to the relay that carries every device's
// encrypted channel. It decides who gets in; the relay's word counts for
// nothing.

import { sha256 } from "@noble/hashes/sha2";

import { RelayApi, RelayRequestError } from "./api.ts";
import { fromBase64, random, text, toBase64, toBase64Url, utf8 } from "./bytes.ts";
import type { RelayState } from "./client.ts";
import type { Hello, Welcome } from "./hello.ts";
import { type HttpOpen, LinkError, Mux, type MuxStream, type WsOpen } from "./mux.ts";
import { prologue, publicKey, Responder } from "./noise.ts";
import { buildPairingLink, type JoinLink, machineProof } from "./pairing.ts";
import {
  extendRoster,
  emptyRoster,
  readRoster,
  removedKeys,
  type Roster,
  type RosterEntry,
  type RosterMachine,
  rosterHead,
} from "./roster.ts";
import { encryptNotification, type PushKeys } from "./webPush.ts";

const OP = { open: 1, data: 2, close: 3, roster: 4, ping: 5 } as const;

export interface PairedDevice {
  readonly key: string;
  readonly signKey: string;
  readonly name: string;
}

/** Holds this machine's private key and relay token. */
export interface HostState {
  readonly v: 1;
  readonly relayUrl: string;
  readonly token: string;
  readonly machineId: string;
  readonly machineName: string;
  readonly key: string;
  /** Devices admitted with a pairing link shown on this machine. */
  readonly paired: ReadonlyArray<PairedDevice>;
  /** The device list this machine last accepted; it never accepts an older one. */
  readonly entries: ReadonlyArray<RosterEntry>;
}

export interface HostDevice {
  readonly key: string;
  readonly name: string;
  /**
   * Another machine on the device list. It may only connect: unlike a device, it gets no access of
   * its own, so its requests must carry a credential this machine issued.
   */
  readonly machine?: true;
}

export interface HostHandlers {
  readonly onHttp: (open: HttpOpen, stream: MuxStream, device: HostDevice) => void;
  readonly onWs: (open: WsOpen, stream: MuxStream, device: HostDevice) => void;
  /** The machines on the device list changed. */
  readonly onMachines?: () => void;
  /** The device may no longer connect; its channels are already closed. */
  readonly onRemoved?: (device: HostDevice) => void;
  readonly onStatus?: (status: HostStatus) => void;
}

export interface HostStatus {
  readonly connected: boolean;
  /** Why the last attempt ended, in words for a person. */
  readonly problem: string | null;
  /** False once the relay refused this machine; only enrolling again helps. */
  readonly enrolled: boolean;
}

export interface HostOptions {
  readonly state: HostState;
  readonly save: (state: HostState) => Promise<void>;
  readonly handlers: HostHandlers;
  readonly fetch: typeof globalThis.fetch;
  readonly WebSocket: new (url: string, protocols?: string | Array<string>) => WebSocket;
  readonly now: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

interface Channel {
  mux: Mux | null;
  device: HostDevice | null;
  busy: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const PAIRING_TTL_MS = 15 * 60_000;
const HANDSHAKE_TIMEOUT_MS = 20_000;
const PING_EVERY_MS = 20_000;
const MAX_BACKOFF_MS = 30_000;

/** Enrolls this machine and returns the state to store. Reuses `key` so devices still know it. */
export async function enrollMachine(input: {
  readonly relayUrl: string;
  /** The relay's owner token, or a join link from an approved device. */
  readonly access: string | JoinLink;
  readonly name: string;
  readonly previous: HostState | null;
  readonly fetch: typeof globalThis.fetch;
}): Promise<HostState> {
  const key = input.previous === null ? random(32) : fromBase64(input.previous.key);
  const { access } = input;
  const join = typeof access === "string" ? null : access;
  const publicKey64 = toBase64(publicKey(key));
  const { machine, token } = await new RelayApi(
    input.relayUrl,
    typeof access === "string" ? access : access.invite,
    input.fetch,
  ).enroll(
    input.name,
    publicKey64,
    join === null ? undefined : machineProof(join.secret, publicKey64, input.name),
  );
  // The link names the list to trust, so this machine needs no device to introduce one.
  const joined =
    join === null
      ? null
      : readRoster(await new RelayApi(input.relayUrl, token, input.fetch).roster(), join.head)
          .entries;
  const same =
    input.previous !== null &&
    input.previous.relayUrl === input.relayUrl &&
    (joined === null ||
      input.previous.entries.length === 0 ||
      input.previous.entries[0]!.body === joined[0]?.body);
  return {
    v: 1,
    relayUrl: input.relayUrl,
    token,
    machineId: machine.id,
    machineName: input.name,
    key: toBase64(key),
    paired: same ? input.previous.paired : [],
    entries: joined ?? (same ? input.previous.entries : []),
  };
}

/**
 * The other machines on the device list. Empty while this machine itself is not on it, so a machine
 * someone removed reaches none and lets none in.
 */
const otherMachines = ({ machineId }: HostState, roster: Roster): ReadonlyArray<RosterMachine> =>
  roster.machines.has(machineId)
    ? [...roster.machines.values()].filter((machine) => machine.id !== machineId)
    : [];

/** What a `RelayClient` needs to open channels to the other machines with this machine's key. */
export function peerState(state: HostState): RelayState {
  return {
    v: 1,
    key: state.key,
    // Registered nowhere: a machine can't sign the device list.
    signKey: toBase64(random(32)),
    relays: [
      {
        url: state.relayUrl,
        token: state.token,
        deviceId: state.machineId,
        paired: otherMachines(state, readRoster(state.entries, null)),
        entries: [],
        added: [],
        head: null,
      },
    ],
  };
}

const secretHash = (secret: string): string => toBase64(sha256(utf8(secret)));

export class RelayHost {
  private readonly options: HostOptions;
  private state: HostState;
  private roster: Roster;
  private readonly secrets = new Map<string, number>();
  private readonly channels = new Map<number, Channel>();
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private lastHeard = 0;
  private refreshing: Promise<void> | null = null;
  private status: HostStatus = { connected: false, problem: null, enrolled: true };

  constructor(options: HostOptions) {
    this.options = options;
    this.state = options.state;
    this.roster = readRoster(options.state.entries, null);
  }

  get current(): HostStatus {
    return this.status;
  }

  private get api(): RelayApi {
    return new RelayApi(this.state.relayUrl, this.state.token, this.options.fetch);
  }

  start() {
    this.stopped = false;
    this.dial();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.disconnect("stopped");
  }

  private setStatus(next: HostStatus) {
    this.status = next;
    this.options.handlers.onStatus?.(next);
  }

  private async save(change: Partial<HostState>) {
    this.state = { ...this.state, ...change };
    await this.options.save(this.state);
  }

  /** A link that admits one new device. */
  async createPairingLink(): Promise<{ readonly url: string; readonly expiresAt: number }> {
    const { code } = await this.api.invite();
    const secret = toBase64Url(random(24));
    const now = this.options.now();
    for (const [hash, expiry] of this.secrets) if (expiry < now) this.secrets.delete(hash);
    const expiresAt = now + PAIRING_TTL_MS;
    this.secrets.set(secretHash(secret), expiresAt);
    return {
      url: buildPairingLink({
        relayUrl: this.state.relayUrl,
        machineId: this.state.machineId,
        machineKey: toBase64(publicKey(fromBase64(this.state.key))),
        machineName: this.state.machineName,
        invite: code,
        secret,
      }),
      expiresAt,
    };
  }

  /** Shows a notification in a browser that subscribed; "gone" means it no longer wants any. */
  push(
    to: PushKeys & { readonly endpoint: string },
    message: Uint8Array,
    ttlSeconds: number,
  ): Promise<"sent" | "gone"> {
    return this.api.push(to.endpoint, encryptNotification(message, to), ttlSeconds);
  }

  devices(): ReadonlyArray<HostDevice & { readonly source: "list" | "paired" }> {
    const listed = [...this.roster.devices.values()].map(({ key, name }) => ({
      key,
      name,
      source: "list" as const,
    }));
    return [
      ...listed,
      ...this.state.paired
        .filter((device) => !this.roster.devices.has(device.key))
        .map(({ key, name }) => ({ key, name, source: "paired" as const })),
    ];
  }

  private admitted(key: string): HostDevice | null {
    const device =
      this.roster.devices.get(key) ?? this.state.paired.find((paired) => paired.key === key);
    if (device !== undefined) return device;
    const machine = this.machines().find((other) => other.key === key);
    return machine === undefined ? null : { key, name: machine.name, machine: true };
  }

  private machines(): ReadonlyArray<RosterMachine> {
    return otherMachines(this.state, this.roster);
  }

  private dial() {
    if (this.stopped) return;
    const Socket = this.options.WebSocket;
    let socket: WebSocket;
    try {
      socket = new Socket(this.api.socketUrl("/v1/host"), this.api.socketProtocols());
    } catch (error) {
      this.ended(null, String(error));
      return;
    }
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    // A connection attempt that never settles would otherwise stop all retries.
    const opening = setTimeout(() => this.ended(socket, "timed out"), HANDSHAKE_TIMEOUT_MS);
    socket.addEventListener("open", () => {
      clearTimeout(opening);
      if (this.socket !== socket) return;
      this.attempt = 0;
      this.lastHeard = this.options.now();
      this.setStatus({ connected: true, problem: null, enrolled: true });
      this.pinger = setInterval(() => {
        if (this.options.now() - this.lastHeard > PING_EVERY_MS * 2.5) {
          this.ended(socket, "the relay stopped answering");
          return;
        }
        this.send(OP.ping, 0, new Uint8Array(0));
      }, PING_EVERY_MS);
      void this.refresh();
    });
    socket.addEventListener("message", (event) => {
      if (this.socket !== socket) return;
      this.lastHeard = this.options.now();
      this.receive(new Uint8Array(event.data as ArrayBuffer));
    });
    socket.addEventListener("error", () => {
      clearTimeout(opening);
      this.ended(socket, "could not reach the relay");
    });
    socket.addEventListener("close", (event) => {
      clearTimeout(opening);
      this.ended(socket, event.reason || "the relay closed the connection");
    });
  }

  private disconnect(reason: string) {
    const socket = this.socket;
    this.socket = null;
    clearInterval(this.pinger);
    for (const id of this.channels.keys()) this.dropChannel(id, reason, false);
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
  }

  private ended(socket: WebSocket | null, reason: string) {
    if (this.socket !== socket) return;
    this.disconnect(reason);
    if (this.stopped) return;
    this.options.log?.("relay disconnected", { reason });
    this.setStatus({ ...this.status, connected: false, problem: reason });
    const base = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(this.attempt++, 5));
    const spread = 0.5 + random(1)[0]! / 512;
    this.retry = setTimeout(() => {
      // A refused socket looks like any other failure, so ask over HTTP.
      this.api.machines().then(
        () => this.dial(),
        (error: unknown) => {
          if (error instanceof RelayRequestError && error.status === 401) {
            this.setStatus({
              connected: false,
              problem: "the relay no longer knows this machine; set it up again",
              enrolled: false,
            });
            return;
          }
          this.dial();
        },
      );
    }, base * spread);
  }

  private send(op: number, id: number, payload: Uint8Array) {
    if (this.socket?.readyState !== 1) return;
    const frame = new Uint8Array(5 + payload.length);
    frame[0] = op;
    new DataView(frame.buffer).setUint32(1, id);
    frame.set(payload, 5);
    this.socket.send(frame);
  }

  private receive(frame: Uint8Array) {
    if (frame.length < 5) return;
    const id = new DataView(frame.buffer, frame.byteOffset, frame.length).getUint32(1);
    const payload = frame.subarray(5);
    switch (frame[0]) {
      case OP.open:
        this.channels.set(id, {
          mux: null,
          device: null,
          busy: false,
          timer: setTimeout(
            () => this.dropChannel(id, "handshake timed out", true),
            HANDSHAKE_TIMEOUT_MS,
          ),
        });
        return;
      case OP.data: {
        const channel = this.channels.get(id);
        if (channel === undefined) return;
        if (channel.mux !== null) channel.mux.receive(payload);
        else if (channel.busy) this.dropChannel(id, "unexpected message", true);
        else {
          channel.busy = true;
          this.handshake(id, channel, payload).catch(() =>
            this.dropChannel(id, "handshake failed", true),
          );
        }
        return;
      }
      case OP.close:
        this.dropChannel(id, "the device disconnected", false);
        return;
      case OP.roster:
        void this.refresh();
        return;
    }
  }

  private dropChannel(id: number, reason: string, tell: boolean) {
    const channel = this.channels.get(id);
    if (channel === undefined) return;
    this.channels.delete(id);
    clearTimeout(channel.timer);
    channel.mux?.close(new LinkError("disconnected", reason));
    if (tell) this.send(OP.close, id, utf8(reason));
  }

  private async handshake(id: number, channel: Channel, message: Uint8Array) {
    const responder = new Responder({
      staticPriv: fromBase64(this.state.key),
      prologue: prologue(this.state.machineId),
    });
    // Copied: the frame's buffer belongs to the socket and this waits below.
    const hello = JSON.parse(text(responder.readMessage1(message.slice()))) as Partial<Hello>;
    const key = toBase64(responder.remoteStatic!);
    if (hello.v !== 1) throw new LinkError("protocol", "unknown version");
    if (
      this.admitted(key) === null ||
      (typeof hello.length === "number" && hello.length > this.roster.length)
    ) {
      await this.refresh();
    }
    if (typeof hello.secret === "string") await this.redeem(key, hello, hello.secret);
    const device = this.admitted(key);
    // Gone while this waited.
    if (this.channels.get(id) !== channel) return;
    const welcome: Welcome =
      device !== null
        ? { ok: true, head: this.roster.length > 0 ? rosterHead(this.roster) : null }
        : typeof hello.secret === "string"
          ? {
              ok: false,
              code: "bad-pairing",
              reason: "This pairing link was used or has expired. Make a new one.",
            }
          : {
              ok: false,
              code: "not-approved",
              reason: "This device is not approved for this machine.",
            };
    const { msg, session } = responder.writeMessage2(utf8(JSON.stringify(welcome)));
    this.send(OP.data, id, msg);
    clearTimeout(channel.timer);
    if (device === null) {
      this.dropChannel(id, "not approved", true);
      return;
    }
    channel.device = device;
    channel.mux = new Mux(session, {
      send: (sealed) => this.send(OP.data, id, sealed),
      onHttp: (open, stream) => this.options.handlers.onHttp(open, stream, device),
      onWs: (open, stream) => this.options.handlers.onWs(open, stream, device),
      onRoster: (entries) => {
        if (device.machine !== true) void this.offered(key, entries);
      },
      onClosed: (error) => this.dropChannel(id, error.message, true),
    });
    this.options.log?.("device connected", { device: device.name });
  }

  private async redeem(key: string, hello: Partial<Hello>, secret: string) {
    const hash = secretHash(secret);
    const expiry = this.secrets.get(hash);
    if (expiry === undefined || expiry < this.options.now()) return;
    this.secrets.delete(hash);
    const device: PairedDevice = {
      key,
      signKey: typeof hello.signKey === "string" ? hello.signKey : "",
      name: (typeof hello.name === "string" && hello.name.slice(0, 200)) || "Device",
    };
    await this.save({
      paired: [...this.state.paired.filter((other) => other.key !== key), device],
    });
  }

  /** A device handed over the list itself, which the relay may be late with or withhold. */
  private async offered(from: string, entries: unknown) {
    if (!Array.isArray(entries)) return;
    if (this.roster.length === 0) {
      // The first list this machine sees decides whom it trusts from now on, so
      // it must come from a device that was paired here and is on that list.
      const paired = this.state.paired.find((device) => device.key === from);
      let roster: Roster;
      try {
        roster = extendRoster(emptyRoster, entries);
      } catch {
        return;
      }
      if (paired === undefined || roster.devices.get(from)?.signKey !== paired.signKey) return;
      await this.accept(roster);
      return;
    }
    await this.consider(entries);
  }

  private async consider(entries: ReadonlyArray<unknown>) {
    let roster: Roster;
    try {
      roster = readRoster(entries, rosterHead(this.roster));
    } catch (error) {
      this.options.log?.("refused a device list", { reason: String(error) });
      return;
    }
    if (roster.length > this.roster.length) await this.accept(roster);
  }

  private async accept(roster: Roster) {
    const before = this.roster;
    this.roster = roster;
    // A removal also ends an earlier pairing with this machine, even if the device was added
    // and removed while this machine was away, or was never on the list.
    const removed = removedKeys(roster.entries.slice(before.length));
    const paired = this.state.paired.filter((device) => !removed.has(device.key));
    const known = new Map<string, HostDevice>(
      [...before.devices.values(), ...this.state.paired].map((device) => [device.key, device]),
    );
    for (const [key, device] of known) {
      if (removed.has(key) && !roster.devices.has(key)) this.expel(device);
    }
    // The removed device may hold a pairing link that still works.
    if (removed.size > 0) this.secrets.clear();
    await this.save({ entries: roster.entries, paired });
    for (const [id, { device }] of this.channels) {
      if (device?.machine === true && this.admitted(device.key)?.machine !== true) {
        this.dropChannel(id, "machine removed", true);
      }
    }
    this.options.handlers.onMachines?.();
  }

  private expel(device: HostDevice) {
    for (const [id, channel] of this.channels) {
      if (channel.device?.key === device.key) this.dropChannel(id, "device removed", true);
    }
    this.options.handlers.onRemoved?.(device);
  }

  /** Ends a pairing made on this machine. Devices on the list are removed from a device. */
  async unpair(key: string): Promise<boolean> {
    const device = this.state.paired.find((candidate) => candidate.key === key);
    if (device === undefined) return false;
    await this.save({ paired: this.state.paired.filter((other) => other.key !== key) });
    this.secrets.clear();
    if (!this.roster.devices.has(key)) this.expel(device);
    return true;
  }

  private refresh(): Promise<void> {
    // Before a paired device has introduced a list, the relay's copy means nothing.
    if (this.roster.length === 0) return Promise.resolve();
    // A read already under way may predate the change that asked for this one.
    const next = (this.refreshing ?? Promise.resolve()).then(async () => {
      try {
        await this.consider(await this.api.roster());
      } catch (error) {
        this.options.log?.("could not read the device list", { reason: String(error) });
      }
    });
    this.refreshing = next;
    return next;
  }
}
