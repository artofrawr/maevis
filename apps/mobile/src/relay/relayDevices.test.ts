import type { DeviceView, RelayView } from "@maevis/relay-link";
import { expect, it } from "vite-plus/test";

import { newlyWaitingDevices } from "./relayDevices";

const device = (name: string, approved: boolean): DeviceView => ({
  id: name,
  name,
  key: `key-${name}`,
  signKey: "sign",
  code: "1234",
  approved,
  current: false,
  lastSeen: 0,
});
const view = (approved: boolean, devices: ReadonlyArray<DeviceView>): RelayView => ({
  url: "https://relay.example.com",
  machines: [],
  devices,
  approved,
  problem: null,
});

it("announces a waiting device once, and only where this phone can approve it", () => {
  const announced = new Set<string>();
  const waiting = [device("laptop", false), device("tablet", true)];
  expect(newlyWaitingDevices([view(false, waiting)], announced)).toEqual([]);
  expect(newlyWaitingDevices([view(true, waiting)], announced)).toEqual([waiting[0]]);
  expect(newlyWaitingDevices([view(true, waiting)], announced)).toEqual([]);
});
