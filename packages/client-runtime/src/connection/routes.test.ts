import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { mSource } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import { BearerConnectionTarget } from "./model.ts";
import {
  connectionRouteLabelText,
  isDirectUploadConnection,
  isSavableAddress,
  relayAddress,
  upsertRoute,
} from "./routes.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");

function direct(id: string, httpBaseUrl: string): ConnectionRoute {
  return {
    target: new BearerConnectionTarget({
      environmentId: ENVIRONMENT_ID,
      label: "Desk",
      connectionId: id,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: id,
        environmentId: ENVIRONMENT_ID,
        label: "Desk",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}

const LOCAL = direct("local", "http://127.0.0.1:3773/");
const RELAY = direct("relay", "https://desk.machine.invalid/");

describe("connection routes", () => {
  it("lets a client save addresses on this computer and on a relay only", () => {
    expect(isSavableAddress("http://localhost:3773")).toBe(true);
    expect(isSavableAddress("http://[::1]:3773")).toBe(true);
    expect(isSavableAddress("https://desk.machine.invalid/")).toBe(true);
    expect(isSavableAddress("http://192.168.1.10:3773/")).toBe(false);
    expect(isSavableAddress("https://desk.example.com/")).toBe(false);
    expect(isSavableAddress("not a url")).toBe(false);
  });

  it("names the relay address other machines can use", () => {
    const entry: ConnectionCatalogEntry = { ...LOCAL, alternateRoutes: [RELAY], enabled: true };
    expect(relayAddress(entry)).toBe("https://desk.machine.invalid/");
    expect(relayAddress({ ...LOCAL, enabled: true })).toBeNull();
  });

  it("takes large uploads everywhere but over a relay", () => {
    expect(isDirectUploadConnection({ httpBaseUrl: "http://127.0.0.1:3773/" })).toBe(true);
    // A WSL backend whose loopback is not forwarded.
    expect(isDirectUploadConnection({ httpBaseUrl: "http://172.20.0.2:3773/" })).toBe(true);
    expect(isDirectUploadConnection({ httpBaseUrl: "https://desk.machine.invalid/" })).toBe(false);
    expect(isDirectUploadConnection(null)).toBe(false);
  });

  it("translates a route's label", () => {
    const resolve: M = (encodedMsg, options) => {
      const english = mSource(encodedMsg, options);
      return `[${english}]` as typeof english;
    };
    expect(connectionRouteLabelText(LOCAL, resolve)).toBe("[This computer]");
    expect(connectionRouteLabelText(RELAY, resolve)).toBe("[Relay]");
  });

  it("tries this computer before the relay, and the newest of a kind first", () => {
    expect(upsertRoute([RELAY], LOCAL)).toEqual([LOCAL, RELAY]);
    expect(upsertRoute([LOCAL], RELAY)).toEqual([LOCAL, RELAY]);
    const newer = direct("relay-2", "https://desk-2.machine.invalid/");
    expect(upsertRoute([LOCAL, RELAY], newer)).toEqual([LOCAL, newer, RELAY]);
    const renamed = direct("local-2", "http://127.0.0.1:3773");
    expect(upsertRoute([LOCAL, RELAY], renamed)).toEqual([renamed, RELAY]);
  });
});
