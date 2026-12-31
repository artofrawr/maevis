import type { EnvironmentPresentation } from "~/state/environments";
import type { MachineView, RelayView } from "@maevis/relay-link";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";

import { addRelayComputer } from "~/state/machineRelay";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { EnvironmentRow, EnvironmentTransportLabel } from "./EnvironmentRow";
import { ITEM_ROW_CLASSNAME } from "./itemRows";
import { PairingLinkForm } from "./PairingLinkForm";
import { savedBackendStatus } from "./SavedEnvironmentRows";
import { commandValue, useRelayAction } from "./useRelayAction";
import { useRemoveComputer } from "./useRelayComputers";

/** The computer this app runs on, or its WSL: managed under Sharing & access. */
export function ThisComputerRow({
  environment,
}: {
  readonly environment: EnvironmentPresentation;
}) {
  return (
    <EnvironmentRow
      kind={resolveEnvironmentMachineKind(environment.serverConfig)}
      label={environment.label}
      subtitle={
        <>
          <EnvironmentTransportLabel environment={environment} />
          {" · "}
          {savedBackendStatus(environment).text}
        </>
      }
    />
  );
}

/** A computer the relay lists that this app has not reached yet, or no longer holds. */
export function MissingComputerRow({
  relay,
  machine,
}: {
  readonly relay: RelayView;
  readonly machine: MachineView;
}) {
  const removal = useRemoveComputer();
  const adding = useRelayAction();
  const add = useAtomCommand(addRelayComputer, { reportFailure: false });
  const busy = removal.busy || adding.busy;
  return (
    <EnvironmentRow
      kind="desktop"
      label={machine.name}
      dimmed
      subtitle={machine.online ? "Not in this app" : "Offline"}
    >
      {relay.approved ? (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={busy}
          aria-label={`Remove ${machine.name}`}
          onClick={() =>
            void removal.remove({
              name: machine.name,
              onRelay: { relayUrl: relay.url, id: machine.id, approved: true },
            })
          }
        >
          Remove
        </Button>
      ) : null}
      {machine.online ? (
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          aria-label={`Add ${machine.name}`}
          onClick={() =>
            void adding.run("Could not add the computer", async () => {
              commandValue(await add({ id: machine.id }));
            })
          }
        >
          Add
        </Button>
      ) : null}
    </EnvironmentRow>
  );
}

/** A browser or app that knows no computer yet: the link from one is the only way in. */
export function NoComputers() {
  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <p className="mb-3 text-sm text-foreground">
        Run <code className="font-mono">maevis pair</code> on your computer, or choose Add a device
        in its app. Then paste the link here.
      </p>
      <PairingLinkForm />
    </div>
  );
}
