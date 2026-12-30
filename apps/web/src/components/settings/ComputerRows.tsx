import type { EnvironmentPresentation } from "~/state/environments";
import type { MachineView, RelayView } from "@maevis/relay-link";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";
import { T, useGT, useMessages } from "gt-react";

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
  const m = useMessages();
  return (
    <EnvironmentRow
      kind={resolveEnvironmentMachineKind(environment.serverConfig)}
      label={environment.label}
      subtitle={
        <>
          <EnvironmentTransportLabel environment={environment} />
          {" · "}
          {savedBackendStatus(environment, m).text}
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
  const gt = useGT();
  const removal = useRemoveComputer();
  const adding = useRelayAction();
  const add = useAtomCommand(addRelayComputer, { reportFailure: false });
  const busy = removal.busy || adding.busy;
  return (
    <EnvironmentRow
      kind="desktop"
      label={machine.name}
      dimmed
      subtitle={
        machine.online ? gt`Not in this app` : gt({ context: "connection status" })`Offline`
      }
    >
      {relay.approved ? (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={busy}
          aria-label={gt`Remove ${{ computer: machine.name }}`}
          onClick={() =>
            void removal.remove({
              name: machine.name,
              onRelay: { relayUrl: relay.url, id: machine.id, approved: true },
            })
          }
        >
          <T>Remove</T>
        </Button>
      ) : null}
      {machine.online ? (
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          aria-label={gt`Add ${{ computer: machine.name }}`}
          onClick={() =>
            void adding.run(gt`Could not add the computer`, async () => {
              commandValue(await add({ id: machine.id }));
            })
          }
        >
          {gt({ context: "verb, put a computer into this app" })`Add`}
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
        <T>
          Run <code className="font-mono">maevis pair</code> on your computer, or choose Add a
          device in its app. Then paste the link here.
        </T>
      </p>
      <PairingLinkForm />
    </div>
  );
}
