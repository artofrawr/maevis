import { ed25519 } from "@noble/curves/ed25519";
import { expect, it } from "vite-plus/test";

import { random, toBase64 } from "./bytes.ts";
import {
  deviceCode,
  emptyRoster,
  extendRoster,
  readRoster,
  type Roster,
  type RosterAction,
  type RosterEntry,
  rosterHead,
  signEntry,
} from "./roster.ts";

const device = (name: string) => {
  const sign = random(32);
  const action: Extract<RosterAction, { type: "add-device" }> = {
    type: "add-device",
    key: toBase64(random(32)),
    signKey: toBase64(ed25519.getPublicKey(sign)),
    name,
  };
  return { sign, action };
};
const add = (roster: Roster, action: RosterAction, by: Uint8Array) =>
  extendRoster(roster, [signEntry(roster, action, by, 1)]);

const phone = device("phone");
const laptop = device("laptop");
const thief = device("thief");
const machine: RosterAction = {
  type: "add-machine",
  id: "m1",
  key: toBase64(random(32)),
  name: "mac",
};
const one = add(emptyRoster, phone.action, phone.sign);
const two = add(one, laptop.action, phone.sign);

it("builds a list that reads back the same", () => {
  const three = add(two, machine, laptop.sign);
  const read = readRoster(three.entries, rosterHead(two));
  expect([...read.devices.values()].map((entry) => entry.name)).toEqual(["phone", "laptop"]);
  expect(read.machines.get("m1")?.name).toBe("mac");
});

it("refuses entries signed by anyone not on the list", () => {
  expect(() => add(one, thief.action, thief.sign)).toThrow("not on the list");
  expect(() => add(emptyRoster, phone.action, thief.sign)).toThrow("not on the list");
  const removed = add(two, { type: "remove-device", key: laptop.action.key }, phone.sign);
  expect(() => add(removed, machine, laptop.sign)).toThrow("not on the list");
});

it("refuses a changed, shortened, reordered or replaced list", () => {
  const entries = add(two, { type: "remove-device", key: laptop.action.key }, phone.sign).entries;
  const pinned = rosterHead(readRoster(entries, null));
  expect(() => readRoster(entries.slice(0, 2), pinned)).toThrow("backwards");
  expect(() => readRoster([entries[1], entries[0], entries[2]], null)).toThrow();
  const renamed: RosterEntry = {
    ...entries[1]!,
    body: Buffer.from(
      Buffer.from(entries[1]!.body, "base64").toString().replace("laptop", "laptoq"),
    ).toString("base64"),
  };
  expect(() => readRoster([entries[0], renamed], null)).toThrow("bad signature");
  const other = add(emptyRoster, thief.action, thief.sign);
  expect(() => readRoster(other.entries, pinned)).toThrow("different device list");
  const fork = add(add(two, machine, phone.sign), { type: "remove-machine", id: "m1" }, phone.sign);
  expect(() => readRoster(fork.entries, pinned)).toThrow("rewritten");
});

it("refuses malformed entries and keeps one device", () => {
  for (const bad of [null, {}, { body: "!", sig: "" }, { body: "e30=", sig: "AA==" }]) {
    expect(() => extendRoster(one, [bad])).toThrow();
  }
  expect(() => add(one, { type: "remove-device", key: phone.action.key }, phone.sign)).toThrow(
    "last device",
  );
  expect(() => add(one, phone.action, phone.sign)).toThrow("already");
});

it("gives each pair of keys its own code", () => {
  const code = deviceCode(phone.action.key, phone.action.signKey);
  expect(code).toMatch(/^[0-9a-z]{4}(-[0-9a-z]{4}){3}$/);
  expect(deviceCode(phone.action.key, laptop.action.signKey)).not.toBe(code);
});
