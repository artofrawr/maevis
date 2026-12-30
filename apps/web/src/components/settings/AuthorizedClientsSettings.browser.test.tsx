import { RegistryContext } from "@effect/atom-react";
import { AuthStandardClientScopes } from "@maevis/contracts/auth";
import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import {
  managedCapabilityDenial,
  type ManagedPolicySummary,
} from "@maevis/contracts/managedPolicy";
import type * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { render } from "../../../test/render";
import { CreatePairingLink, PairingLinkListRow } from "./AuthorizedClientsSettings";

const localId = EnvironmentId.make("local");
const serviceId = EnvironmentId.make("service");

const state = vi.hoisted(() => ({
  primaryEnvironmentId: null as string | null,
  policiesAtom: null as unknown,
  createPairingCredential: vi.fn(),
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => state.primaryEnvironmentId) as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const [actual, { Atom }] = await Promise.all([original(), import("effect/reactivity")]);
  const policiesAtom = Atom.make<ReadonlyMap<string, ManagedPolicySummary>>(new Map());
  state.policiesAtom = policiesAtom;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: Atom.family((environmentId: EnvironmentId) =>
        Atom.make((get) => {
          const managedPolicy = get(policiesAtom).get(environmentId);
          return managedPolicy === undefined ? undefined : { managedPolicy };
        }),
      ) as never,
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.createPairingCredential) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const remoteClientsOff: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop"] },
};

function setup(policies: ReadonlyArray<readonly [EnvironmentId, ManagedPolicySummary]>) {
  state.primaryEnvironmentId = localId;
  appAtomRegistry.set(
    state.policiesAtom as Atom.Writable<ReadonlyMap<string, ManagedPolicySummary>>,
    new Map(policies),
  );
}

const renderHeader = (environmentId: EnvironmentId) =>
  render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <CreatePairingLink
        environmentId={environmentId}
        onPairingLinkCreated={() => {}}
        delegatableScopes={[]}
      />
    </RegistryContext.Provider>,
  );

describe("CreatePairingLink", () => {
  const denial = managedCapabilityDenial(remoteClientsOff, "remoteClients")!;

  it("follows the selected service's policy, not the primary's", async () => {
    setup([[serviceId, remoteClientsOff]]);
    await using screen = await renderHeader(serviceId);

    await expect.element(screen.getByRole("group", { name: denial })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Create code" })).toBeDisabled();
  });

  it("creates the code when Enter is pressed in the name field", async () => {
    setup([]);
    state.createPairingCredential.mockReset();
    state.createPairingCredential.mockReturnValue(new Promise(() => {}));
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <CreatePairingLink
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await screen.getByRole("button", { name: "Create code" }).click();
    const label = screen.getByPlaceholder("e.g. Release agent");
    await expect.element(label).toHaveFocus();
    await userEvent.keyboard("Release{Enter}");

    await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledTimes(1));
    expect(state.createPairingCredential).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ label: "Release" }) }),
    );
  });
});

describe("PairingLinkListRow", () => {
  const pairingLink = {
    id: "link-1",
    scopes: [...AuthStandardClientScopes],
    subject: "subject",
    createdAt: "2026-01-01T00:00:00.000Z",
    // Far enough out that the row never expires mid-test.
    expiresAt: "2999-01-01T00:00:00.000Z",
  };

  const renderRow = (localUrl: string | null) =>
    render(
      <PairingLinkListRow
        environmentId={localId}
        localUrl={localUrl}
        pairingLink={pairingLink}
        credential="PAIRCODE"
        revokingPairingLinkId={null}
        onRevoke={() => {}}
        canRevoke
      />,
    );

  it("offers only the code for another computer", async () => {
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderRow(null);

    await expect.element(screen.getByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Copy code" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(write).toHaveBeenCalledWith("PAIRCODE");
  });

  it("confirms only the button whose value was copied", async () => {
    using _write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderRow("http://127.0.0.1:3773");

    await screen.getByRole("button", { name: "Copy link" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy code" })).toBeVisible();
  });
});
