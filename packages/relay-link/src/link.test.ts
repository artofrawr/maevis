// oxlint-disable maevis/no-polling-loop-in-tests, maevis/no-real-time-wait-in-tests, maevis/no-test-timeout-or-unreasoned-skip, effecttsgo/global-timers, effecttsgo/global-fetch, effecttsgo/node-builtin-import -- The relay is a real process and the sockets are real; there is no event for "the other side noticed". A cold Go cache needs longer than the default timeout.
// Runs the real Go relay with real machines and devices; the hostile cases sit
// between them and the relay.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vite-plus/test";

import { RelayClient, type RelayState } from "./client.ts";
import { enrollMachine, type HostState, peerState, RelayHost } from "./host.ts";
import { FLAG_FINAL } from "./mux.ts";
import { type JoinLink, machineOrigin, readJoinLink, readPairingLink } from "./pairing.ts";

const OWNER = "mvo_test-owner-token";
const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "relay-link-"));
const root = NodePath.join(import.meta.dirname, "../../..");
let url = "";
const cleanups: Array<() => void> = [];

const until = async (ok: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; i < 400; i++) {
    if (await ok()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out: ${what}`);
};

const bin = NodePath.join(dir, "maevis-relay");

beforeAll(() => {
  NodeChildProcess.execFileSync("go", ["build", "-o", bin, "./cmd/maevis-relay"], { cwd: root });
}, 180_000);

// Each test gets its own relay, because a relay has one owner and one device list.
beforeEach(async () => {
  const port = await new Promise<number>((resolve) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(port));
    });
  });
  const data = NodeFS.mkdtempSync(NodePath.join(dir, "data-"));
  const relay = NodeChildProcess.spawn(
    bin,
    ["serve", "--addr", `127.0.0.1:${port}`, "--data", data],
    { env: { ...process.env, MAEVIS_RELAY_OWNER_TOKEN: OWNER }, stdio: "ignore" },
  );
  cleanups.push(() => relay.kill());
  url = `http://127.0.0.1:${port}`;
  await until(
    () =>
      fetch(`${url}/healthz`).then(
        (response) => response.ok,
        () => false,
      ),
    "relay start",
  );
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

afterAll(() => NodeFS.rmSync(dir, { recursive: true, force: true }));

const machine = async (
  name: string,
  previous: HostState | null = null,
  access: string | JoinLink = OWNER,
) => {
  const box = {
    state: await enrollMachine({ relayUrl: url, access, name, previous, fetch }),
    aborted: 0,
  };
  const host = new RelayHost({
    state: box.state,
    save: async (state) => {
      box.state = state;
    },
    fetch,
    WebSocket,
    now: Date.now,
    handlers: {
      onHttp: async (open, stream, device) => {
        stream.onFail = () => {
          box.aborted++;
        };
        if (open.path === "/hang") return;
        if (open.path === "/big") {
          stream.sendHead({ status: 200, headers: [] });
          for (let i = 0; i < 80; i++) {
            await stream.write(new Uint8Array(100_000).fill(i)).catch(() => {});
          }
          await stream.end();
          return;
        }
        let size = 0;
        for (let chunk = await stream.read(); chunk !== null; chunk = await stream.read()) {
          size += chunk.bytes.length;
        }
        const body = JSON.stringify({
          ...open,
          size,
          device: device.name,
          machine: name,
          fromMachine: device.machine === true,
        });
        stream.sendHead({ status: 201, headers: [["x-test", "yes"]] });
        await stream.write(new TextEncoder().encode(body));
        await stream.end();
      },
      onWs: async (open, stream) => {
        stream.sendHead({ status: 101, headers: [], protocol: open.protocols[0] ?? "" });
        try {
          for (let chunk = await stream.read(); chunk !== null; chunk = await stream.read()) {
            await stream.write(chunk.bytes, chunk.flags);
          }
          await stream.end(stream.closeInfo);
        } catch {
          // The device's connection ended first.
        }
      },
    },
  });
  host.start();
  cleanups.push(() => host.stop());
  await until(() => host.current.connected, `${name} online`);
  return { host, box };
};

const device = (over: Partial<ConstructorParameters<typeof RelayClient>[0]> = {}) => {
  const box: { state: RelayState | null } = { state: null };
  const client = new RelayClient({
    store: {
      load: async () => box.state,
      save: async (state) => {
        box.state = structuredClone(state) as RelayState;
      },
    },
    fetch,
    WebSocket,
    now: Date.now,
    ...over,
  });
  cleanups.push(() => void client.forgetRelay(url));
  return { client, box };
};

const pair = async (client: RelayClient, host: RelayHost, name: string) =>
  await client.pair(readPairingLink((await host.createPairingLink()).url)!, name);

it("carries requests, uploads, downloads and sockets", async () => {
  const mac = await machine("mac");
  const { client } = device();
  const { id } = await pair(client, mac.host, "phone");
  const origin = machineOrigin(id);

  const response = await client.fetch(`${origin}/hello?x=1`, {
    method: "POST",
    body: new Uint8Array(3_000_000),
    headers: { authorization: "Bearer t" },
  });
  expect(response.status).toBe(201);
  expect(response.headers.get("x-test")).toBe("yes");
  expect(await response.json()).toMatchObject({
    method: "POST",
    path: "/hello?x=1",
    size: 3_000_000,
    device: "phone",
    headers: [["authorization", "Bearer t"]],
  });

  // A download nobody reads must not hold up other requests.
  const big = await client.fetch(`${origin}/big`);
  expect((await client.fetch(`${origin}/small`)).status).toBe(201);
  const bytes = new Uint8Array(await big.arrayBuffer());
  expect(bytes.length).toBe(8_000_000);
  expect(bytes.every((byte, i) => byte === Math.floor(i / 100_000))).toBe(true);

  const abort = new AbortController();
  const hanging = client.fetch(`${origin}/hang`, { signal: abort.signal });
  setTimeout(() => abort.abort(), 50);
  await expect(hanging).rejects.toThrow(/abort/i);
  await until(() => mac.box.aborted === 1, "machine hears about the abort");

  const socket = client.openSocket(`${origin.replace("https", "wss")}/ws`, "test.v1");
  socket.binaryType = "arraybuffer";
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  expect(socket.protocol).toBe("test.v1");
  const received: Array<unknown> = [];
  socket.addEventListener("message", (event) => received.push(event.data));
  socket.send("héllo");
  socket.send("");
  socket.send(new Uint8Array(200_000).fill(7));
  await until(() => received.length === 3, "echoes");
  expect(received.slice(0, 2)).toEqual(["héllo", ""]);
  expect(new Uint8Array(received[2] as ArrayBuffer)).toEqual(new Uint8Array(200_000).fill(7));
  const closed = new Promise<CloseEvent>((resolve) => socket.addEventListener("close", resolve));
  socket.close(4000, "bye");
  expect(await closed).toMatchObject({ code: 4000, reason: "bye", wasClean: true });
  expect(FLAG_FINAL).toBe(2);
});

it("lets an approved device use every machine, and a removed one none", async () => {
  const mac = await machine("mac");
  const linux = await machine("linux");
  const phone = device();
  const first = await pair(phone.client, mac.host, "phone");
  const second = await pair(phone.client, linux.host, "phone");

  const laptop = device();
  await pair(laptop.client, mac.host, "laptop");
  // Paired with one machine only, so it reaches just that one.
  expect((await laptop.client.overview())[0]).toMatchObject({
    approved: false,
    machines: [{ id: first.id }],
  });
  expect((await laptop.client.fetch(`${machineOrigin(first.id)}/`)).status).toBe(201);
  await expect(laptop.client.fetch(`${machineOrigin(second.id)}/`)).rejects.toThrow("not paired");

  const pending = (await phone.client.overview())[0]!.devices.find((entry) => !entry.approved)!;
  expect(pending.name).toBe("laptop");
  await phone.client.approve(url, pending);
  const view = (await laptop.client.overview())[0]!;
  expect(view.approved).toBe(true);
  expect(view.machines.map((entry) => entry.name)).toEqual(
    expect.arrayContaining(["mac", "linux"]),
  );
  const answer = await laptop.client.fetch(`${machineOrigin(second.id)}/`);
  expect(await answer.json()).toMatchObject({ device: "laptop", machine: "linux" });

  await phone.client.removeDevice(url, pending);
  await until(
    () => !linux.host.devices().some((entry) => entry.key === pending.key),
    "linux hears about the removal",
  );
  for (const id of [first.id, second.id]) {
    await expect(laptop.client.fetch(`${machineOrigin(id)}/`)).rejects.toThrow();
  }
  // Paired on the mac too, which the removal must also have ended.
  expect(mac.host.devices().map((entry) => entry.name)).toEqual(["phone"]);
});

it("takes a removed machine off every device, even one that paired with it", async () => {
  const mac = await machine("mac");
  const linux = await machine("linux");
  const phone = device();
  await pair(phone.client, mac.host, "phone");
  const { id } = await pair(phone.client, linux.host, "phone");
  const laptop = device();
  await pair(laptop.client, linux.host, "laptop");
  const pending = (await phone.client.overview())[0]!.devices.find((entry) => !entry.approved)!;
  await phone.client.approve(url, pending);
  expect((await laptop.client.overview())[0]!.machines).toHaveLength(2);

  linux.host.stop();
  await phone.client.removeMachine(url, id);
  for (const { client } of [phone, laptop]) {
    expect((await client.overview())[0]!.machines.map((entry) => entry.name)).toEqual(["mac"]);
  }

  const back = await machine("linux", linux.box.state);
  await pair(phone.client, back.host, "phone");
  expect((await laptop.client.overview())[0]!.machines).toHaveLength(2);
});

it("refuses a used pairing secret, and a device the relay vouches for", async () => {
  const mac = await machine("mac");
  const link = readPairingLink((await mac.host.createPairingLink()).url)!;
  await device().client.pair(link, "phone");
  const fresh = readPairingLink((await mac.host.createPairingLink()).url)!;
  // The relay can admit anyone to itself; the machine must still say no.
  await expect(device().client.pair({ ...fresh, secret: link.secret }, "thief")).rejects.toThrow(
    "used or has expired",
  );
  await expect(device().client.pair({ ...fresh, secret: "guess" }, "thief")).rejects.toThrow();
});

it("notices a relay that swaps machines, changes bytes or hides a removal", async () => {
  const mac = await machine("mac");
  const other = await machine("other");
  // Connects to a different machine than asked.
  const swapped = device({
    WebSocket: class extends WebSocket {
      constructor(target: string | URL, protocols?: string | Array<string>) {
        super(
          String(target).replace(/machine=.*/, `machine=${other.box.state.machineId}`),
          protocols,
        );
      }
    },
  });
  await expect(pair(swapped.client, mac.host, "phone")).rejects.toThrow();

  // Flips a bit in every message after the handshake.
  let armed = false;
  const tampered = device({
    WebSocket: class extends WebSocket {
      override send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
        const bytes = (data as Uint8Array).slice();
        if (armed) bytes[0]! ^= 1;
        super.send(bytes);
      }
    } as typeof WebSocket,
  });
  const { id } = await pair(tampered.client, mac.host, "phone");
  armed = true;
  await expect(tampered.client.fetch(`${machineOrigin(id)}/`)).rejects.toThrow();
  armed = false;
  expect((await tampered.client.fetch(`${machineOrigin(id)}/`)).status).toBe(201);

  // Serves a list without its newest entries.
  const real = tampered.box.state!;
  const stale: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (!String(input).endsWith("/v1/roster") || init?.method !== "GET") return response;
    const { entries } = (await response.json()) as { entries: Array<unknown> };
    return Response.json({ entries: entries.slice(0, -1) });
  };
  const deceived = device({
    fetch: stale,
    store: { load: async () => real, save: async () => {} },
  });
  expect((await deceived.client.overview())[0]!.problem).toContain("backwards");
});

it("ends the pairing of a device that was removed without ever being approved", async () => {
  const mac = await machine("mac");
  const phone = device();
  await pair(phone.client, mac.host, "phone");
  const guest = device();
  const { id } = await pair(guest.client, mac.host, "guest");
  const [entry] = (await phone.client.overview())[0]!.devices.filter((other) => !other.approved);
  // A link the guest may have copied before it was removed.
  const kept = readPairingLink((await mac.host.createPairingLink()).url)!;
  await phone.client.removeDevice(url, entry!);
  await until(() => mac.host.devices().length === 1, "the machine drops the pairing");
  await expect(guest.client.fetch(`${machineOrigin(id)}/`)).rejects.toThrow();
  const { invite } = readPairingLink((await mac.host.createPairingLink()).url)!;
  await expect(guest.client.pair({ ...kept, invite }, "guest")).rejects.toThrow(
    "used or has expired",
  );
});

it("ends a pairing whose approval and removal it slept through", async () => {
  const mac = await machine("mac");
  const phone = device();
  await pair(phone.client, mac.host, "phone");
  const guest = device();
  await pair(guest.client, mac.host, "guest");
  const [entry] = (await phone.client.overview())[0]!.devices.filter((other) => !other.approved);
  mac.host.stop();
  await phone.client.approve(url, entry!);
  await phone.client.removeDevice(url, entry!);
  expect(mac.host.devices()).toHaveLength(2);
  mac.host.start();
  await until(() => mac.host.devices().length === 1, "the machine catches up");
  expect(mac.box.state.paired.map((other) => other.name)).toEqual(["phone"]);
});

it("lets a device that lost its relay token back in with its own key only", async () => {
  const mac = await machine("mac");
  const phone = device();
  const { id } = await pair(phone.client, mac.host, "phone");
  const { relays, ...keys } = phone.box.state!;
  const forgetful = {
    ...keys,
    relays: relays.map((relay) => ({ ...relay, token: "" })),
  } as RelayState;
  const back = device({ store: { load: async () => forgetful, save: async () => {} } });
  await pair(back.client, mac.host, "phone");
  expect((await back.client.fetch(`${machineOrigin(id)}/`)).status).toBe(201);
  const thief = { ...forgetful, signKey: Buffer.alloc(32, 7).toString("base64") };
  const other = device({ store: { load: async () => thief, save: async () => {} } });
  await expect(pair(other.client, mac.host, "phone")).rejects.toThrow("already known");
});

it("tells a machine about a removal even when the relay won't", async () => {
  const mac = await machine("mac");
  const phone = device();
  await pair(phone.client, mac.host, "phone");
  const laptop = device();
  const { id } = await pair(laptop.client, mac.host, "laptop");
  const pending = (await phone.client.overview())[0]!.devices.find((entry) => !entry.approved)!;
  await phone.client.approve(url, pending);
  await until(() => mac.host.devices().every((entry) => entry.source === "list"), "approval");
  // This machine never hears from the relay about lists again.
  Object.assign(mac.host, { refresh: () => Promise.resolve() });
  expect((await phone.client.fetch(`${machineOrigin(id)}/`)).status).toBe(201);
  await phone.client.removeDevice(url, pending);
  await until(() => mac.host.devices().length === 1, "removal reached the machine directly");
});

it("reconnects after the machine goes away and comes back", async () => {
  const mac = await machine("mac");
  const phone = device();
  const { id } = await pair(phone.client, mac.host, "phone");
  mac.host.stop();
  await expect(phone.client.fetch(`${machineOrigin(id)}/`)).rejects.toThrow();
  expect((await phone.client.overview())[0]!.machines[0]).toMatchObject({ online: false });
  mac.host.start();
  await until(
    () =>
      phone.client.fetch(`${machineOrigin(id)}/`).then(
        (response) => response.status === 201,
        () => false,
      ),
    "reachable again",
  );
  // Both sides restart from what they stored.
  mac.host.stop();
  const again = await machine("mac", mac.box.state);
  expect(again.box.state.machineId).toBe(id);
  const restarted = device({ store: { load: async () => phone.box.state, save: async () => {} } });
  expect((await restarted.client.fetch(`${machineOrigin(id)}/`)).status).toBe(201);
});

it("drops a connection that died while the app was asleep, once the app wakes", async () => {
  const mac = await machine("mac");
  let cut = false;
  let clock = 1_790_000_000_000;
  const phone = device({
    now: () => clock,
    // The system stops delivering without closing the socket.
    WebSocket: class extends WebSocket {
      override addEventListener(type: string, listener: unknown) {
        const deliver = listener as (event: Event) => void;
        super.addEventListener(type, (event: Event) => {
          if (!cut) deliver(event);
        });
      }
    } as typeof WebSocket,
  });
  const { id } = await pair(phone.client, mac.host, "phone");
  const socket = phone.client.openSocket(`${machineOrigin(id).replace("https", "wss")}/ws`);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  const closed = new Promise<CloseEvent>((resolve) => socket.addEventListener("close", resolve));

  phone.client.wake();
  cut = true;
  clock += 60_000;
  phone.client.wake();
  expect(await closed).toMatchObject({ code: 1006 });
  cut = false;
  expect((await phone.client.fetch(`${machineOrigin(id)}/`)).status).toBe(201);
}, 20_000);

it("lets machines on the device list reach each other, and no others", async () => {
  const mac = await machine("mac");
  const linux = await machine("linux");
  const peer = (from: typeof mac) =>
    device({ store: { load: async () => peerState(from.box.state), save: async () => {} } }).client;
  const phone = device();
  await pair(phone.client, mac.host, "phone");
  const { id } = await pair(phone.client, linux.host, "phone");
  const origin = machineOrigin(id);
  await until(() => peerState(mac.box.state).relays[0]!.paired.length === 1, "mac sees linux");
  await until(() => peerState(linux.box.state).relays[0]!.paired.length === 1, "linux sees mac");

  const fromMac = peer(mac);
  const answer = await fromMac.fetch(`${origin}/`, { headers: { authorization: "Bearer t" } });
  // The host is told it is a machine, so it grants nothing by itself.
  expect(await answer.json()).toMatchObject({ device: "mac", machine: "linux", fromMachine: true });

  // On the relay, but no device put it on the list.
  const stranger = await machine("stranger");
  const known = peerState(mac.box.state).relays[0]!.paired;
  const { key, relays, ...rest } = peerState(stranger.box.state);
  const forged = { ...rest, key, relays: relays.map((relay) => ({ ...relay, paired: known })) };
  const thief = device({ store: { load: async () => forged, save: async () => {} } }).client;
  await expect(thief.fetch(`${origin}/`)).rejects.toThrow("not approved");

  const { machineId } = mac.box.state;
  await phone.client.removeMachine(url, machineId);
  await until(() => peerState(linux.box.state).relays[0]!.paired.length === 0, "linux drops mac");
  await expect(fromMac.fetch(`${origin}/`)).rejects.toThrow();
  await expect(peer(mac).fetch(`${origin}/`)).rejects.toThrow();
});

it("adds a computer with a link from an approved device, and nothing else", async () => {
  const mac = await machine("mac");
  const phone = device();
  await pair(phone.client, mac.host, "phone");
  const guest = device();
  await pair(guest.client, mac.host, "guest");
  await expect(guest.client.createJoinLink(url)).rejects.toThrow("not approved");

  const link = readJoinLink(await phone.client.createJoinLink(url))!;
  // Enrolled with the owner token, but no device ever meant it.
  await machine("stranger");
  const linux = await machine("linux", null, link);
  await expect(machine("again", null, link)).rejects.toThrow("used or has expired");
  const { machineId } = linux.box.state;
  const views = (await phone.client.overview())[0]!;
  expect(views.machines.map((entry) => entry.name)).toEqual(
    expect.arrayContaining(["mac", "linux"]),
  );
  expect(views.machines).toHaveLength(2);
  // Every listed device works there at once, and an unapproved one doesn't.
  const answer = await phone.client.fetch(`${machineOrigin(machineId)}/`);
  expect(await answer.json()).toMatchObject({ device: "phone", machine: "linux" });
  expect((await guest.client.overview())[0]!.machines.map((entry) => entry.name)).toEqual(["mac"]);

  // A relay that shows the new computer another list is caught.
  const other = readJoinLink(await phone.client.createJoinLink(url))!;
  const head = { ...other.head, hash: other.head.root };
  await expect(machine("fooled", null, { ...other, head })).rejects.toThrow("rewritten");
});

it("refuses a relay that gives a new computer a listed one's place", async () => {
  const mac = await machine("mac");
  let forge = false;
  const phone = device({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (!forge || !String(input).endsWith("/v1/machines")) return response;
      const { machines } = (await response.json()) as { machines: Array<{ name: string }> };
      return Response.json({
        machines: machines
          .filter((entry) => entry.name === "linux")
          .map((entry) => ({ ...entry, id: mac.box.state.machineId })),
      });
    },
  });
  await pair(phone.client, mac.host, "phone");
  await machine("linux", null, readJoinLink(await phone.client.createJoinLink(url))!);
  forge = true;
  expect((await phone.client.overview())[0]!.problem).toContain("another machine's place");
  expect((await phone.client.fetch(`${machineOrigin(mac.box.state.machineId)}/`)).status).toBe(201);
});
