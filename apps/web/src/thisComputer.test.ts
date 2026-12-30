import { BearerConnectionTarget, PrimaryConnectionTarget } from "@maevis/client-runtime/connection";
import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { runsOnThisComputer } from "./thisComputer";

const environmentId = EnvironmentId.make("environment-1");
const primary = (httpBaseUrl: string) =>
  new PrimaryConnectionTarget({
    environmentId,
    label: "sol",
    httpBaseUrl,
    wsBaseUrl: httpBaseUrl.replace("http", "ws"),
  });
const saved = new BearerConnectionTarget({ environmentId, label: "sol", connectionId: "saved" });

describe("runsOnThisComputer", () => {
  it.each([
    ["a loopback server in a browser", primary("http://127.0.0.1:8000"), false, null, true],
    ["another origin in a browser", primary("https://sol.example.com"), false, null, false],
    ["the desktop app's WSL2 address", primary("http://172.20.1.2:3773"), true, null, true],
    ["a saved computer", saved, true, null, false],
    ["the service sharing the app's home", saved, true, environmentId, true],
  ] as const)("%s", (_case, target, isDesktopRenderer, hostEnvironmentId, expected) => {
    expect(runsOnThisComputer({ target, isDesktopRenderer, hostEnvironmentId })).toBe(expected);
  });
});
