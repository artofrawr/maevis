import { EnvironmentId, ThreadId, TurnItemId } from "@maevis/contracts/baseSchemas";
import type { ServerConfig } from "@maevis/contracts/server";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { BearerConnectionProfile } from "./connection/catalog.ts";
import { BearerConnectionTarget } from "./connection/model.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import {
  linkableMachines,
  linkBlockedReason,
  linkedEnvironmentName,
  linkedEnvironmentNames,
  linkPairing,
  linkRequestAnswerInput,
  linkRequestFailureMessage,
  linkRequestTarget,
  linkRequestTargetName,
  staleLinkChoices,
} from "./linkRequest.ts";

const item = {
  id: TurnItemId.make("turn-item:link-request:1"),
  threadId: ThreadId.make("thread-1"),
};

describe("linkRequestAnswerInput", () => {
  const vps = {
    environmentId: EnvironmentId.make("environment-vps"),
    label: "VPS",
    urls: ["https://vps.machine.invalid"],
  };

  it("answers with the machine picked at its relay address, and with nothing when it has none", () => {
    expect(
      linkRequestAnswerInput(item, {
        type: "link",
        target: vps,
        access: "auto",
        pairingCode: "  abc  ",
      }),
    ).toEqual({
      threadId: item.threadId,
      turnItemId: item.id,
      answer: { type: "link", ...vps, access: "auto", pairingCode: "abc" },
    });
    expect(
      linkRequestAnswerInput(item, {
        type: "link",
        target: { ...vps, urls: [] },
        access: "auto",
        pairingCode: "abc",
      }),
    ).toBeNull();
  });
});

const presentation = (
  id: string,
  label: string,
  options: {
    readonly saved: ReadonlyArray<string>;
    readonly laptop?: boolean;
    readonly connected?: boolean;
  },
): EnvironmentPresentation & { readonly environmentId: EnvironmentId } => {
  const environmentId = EnvironmentId.make(id);
  const [first, ...rest] = options.saved.map((httpBaseUrl, index) => {
    const connectionId = `${id}-${index}`;
    return {
      target: new BearerConnectionTarget({ environmentId, label, connectionId }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId,
          label,
          httpBaseUrl,
          wsBaseUrl: httpBaseUrl,
        }),
      ),
    };
  });
  return {
    environmentId,
    entry: {
      ...first!,
      ...(rest.length === 0 ? {} : { alternateRoutes: rest }),
      enabled: true,
    },
    connection: {
      phase: options.connected === false ? "offline" : "connected",
      error: null,
      traceId: null,
    },
    serverConfig:
      options.laptop === true
        ? ({ environment: { platform: { machine: "laptop" } } } as unknown as ServerConfig)
        : null,
  };
};

describe("linkedEnvironmentName", () => {
  const vm = EnvironmentId.make("environment-vm");
  const links = [
    { environmentId: vm, label: "old name" },
    { environmentId: EnvironmentId.make("environment-other"), label: "other" },
    { environmentId: vm, label: "fs-17" },
  ];

  it("names one machine as the full map does", () => {
    for (const localLabel of [null, "My VM"]) {
      const environments = localLabel === null ? [] : [{ environmentId: vm, label: localLabel }];
      expect(linkedEnvironmentName({ links, environmentId: vm, localLabel })).toBe(
        linkedEnvironmentNames({ links, environments }).get(vm),
      );
    }
    expect(
      linkedEnvironmentName({
        links,
        environmentId: EnvironmentId.make("environment-unlinked"),
        localLabel: "Saved",
      }),
    ).toBeUndefined();
  });
});

describe("linkableMachines", () => {
  it("lists the other machines with their relay address, and says why one has none", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const vps = presentation("environment-vps", "VPS", {
      saved: ["http://127.0.0.1:3774", "https://vps.machine.invalid"],
      laptop: true,
    });
    const mini = presentation("environment-mini", "Mini", {
      saved: ["http://127.0.0.1:3775"],
      connected: false,
    });
    const machines = linkableMachines({
      environments: [here, vps, mini],
      threadEnvironmentId: here.environmentId,
      links: [{ environmentId: mini.environmentId, status: "unreachable" }],
    });
    expect(machines).toEqual([
      {
        environmentId: vps.environmentId,
        label: "VPS",
        machine: "laptop",
        connected: true,
        linked: false,
        saved: { enabled: vps.entry.enabled, connection: vps.connection },
        urls: ["https://vps.machine.invalid"],
      },
      {
        environmentId: mini.environmentId,
        label: "Mini",
        machine: "server",
        connected: false,
        linked: true,
        saved: { enabled: mini.entry.enabled, connection: mini.connection },
        urls: [],
      },
    ]);
    expect(machines.map((machine) => linkBlockedReason(machine))).toEqual([
      null,
      "Mini is not on your relay, so no other machine can reach it. Run maevis up there first.",
    ]);
  });

  it("takes the address of the app's own computer from its relay, not from the direct route", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const [machine] = linkableMachines({
      environments: [here],
      threadEnvironmentId: null,
      links: [],
      own: { environmentId: here.environmentId, url: "https://here.machine.invalid" },
    });
    expect(machine?.urls).toEqual(["https://here.machine.invalid"]);
  });
});

describe("linkPairing", () => {
  const saved = (
    connection: Partial<EnvironmentPresentation["connection"]> = {},
    enabled = true,
  ) => ({
    saved: {
      enabled,
      connection: { phase: "connected" as const, error: null, traceId: null, ...connection },
    },
  });
  const ready = {
    machine: saved(),
    prepared: true,
    access: "granted" as const,
    mintFailed: false,
    pasted: false,
    pasteChosen: false,
  };

  it("creates codes only on a saved machine at its own addresses, once it is ready", () => {
    expect(linkPairing(ready)).toEqual({ kind: "mint" });
    // This app has no session with a machine it does not know.
    expect(linkPairing({ ...ready, machine: undefined }).kind).toBe("manual");
    expect(linkPairing({ ...ready, mintFailed: true }).kind).toBe("manual");
    expect(linkPairing({ ...ready, access: "denied" })).toEqual({ kind: "manual", denied: true });
    // Still asking the machine is not a reason to ask the user for a code.
    expect(linkPairing({ ...ready, access: "pending" })).toEqual({ kind: "checking" });
    expect(linkPairing({ ...ready, prepared: false })).toEqual({ kind: "checking" });
  });

  it("says why a saved machine cannot create a code yet", () => {
    const reason = (machine: ReturnType<typeof saved>) =>
      linkPairing({ ...ready, machine, access: "pending", prepared: false });
    expect(reason(saved({ phase: "reconnecting", error: "refused" }))).toEqual({
      kind: "unavailable",
      reason: "offline",
    });
    expect(reason(saved({}, false))).toEqual({ kind: "unavailable", reason: "disabled" });
    expect(reason(saved({ phase: "error" }))).toMatchObject({ reason: "failed" });
    expect(reason(saved({ phase: "connecting" }))).toMatchObject({ reason: "connecting" });
    // A failed attempt is not a reason to ask for a code while the machine is away.
    expect(
      linkPairing({ ...ready, machine: saved({ phase: "reconnecting" }), mintFailed: true }),
    ).toMatchObject({ kind: "unavailable" });
  });

  it("uses a typed code across connection changes, and asking to paste only while it must", () => {
    const offline = { ...ready, machine: saved({ phase: "reconnecting" }) };
    expect(linkPairing({ ...offline, pasted: true })).toEqual({ kind: "manual", denied: false });
    expect(linkPairing({ ...ready, pasted: true })).toEqual({ kind: "manual", denied: false });
    expect(linkPairing({ ...ready, access: "denied", pasted: true })).toEqual({
      kind: "manual",
      denied: true,
    });
    expect(linkPairing({ ...offline, pasteChosen: true }).kind).toBe("manual");
    expect(linkPairing({ ...ready, pasteChosen: true })).toEqual({ kind: "mint" });
    // Once codes can be created again the choice is dropped, so a later outage offers Reconnect.
    expect(staleLinkChoices({ ...ready, pasteChosen: true }).pasteChosen).toBe(true);
    expect(staleLinkChoices({ ...offline, pasteChosen: true }).pasteChosen).toBe(false);
    // A failed code is dropped while the machine is away, even with a code typed meanwhile.
    expect(staleLinkChoices({ ...offline, mintFailed: true, pasted: true }).mintFailed).toBe(true);
    expect(staleLinkChoices({ ...ready, mintFailed: true }).mintFailed).toBe(false);
  });
});

describe("linkRequestTarget", () => {
  const box = {
    environmentId: EnvironmentId.make("environment-box"),
    label: "Box",
    machine: "server",
    connected: true,
    linked: false,
    saved: { enabled: true, connection: { phase: "connected", error: null, traceId: null } },
    urls: ["https://box.machine.invalid/"],
  } as const;

  it("picks a machine by an address only where this app already reaches it", () => {
    // Anything can answer at any other address, so the user picks the machine.
    expect(linkRequestTarget({ url: "https://other.example" }, [box], null)).toEqual({
      kind: "none",
    });
    expect(linkRequestTargetName({ url: "https://other.example" })).toBe("https://other.example");
    // A username in the address must not pass for its host.
    expect(linkRequestTargetName({ url: "https://box.example@other.example/x" })).toBe(
      "https://other.example",
    );
    expect(linkRequestTarget({ url: "https://BOX.machine.invalid:443/mcp" }, [box], null)).toEqual({
      kind: "machine",
      environmentId: box.environmentId,
      label: "Box",
      urls: box.urls,
      linked: false,
    });
    expect(linkRequestTarget({ url: "not a url" }, [box], null)).toEqual({ kind: "none" });
  });

  it("links the machine the agent named or the user picked", () => {
    expect(linkRequestTarget({ environmentId: box.environmentId }, [box], null)).toMatchObject({
      kind: "machine",
      label: "Box",
      urls: box.urls,
    });
    expect(linkRequestTarget({}, [box], box.environmentId)).toMatchObject({ kind: "machine" });
    expect(linkRequestTarget({}, [box], null)).toEqual({ kind: "none" });
  });
});

describe("linkRequestFailureMessage", () => {
  it("passes through only known user-facing errors", () => {
    expect(
      linkRequestFailureMessage({ _tag: "PeerLinkRequestError", message: "Already answered." }),
    ).toBe("Already answered.");
    expect(linkRequestFailureMessage({ _tag: "SchemaError", message: "code=abc" })).toBe(
      "Could not answer the request. Try again.",
    );
  });
});
