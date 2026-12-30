// oxlint-disable effecttsgo/global-timers -- This package runs outside Effect, in plain callbacks; every timer is cleared with its connection.
// The device side. A machine reached through a relay looks like an ordinary
// https origin to the rest of the app: `fetch` and `WebSocket` here carry
// requests for it through an end-to-end-encrypted channel.

import { ed25519 } from "@noble/curves/ed25519";

import { RelayApi, type RelayMachine, RelayRequestError } from "./api.ts";
import { fromBase64, random, text, toBase64, toBase64Url, utf8 } from "./bytes.ts";
import type { Hello, Welcome } from "./hello.ts";
import {
  type CloseInfo,
  FLAG_FINAL,
  FLAG_TEXT,
  type HeaderList,
  LinkError,
  Mux,
  type MuxStream,
} from "./mux.ts";
import { Initiator, prologue, publicKey } from "./noise.ts";
import { buildJoinLink, machineIdFromUrl, machineProof, type PairingLink } from "./pairing.ts";
import {
  deviceCode,
  extendRoster,
  emptyRoster,
  joinProof,
  readRoster,
  removedMachines,
  type Roster,
  type RosterAction,
  type RosterEntry,
  type RosterHead,
  rosterHead,
  signEntry,
} from "./roster.ts";

interface StoredMachine {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

interface StoredRelay {
  readonly url: string;
  readonly token: string;
  readonly deviceId: string;
  /** Machines this device paired with itself. */
  readonly paired: ReadonlyArray<StoredMachine>;
  /** The last device list this device accepted. */
  readonly entries: ReadonlyArray<RosterEntry>;
  /** Machines the app has added on its own, so one the user removed there stays removed. */
  readonly added: ReadonlyArray<string>;
  /** A list a paired machine vouched for, before this device has read it. */
  readonly head: RosterHead | null;
  /** Join links made here whose machine has not arrived yet. Absent in older stored state. */
  readonly joins?: ReadonlyArray<{ readonly secret: string; readonly expiresAt: number }>;
}

/** Holds private keys and tokens; store it like a password. */
export interface RelayState {
  readonly v: 1;
  readonly key: string;
  readonly signKey: string;
  readonly relays: ReadonlyArray<StoredRelay>;
}

export interface RelayStateStore {
  readonly load: () => Promise<RelayState | null>;
  readonly save: (state: RelayState) => Promise<void>;
}

export interface MachineView {
  readonly id: string;
  readonly name: string;
  readonly relayUrl: string;
  readonly online: boolean;
}

export interface DeviceView {
  readonly id: string;
  readonly name: string;
  readonly key: string;
  readonly signKey: string;
  readonly code: string;
  readonly approved: boolean;
  readonly current: boolean;
  readonly lastSeen: number;
}

export interface RelayView {
  readonly url: string;
  readonly machines: ReadonlyArray<MachineView>;
  readonly devices: ReadonlyArray<DeviceView>;
  /** Whether this device is on the list, so it can approve others. */
  readonly approved: boolean;
  /** Set when the relay's answers can't be trusted or didn't arrive. */
  readonly problem: string | null;
}

type SocketConstructor = new (url: string, protocols?: string | Array<string>) => WebSocket;

export interface RelayClientOptions {
  readonly store: RelayStateStore;
  /** The platform's own implementations, used to reach the relay and for every other address. */
  readonly fetch: typeof globalThis.fetch;
  readonly WebSocket: SocketConstructor;
  readonly now: () => number;
  /** Builds a response from a stream; platforms whose `Response` can't take one supply their own. */
  readonly makeResponse?: (
    body: ReadableStream<Uint8Array> | null,
    init: { readonly status: number; readonly headers: HeaderList; readonly url: string },
  ) => Response;
}

interface Link {
  readonly mux: Mux;
  readonly close: () => void;
  lastHeard: number;
}

/** The relay takes a join link for 15 minutes; this device may be asleep when it is used. */
const JOIN_REMEMBERED_MS = 24 * 60 * 60_000;
const HANDSHAKE_TIMEOUT_MS = 20_000;
const PING_EVERY_MS = 20_000;
const PING_TIMEOUT_MS = 10_000;
const WAKE_TIMEOUT_MS = 5_000;
const IDLE_CLOSE_MS = 60_000;
/** A link silent for this long is checked before new work relies on it. */
const STALE_AFTER_MS = 5_000;

const closeError = (code: number, reason: string): LinkError =>
  code === 4404
    ? new LinkError("offline", "This machine is not connected to the relay.")
    : code === 4401
      ? new LinkError("revoked", "This device no longer has access to the relay.")
      : new LinkError("disconnected", reason || "The connection to the relay was lost.");

const defaultMakeResponse: NonNullable<RelayClientOptions["makeResponse"]> = (body, init) => {
  const response = new Response(body, {
    status: init.status,
    headers: init.headers.map(([name, value]): [string, string] => [name, value]),
  });
  Object.defineProperty(response, "url", { value: init.url });
  return response;
};

/**
 * What puts a machine on the list. The relay hands out the ids, so it could give a new machine the
 * id of a listed one; signing that would replace the listed machine's key.
 */
const addMachine = (roster: Roster, machine: StoredMachine): ReadonlyArray<RosterAction> => {
  const key = roster.machines.get(machine.id)?.key;
  if (key === machine.key) return [];
  if (key !== undefined) {
    throw new LinkError("conflict", "The relay gave this machine another machine's place.");
  }
  return [{ type: "add-machine", ...machine }];
};

export class RelayClient {
  private readonly options: RelayClientOptions;
  private state: RelayState | null = null;
  private loading: Promise<RelayState> | null = null;
  private readonly links = new Map<string, Promise<Link>>();
  private readonly rosters = new Map<string, Roster>();
  private readonly listeners = new Set<() => void>();
  private saving: Promise<void> = Promise.resolve();

  constructor(options: RelayClientOptions) {
    this.options = options;
  }

  /** Called after the set of relays, machines or approvals may have changed. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Loads what is stored, once until `reload`. */
  async ready(): Promise<RelayState> {
    if (this.state !== null) return this.state;
    this.loading ??= (async () => {
      const stored = await this.options.store.load();
      const state = stored ?? {
        v: 1,
        key: toBase64(random(32)),
        signKey: toBase64(random(32)),
        relays: [],
      };
      if (stored === null) await this.options.store.save(state);
      this.state = state;
      return state;
    })();
    try {
      return await this.loading;
    } catch (error) {
      this.loading = null;
      throw error;
    }
  }

  private async updateRelay(url: string, change: (relay: StoredRelay) => StoredRelay) {
    const state = await this.ready();
    const existing = (this.state ?? state).relays.find((relay) => relay.url === url);
    const blank: StoredRelay = {
      url,
      token: "",
      deviceId: "",
      paired: [],
      entries: [],
      added: [],
      head: null,
    };
    const next = change(existing ?? blank);
    await this.save({
      ...(this.state ?? state),
      relays: [...(this.state ?? state).relays.filter((relay) => relay.url !== url), next],
    });
    return next;
  }

  private async save(state: RelayState) {
    this.state = state;
    this.saving = this.saving
      .catch(() => {})
      .then(() => this.options.store.save(this.state ?? state));
    await this.saving;
    for (const listener of this.listeners) listener();
  }

  private api(relay: Pick<StoredRelay, "url" | "token">): RelayApi {
    return new RelayApi(relay.url, relay.token, this.options.fetch);
  }

  private async relay(url: string): Promise<StoredRelay> {
    const relay = (await this.ready()).relays.find((candidate) => candidate.url === url);
    if (relay === undefined) throw new LinkError("unknown", "This relay is not set up here.");
    return relay;
  }

  /** The list this device last accepted, checked once per run. */
  private roster(relay: StoredRelay): Roster {
    const cached = this.rosters.get(relay.url);
    if (cached !== undefined) return cached;
    const roster = readRoster(relay.entries, null);
    this.rosters.set(relay.url, roster);
    return roster;
  }

  /**
   * Reads the list from the relay and accepts it only as a continuation of what
   * this device already trusts. With nothing trusted yet, it returns null: the
   * relay alone can't introduce a list.
   */
  private async syncRoster(url: string): Promise<Roster | null> {
    const relay = await this.relay(url);
    const known = this.roster(relay);
    const pinned = known.length > 0 ? rosterHead(known) : relay.head;
    if (pinned === null) return null;
    const entries = await this.api(relay).roster();
    const roster = readRoster(entries, pinned);
    this.rosters.set(url, roster);
    if (roster.length !== relay.entries.length) {
      // A removal also ends this device's own pairing, unless it paired again since `pinned`.
      const removed = removedMachines(roster.entries.slice(pinned.length));
      for (const id of removed) this.dropLink(id);
      await this.updateRelay(url, (current) => ({
        ...current,
        entries: roster.entries,
        head: rosterHead(roster),
        paired: current.paired.filter((machine) => !removed.has(machine.id)),
        added: current.added.filter((id) => !removed.has(id)),
      }));
    }
    return roster;
  }

  /** Signs and publishes actions, retrying if another device published first. */
  private async publish(
    url: string,
    decide: (roster: Roster) => ReadonlyArray<RosterAction>,
    start?: Roster,
  ): Promise<Roster> {
    const state = await this.ready();
    let base = start ?? null;
    for (let attempt = 0; ; attempt++) {
      base ??= await this.syncRoster(url);
      if (base === null) throw new LinkError("not-approved", "This device is not approved yet.");
      let roster: Roster = base;
      const added: Array<RosterEntry> = [];
      for (const action of decide(roster)) {
        const entry = signEntry(
          roster,
          action,
          fromBase64(state.signKey),
          Math.floor(this.options.now() / 1000),
        );
        roster = extendRoster(roster, [entry]);
        added.push(entry);
      }
      if (added.length === 0) return roster;
      try {
        await this.api(await this.relay(url)).appendRoster(base.length, added);
      } catch (error) {
        if (error instanceof RelayRequestError && error.status === 409 && attempt < 4) {
          base = null;
          continue;
        }
        throw error;
      }
      this.rosters.set(url, roster);
      await this.updateRelay(url, (current) => ({
        ...current,
        entries: roster.entries,
        head: rosterHead(roster),
      }));
      // Tell connected machines directly too, so the relay can't sit on a removal.
      for (const machine of roster.machines.values()) {
        const open = this.links.get(machine.id);
        void open?.then((link) => link.mux.sendRoster(roster.entries)).catch(() => {});
      }
      return roster;
    }
  }

  /** Joins the link's relay if needed and pairs with its machine. */
  async pair(link: PairingLink, deviceName: string): Promise<MachineView> {
    const state = await this.ready();
    const key = toBase64(publicKey(fromBase64(state.key)));
    const signKey = toBase64(ed25519.getPublicKey(fromBase64(state.signKey)));
    const known = state.relays.find((relay) => relay.url === link.relayUrl);
    let member = false;
    if (known !== undefined && known.token !== "") {
      try {
        await this.api(known).machines();
        member = true;
      } catch (error) {
        if (!(error instanceof RelayRequestError) || error.status !== 401) throw error;
      }
    }
    if (!member) {
      const joined = await this.api({ url: link.relayUrl, token: "" }).join({
        invite: link.invite,
        name: deviceName,
        publicKey: key,
        signKey,
        proof: joinProof(link.invite, key, fromBase64(state.signKey)),
      });
      await this.updateRelay(link.relayUrl, (relay) => ({
        ...relay,
        token: joined.token,
        deviceId: joined.device.id,
      }));
    }
    const machine: StoredMachine = {
      id: link.machineId,
      key: link.machineKey,
      name: link.machineName,
    };
    this.dropLink(machine.id);
    const opened = await this.connect(await this.relay(link.relayUrl), machine, {
      secret: link.secret,
      name: deviceName,
    });
    this.links.set(machine.id, Promise.resolve(opened));
    await this.updateRelay(link.relayUrl, (relay) => ({
      ...relay,
      paired: [...relay.paired.filter((other) => other.id !== machine.id), machine],
    }));
    const roster = await this.settleRoster(link.relayUrl, machine, {
      type: "add-device",
      key,
      signKey,
      name: deviceName,
    });
    if (roster !== null) opened.mux.sendRoster(roster.entries);
    return { id: machine.id, name: machine.name, relayUrl: link.relayUrl, online: true };
  }

  /** After pairing: start the device list if there is none, and add the machine to it. */
  private async settleRoster(
    url: string,
    machine: StoredMachine,
    self: Extract<RosterAction, { readonly type: "add-device" }>,
  ): Promise<Roster | null> {
    const relay = await this.relay(url);
    if (relay.entries.length === 0 && relay.head === null) {
      const published = await this.api(relay).roster();
      // Someone else's list: this device can use the machine it paired with, and
      // the others once an approved device adds it.
      if (published.length > 0) return null;
      return await this.publish(
        url,
        (current) => [self, ...addMachine(current, machine)],
        emptyRoster,
      );
    }
    const roster = await this.syncRoster(url).catch(async (error: unknown) => {
      // The relay lost its data: give the list back.
      const known = this.roster(await this.relay(url));
      if (known.length === 0 || (await this.api(relay).roster()).length > 0) throw error;
      for (let at = 0; at < known.length; at += 64) {
        await this.api(relay).appendRoster(at, known.entries.slice(at, at + 64));
      }
      return known;
    });
    if (roster === null || !roster.devices.has(self.key)) return null;
    return await this.publish(url, (current) => addMachine(current, machine), roster);
  }

  /** What this device can see on each relay. Never fails; problems are in the result. */
  async overview(): Promise<ReadonlyArray<RelayView>> {
    const state = await this.ready();
    const self = toBase64(publicKey(fromBase64(state.key)));
    return await Promise.all(
      state.relays.map(async ({ url }): Promise<RelayView> => {
        let problem: string | null = null;
        let online = new Map<string, boolean>();
        let devices: ReadonlyArray<DeviceView> = [];
        let roster = this.roster(await this.relay(url));
        try {
          const api = this.api(await this.relay(url));
          const machines = await api.machines();
          online = new Map(machines.map((machine) => [machine.id, machine.online]));
          roster = (await this.syncRoster(url)) ?? roster;
          roster = (await this.admitJoined(url, machines)) ?? roster;
          devices = (await api.devices()).map((device) => ({
            id: device.id,
            name: device.name,
            key: device.publicKey,
            signKey: device.signKey,
            code: deviceCode(device.publicKey, device.signKey),
            approved: roster.devices.get(device.publicKey)?.signKey === device.signKey,
            current: device.publicKey === self,
            lastSeen: device.lastSeen,
          }));
        } catch (error) {
          problem = error instanceof Error ? error.message : String(error);
        }
        const machines = this.trustedMachines(await this.relay(url), roster).map((machine) => ({
          id: machine.id,
          name: machine.name,
          relayUrl: url,
          online: online.get(machine.id) ?? false,
        }));
        return { url, machines, devices, approved: roster.devices.has(self), problem };
      }),
    );
  }

  /** A link that adds one computer to a relay, for use there. Needs an approved device. */
  async createJoinLink(url: string): Promise<string> {
    const roster = await this.syncRoster(url);
    if (roster === null || !(await this.listed(url))) {
      throw new LinkError("not-approved", "This device is not approved yet.");
    }
    const { code } = await this.api(await this.relay(url))
      .inviteMachine()
      .catch((error: unknown) => {
        throw error instanceof RelayRequestError && (error.status === 404 || error.status === 405)
          ? new LinkError("outdated", "Update your relay to add computers this way.")
          : error;
      });
    const secret = toBase64Url(random(24));
    const now = this.options.now();
    await this.updateRelay(url, (relay) => ({
      ...relay,
      joins: [
        ...(relay.joins ?? []).filter((join) => join.expiresAt > now),
        { secret, expiresAt: now + JOIN_REMEMBERED_MS },
      ],
    }));
    return buildJoinLink({ relayUrl: url, invite: code, secret, head: rosterHead(roster) });
  }

  /** Signs machines onto the list that used a join link made here. */
  private async admitJoined(
    url: string,
    machines: ReadonlyArray<RelayMachine>,
  ): Promise<Roster | null> {
    const now = this.options.now();
    const joins = ((await this.relay(url)).joins ?? []).filter((join) => join.expiresAt > now);
    let admitted: Roster | null = null;
    for (const { secret } of joins) {
      const machine = machines.find(
        ({ proof, publicKey: key, name }) =>
          proof !== undefined && proof === machineProof(secret, key, name),
      );
      if (machine === undefined) continue;
      const { id, name, publicKey: key } = machine;
      admitted = await this.publish(url, (current) => addMachine(current, { id, key, name }));
      await this.updateRelay(url, (relay) => ({
        ...relay,
        joins: (relay.joins ?? []).filter((join) => join.secret !== secret),
      }));
    }
    return admitted;
  }

  /** The key to subscribe to for notifications from the machines on a relay. */
  async pushKey(url: string): Promise<string> {
    await this.ready();
    return await this.api(await this.relay(url)).pushKey();
  }

  /** Machines whose key came from a pairing link or from a signed entry, never from the relay. */
  private trustedMachines(relay: StoredRelay, roster: Roster): ReadonlyArray<StoredMachine> {
    const self = toBase64(publicKey(fromBase64(this.state!.key)));
    const machines = new Map(relay.paired.map((machine) => [machine.id, machine]));
    if (roster.devices.has(self)) {
      for (const machine of roster.machines.values()) machines.set(machine.id, machine);
    }
    return [...machines.values()];
  }

  /** The caller must have shown `device.code` for the person to compare. */
  async approve(url: string, device: Pick<DeviceView, "key" | "signKey" | "name">): Promise<void> {
    await this.publish(url, (roster) =>
      roster.devices.has(device.key)
        ? []
        : [
            {
              type: "add-device",
              key: device.key,
              signKey: device.signKey,
              name: device.name,
            },
          ],
    );
  }

  /** Removes a device from the list first, which is what machines obey, then from the relay. */
  async removeDevice(url: string, device: Pick<DeviceView, "id" | "key">): Promise<void> {
    if (await this.listed(url)) {
      await this.publish(url, (current) => {
        if (current.devices.has(device.key)) return [{ type: "remove-device", key: device.key }];
        // Never approved, but it may be paired with a machine that has to hear about this.
        const [machine] = current.machines.values();
        return machine === undefined
          ? []
          : [{ type: "add-machine", ...machine, unpair: device.key }];
      });
    }
    await this.api(await this.relay(url)).removeDevice(device.id);
    for (const listener of this.listeners) listener();
  }

  /** Whether this device is on the relay's list, and so can sign changes to it. */
  private async listed(url: string): Promise<boolean> {
    const roster = await this.syncRoster(url);
    return roster?.devices.has(toBase64(publicKey(fromBase64(this.state!.key)))) ?? false;
  }

  async removeMachine(url: string, id: string): Promise<void> {
    if (await this.listed(url)) {
      await this.publish(url, (current) =>
        current.machines.has(id) ? [{ type: "remove-machine", id }] : [],
      );
    }
    this.dropLink(id);
    await this.api(await this.relay(url))
      .removeMachine(id)
      .catch((error: unknown) => {
        // 403: this device isn't approved, so it only forgets the machine itself.
        if (!(error instanceof RelayRequestError) || ![403, 404].includes(error.status)) {
          throw error;
        }
      });
    await this.updateRelay(url, (relay) => ({
      ...relay,
      paired: relay.paired.filter((machine) => machine.id !== id),
      added: relay.added.filter((added) => added !== id),
    }));
  }

  /** Machines the app has not been told to add yet; `markAdded` once it has. */
  async unadded(views: ReadonlyArray<RelayView>): Promise<ReadonlyArray<MachineView>> {
    const { relays } = await this.ready();
    return views
      .flatMap((view) => view.machines)
      .filter(
        (machine) =>
          !relays.some(
            (relay) => relay.url === machine.relayUrl && relay.added.includes(machine.id),
          ),
      );
  }

  async markAdded(machine: Pick<MachineView, "id" | "relayUrl">): Promise<void> {
    await this.updateRelay(machine.relayUrl, (relay) =>
      relay.added.includes(machine.id) ? relay : { ...relay, added: [...relay.added, machine.id] },
    );
  }

  /** Another window changed what is stored. */
  reload() {
    this.state = null;
    this.loading = null;
    this.rosters.clear();
  }

  /** Forgets a relay on this device only. */
  async forgetRelay(url: string): Promise<void> {
    const state = await this.ready();
    const relay = state.relays.find((candidate) => candidate.url === url);
    if (relay === undefined) return;
    for (const machine of this.trustedMachines(relay, this.roster(relay)))
      this.dropLink(machine.id);
    this.rosters.delete(url);
    await this.save({ ...state, relays: state.relays.filter((other) => other.url !== url) });
  }

  /** Closes the channel to a machine, if one is open. */
  dropLink(id: string) {
    const link = this.links.get(id);
    this.links.delete(id);
    void link?.then((opened) => opened.close()).catch(() => {});
  }

  private async findMachine(
    id: string,
  ): Promise<{ readonly relay: StoredRelay; readonly machine: StoredMachine }> {
    const find = async () => {
      for (const relay of (await this.ready()).relays) {
        const machine = this.trustedMachines(relay, this.roster(relay)).find(
          (candidate) => candidate.id === id,
        );
        if (machine !== undefined) return { relay, machine };
      }
      return null;
    };
    const found = await find();
    if (found === null) throw new LinkError("unknown", "This machine is not paired here.");
    return found;
  }

  private async link(id: string): Promise<Link> {
    const existing = this.links.get(id);
    if (existing !== undefined) {
      const link = await existing;
      if (link.mux.closed === null) {
        if (this.options.now() - link.lastHeard < STALE_AFTER_MS) return link;
        // The phone may have slept or changed networks since; find out before use.
        if (await this.alive(link)) return link;
      }
      if (this.links.get(id) === existing) this.links.delete(id);
      return await this.link(id);
    }
    const opening = this.findMachine(id).then(({ relay, machine }) =>
      this.connect(relay, machine, null),
    );
    this.links.set(id, opening);
    opening.catch(() => {
      if (this.links.get(id) === opening) this.links.delete(id);
    });
    return await opening;
  }

  /**
   * Call when the app returns to the foreground. The system may have cut its connections without
   * a word; a dead one closes here, so what used it reconnects now instead of at the next ping.
   */
  wake(): void {
    for (const opening of this.links.values()) {
      void opening
        .then((link) => {
          if (link.mux.closed === null && this.options.now() - link.lastHeard >= STALE_AFTER_MS) {
            void this.alive(link, WAKE_TIMEOUT_MS);
          }
        })
        .catch(() => {});
    }
  }

  private async alive(link: Link, timeout = PING_TIMEOUT_MS): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answered = await Promise.race([
      link.mux.ping().then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeout);
      }),
    ]);
    clearTimeout(timer);
    if (!answered) link.close();
    return answered;
  }

  private async connect(
    relay: StoredRelay,
    machine: StoredMachine,
    pairing: { readonly secret: string; readonly name: string } | null,
  ): Promise<Link> {
    const state = await this.ready();
    const api = this.api(relay);
    const hello: Hello = {
      v: 1,
      name: pairing?.name ?? "",
      signKey: toBase64(ed25519.getPublicKey(fromBase64(state.signKey))),
      ...(pairing === null ? {} : { secret: pairing.secret }),
      length: this.roster(relay).length,
    };
    const handshake = new Initiator({
      staticPriv: fromBase64(state.key),
      remoteStatic: fromBase64(machine.key),
      prologue: prologue(machine.id),
    });
    const Socket = this.options.WebSocket;
    const socket = new Socket(
      api.socketUrl(`/v1/connect?machine=${encodeURIComponent(machine.id)}`),
      api.socketProtocols(),
    );
    socket.binaryType = "arraybuffer";
    return await new Promise<Link>((resolve, reject) => {
      let link: Link | null = null;
      let pinger: ReturnType<typeof setInterval> | undefined;
      let idleSince: number | null = null;
      const fail = (error: LinkError) => {
        clearTimeout(timer);
        clearInterval(pinger);
        if (link === null) reject(error);
        else link.mux.close(error);
        try {
          socket.close();
        } catch {
          // Already closed.
        }
      };
      const timer = setTimeout(
        () => fail(new LinkError("timeout", `${machine.name} didn't answer.`)),
        HANDSHAKE_TIMEOUT_MS,
      );
      socket.addEventListener("open", () => {
        try {
          socket.send(
            handshake.writeMessage1(utf8(JSON.stringify(hello))) as Uint8Array<ArrayBuffer>,
          );
        } catch (error) {
          fail(new LinkError("handshake", String(error)));
        }
      });
      socket.addEventListener("error", () => fail(closeError(0, "")));
      socket.addEventListener("close", (event) => fail(closeError(event.code, event.reason)));
      socket.addEventListener("message", (event) => {
        const message = new Uint8Array(event.data as ArrayBuffer);
        if (link !== null) {
          link.lastHeard = this.options.now();
          link.mux.receive(message);
          return;
        }
        try {
          const { session, payload } = handshake.readMessage2(message);
          const welcome = JSON.parse(text(payload)) as Welcome;
          if (!welcome.ok) {
            fail(new LinkError(welcome.code, welcome.reason));
            return;
          }
          clearTimeout(timer);
          const opened: Link = {
            mux: new Mux(session, {
              send: (sealed) => socket.send(sealed as Uint8Array<ArrayBuffer>),
              onClosed: fail,
            }),
            close: () => fail(new LinkError("closed", "The connection was closed.")),
            lastHeard: this.options.now(),
          };
          link = opened;
          pinger = setInterval(() => {
            if (opened.mux.size > 0) {
              idleSince = null;
              void this.alive(opened);
              return;
            }
            idleSince ??= this.options.now();
            if (this.options.now() - idleSince > IDLE_CLOSE_MS) opened.close();
          }, PING_EVERY_MS);
          void this.adoptHead(relay.url, welcome.head).catch(() => {});
          resolve(opened);
        } catch {
          // Someone other than the machine answered, or the relay changed a message.
          fail(new LinkError("handshake", `Could not verify that this is ${machine.name}.`));
        }
      });
    });
  }

  /** A device not yet on a list learns which list is real from the machine it paired with. */
  private async adoptHead(url: string, head: RosterHead | null) {
    const relay = await this.relay(url);
    if (head === null || head.length === 0) return;
    if (relay.head === null && relay.entries.length === 0) {
      await this.updateRelay(url, (current) => ({ ...current, head }));
    } else if (head.length > this.roster(relay).length) {
      await this.syncRoster(url);
    }
  }

  /** `fetch` for every address: machines go through their relay, the rest straight out. */
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const machine = machineIdFromUrl(url);
    if (machine === null) {
      const direct = this.options.fetch;
      return await direct(input, init);
    }
    return await this.tunnel(machine, url, input, init);
  };

  private async tunnel(
    machine: string,
    url: string,
    input: Parameters<typeof globalThis.fetch>[0],
    init: RequestInit | undefined,
  ): Promise<Response> {
    const request = typeof input === "object" && "headers" in input ? input : null;
    const signal = init?.signal ?? request?.signal ?? null;
    const aborted = () =>
      signal?.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error("The request was aborted."), { name: "AbortError" });
    if (signal?.aborted) throw aborted();
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? request?.headers ?? undefined);
    const body = await requestBody(
      init?.body ?? (method === "GET" ? null : request?.body),
      headers,
    );
    const target = new URL(url);
    let stream: MuxStream;
    try {
      const link = await this.link(machine);
      if (signal?.aborted) throw aborted();
      const list: Array<[string, string]> = [];
      headers.forEach((value, name) => list.push([name, value]));
      stream = link.mux.openHttp({
        method,
        path: `${target.pathname}${target.search}`,
        headers: list,
      });
    } catch (error) {
      if (signal?.aborted) throw aborted();
      throw networkError(error);
    }
    const onAbort = () => stream.reset("aborted");
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => signal?.removeEventListener("abort", onAbort);
    void sendBody(stream, body);
    try {
      const head = await stream.head;
      const empty = method === "HEAD" || head.status === 204 || head.status === 304;
      const readable = empty
        ? null
        : new ReadableStream<Uint8Array>(
            {
              pull: async (controller) => {
                try {
                  const chunk = await stream.read();
                  if (chunk !== null) {
                    controller.enqueue(chunk.bytes);
                    return;
                  }
                  done();
                  controller.close();
                } catch (error) {
                  done();
                  controller.error(signal?.aborted ? aborted() : networkError(error));
                }
              },
              cancel: () => {
                done();
                stream.reset("cancelled");
              },
            },
            { highWaterMark: 0 },
          );
      if (empty) {
        void stream.read().then(done, done);
      }
      return (this.options.makeResponse ?? defaultMakeResponse)(readable, {
        status: head.status,
        headers: head.headers,
        url,
      });
    } catch (error) {
      done();
      throw signal?.aborted ? aborted() : networkError(error);
    }
  }

  /** Opens a socket to any address, through the relay when it names a machine. */
  openSocket(url: string, protocols?: string | Array<string>): WebSocket {
    const machine = machineIdFromUrl(url);
    if (machine === null) {
      const Socket = this.options.WebSocket;
      return new Socket(url, protocols);
    }
    return new TunnelSocket(
      url,
      this.link(machine).then((link) => {
        const target = new URL(url);
        return link.mux.openWs({
          path: `${target.pathname}${target.search}`,
          headers: [],
          protocols: protocols === undefined ? [] : [protocols].flat(),
        });
      }),
    ) as unknown as WebSocket;
  }
}

/** `fetch` rejects with a TypeError when there is no answer, and callers check for that. */
const networkError = (error: unknown): TypeError =>
  Object.assign(new TypeError(error instanceof Error ? error.message : String(error)), {
    cause: error,
  });

async function requestBody(
  body: RequestInit["body"],
  headers: Headers,
): Promise<Uint8Array | ReadableStream<Uint8Array> | null> {
  if (body === null || body === undefined) return null;
  const setType = (type: string) => {
    if (!headers.has("content-type")) headers.set("content-type", type);
  };
  if (typeof body === "string") {
    setType("text/plain;charset=UTF-8");
    return utf8(body);
  }
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    setType("application/x-www-form-urlencoded;charset=UTF-8");
    return utf8(body.toString());
  }
  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
    return body as ReadableStream<Uint8Array>;
  }
  // Blob and FormData: let the platform encode them.
  const encoded = new Response(body);
  const type = encoded.headers.get("content-type");
  if (type !== null) setType(type);
  return new Uint8Array(await encoded.arrayBuffer());
}

async function sendBody(stream: MuxStream, body: Uint8Array | ReadableStream<Uint8Array> | null) {
  try {
    if (body instanceof Uint8Array) {
      if (body.length > 0) await stream.write(body);
    } else if (body !== null) {
      const reader = body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await stream.write(value);
      }
    }
    await stream.end();
  } catch {
    stream.reset("the request body failed");
  }
}

type Listener = ((event: never) => void) | { readonly handleEvent: (event: never) => void };

/** The parts of `WebSocket` the app uses, over one stream. */
class TunnelSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readonly url: string;
  readonly extensions = "";
  binaryType: "blob" | "arraybuffer" = "blob";
  protocol = "";
  readyState = 0;
  bufferedAmount = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  private stream: MuxStream | null = null;
  private readonly listeners = new Map<string, Map<Listener, boolean>>();

  constructor(url: string, stream: Promise<MuxStream>) {
    this.url = url;
    void this.run(stream);
  }

  addEventListener(
    type: string,
    listener: Listener | null,
    options?: boolean | { readonly once?: boolean },
  ) {
    if (listener === null) return;
    const listeners = this.listeners.get(type) ?? new Map<Listener, boolean>();
    if (!listeners.has(listener)) {
      listeners.set(listener, typeof options === "object" && options.once === true);
    }
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener | null) {
    if (listener !== null) this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(): boolean {
    return true;
  }

  private emit(type: "open" | "message" | "error" | "close", fields: object = {}) {
    const event = { type, target: this, currentTarget: this, ...fields };
    this[`on${type}`]?.(event);
    const listeners = this.listeners.get(type);
    for (const [listener, once] of Array.from(listeners ?? [])) {
      if (once) listeners?.delete(listener);
      if (typeof listener === "function") listener.call(this as never, event as never);
      else listener.handleEvent(event as never);
    }
  }

  private async run(opening: Promise<MuxStream>) {
    let close: CloseInfo = { code: 1006, reason: "" };
    let clean = false;
    try {
      const stream = await opening;
      if (this.readyState !== 0) {
        stream.reset("closed before it opened");
        throw new LinkError("closed", "closed before it opened");
      }
      this.stream = stream;
      const head = await stream.head;
      if (head.status !== 101) {
        throw new LinkError("refused", `the machine answered ${head.status}`);
      }
      if (this.readyState === 0) {
        this.protocol = head.protocol ?? "";
        this.readyState = 1;
        this.emit("open");
      }
      let parts: Array<Uint8Array> = [];
      for (;;) {
        const chunk = await stream.read();
        if (chunk === null) break;
        parts.push(chunk.bytes);
        if ((chunk.flags & FLAG_FINAL) === 0) continue;
        const bytes = parts.length === 1 ? parts[0]! : join(parts);
        parts = [];
        if (this.readyState !== 1) continue;
        const data =
          (chunk.flags & FLAG_TEXT) !== 0
            ? text(bytes)
            : this.binaryType === "blob"
              ? new Blob([bytes as Uint8Array<ArrayBuffer>])
              : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        this.emit("message", { data });
      }
      close = stream.closeInfo ?? { code: 1005, reason: "" };
      clean = true;
      void stream.end(close);
    } catch (error) {
      close = { code: 1006, reason: error instanceof Error ? error.message : "" };
      this.readyState = 3;
      this.emit("error", { message: close.reason, error });
    }
    this.readyState = 3;
    this.emit("close", { ...close, wasClean: clean });
  }

  send(data: string | ArrayBuffer | ArrayBufferView | Blob) {
    if (this.readyState === 0) throw new Error("WebSocket is not open yet.");
    const stream = this.stream;
    if (this.readyState !== 1 || stream === null) return;
    if (typeof Blob !== "undefined" && data instanceof Blob) {
      throw new TypeError("Send an ArrayBuffer instead of a Blob.");
    }
    const flags = typeof data === "string" ? FLAG_TEXT | FLAG_FINAL : FLAG_FINAL;
    // Copied because the caller may reuse its buffer once `send` returns.
    const bytes =
      typeof data === "string"
        ? utf8(data)
        : data instanceof ArrayBuffer
          ? new Uint8Array(data.slice(0))
          : new Uint8Array((data as ArrayBufferView).buffer).slice(
              (data as ArrayBufferView).byteOffset,
              (data as ArrayBufferView).byteOffset + (data as ArrayBufferView).byteLength,
            );
    this.bufferedAmount += bytes.length;
    const sent = () => {
      this.bufferedAmount -= bytes.length;
    };
    void stream.write(bytes, flags).then(sent, sent);
  }

  close(code = 1000, reason = "") {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    const stream = this.stream;
    if (stream === null) return;
    void stream.end({ code, reason });
    // A machine that never answers must not keep the socket half closed.
    setTimeout(() => {
      if (this.readyState !== 3) stream.reset("close timed out");
    }, 5_000);
  }
}

function join(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let size = 0;
  for (const part of parts) size += part.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
