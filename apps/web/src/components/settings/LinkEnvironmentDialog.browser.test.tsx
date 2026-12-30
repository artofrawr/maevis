import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";

const mocks = vi.hoisted(() => ({
  link: vi.fn(async (_request: unknown): Promise<unknown> => undefined),
}));

vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => mocks.link) as never,
}));
vi.mock(import("~/state/peerLinks"), async (original) => ({
  ...(await original()),
  useLinkableMachines: (() =>
    [
      { id: "vm", urls: ["https://vm.machine.invalid/"] },
      { id: "wsl", urls: [] },
    ].map(({ id, urls }) => ({
      environmentId: id,
      label: id,
      machine: "server",
      connected: true,
      linked: false,
      saved: { enabled: true, connection: { phase: "connected", error: null, traceId: null } },
      urls,
    }))) as never,
  useLinkBackOffers: (() => ({ source: null, offerFor: () => ({ kind: "hidden" }) })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  usePreparedConnection: (() => Option.some({})) as never,
  useEnvironmentScope: (() => false) as never,
  useEnvironmentScopeDenied: (() => true) as never,
}));

import { LinkEnvironmentDialog } from "./LinkedEnvironmentsSettings";

function renderDialog(choice: string) {
  mocks.link.mockReset();
  // Settles as a cancelled link, so the dialog stays quiet once the request is seen.
  mocks.link.mockResolvedValue(AsyncResult.failure(Cause.interrupt()));
  return render(
    <AppAtomRegistryProvider>
      <LinkEnvironmentDialog
        environmentId={EnvironmentId.make("mac")}
        open
        onOpenChange={() => {}}
        prefill={{ choice: EnvironmentId.make(choice) }}
      />
    </AppAtomRegistryProvider>,
  );
}

const linkButton = () => page.getByRole("button", { name: "Link", exact: true });

describe("LinkEnvironmentDialog", () => {
  it("links the picked computer at its relay address with a pasted code", async () => {
    await using _screen = await renderDialog("vm");

    await userEvent.fill(page.getByPlaceholder("Paste the code"), "CODE");
    await userEvent.click(linkButton());

    await vi.waitFor(() => expect(mocks.link).toHaveBeenCalledOnce());
    expect(mocks.link).toHaveBeenCalledWith({
      environmentId: "mac",
      input: {
        url: "https://vm.machine.invalid/",
        expectedEnvironmentId: "vm",
        expectedLabel: "vm",
        pairingCode: "CODE",
        access: "approval-required",
      },
    });
  });

  it("says why a computer that is not on the relay cannot be linked", async () => {
    await using _screen = await renderDialog("wsl");

    await expect
      .element(page.getByText("wsl is not on your relay", { exact: false }))
      .toBeVisible();
    await expect.element(linkButton()).toBeDisabled();
  });
});
