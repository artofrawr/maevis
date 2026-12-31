import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { databaseReclaimMinutes, type DatabaseStorageStatus } from "@maevis/contracts/settings";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { formatFixed } from "../../lib/formatBytes";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const formatGiB = (bytes: number) => `${formatFixed(bytes / 1024 ** 3, 1)} GiB`;

/** Offers to reclaim the space on every machine whose database still holds at least 1 GiB of freed pages. */
export function DatabaseStorageNotice({
  environments,
}: {
  environments: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>;
}) {
  const recommendations = useAtomValue(
    serverEnvironment.databaseCompactionRecommendations(
      JSON.stringify(environments.map((environment) => environment.environmentId)),
    ),
  );
  const { copyToClipboard } = useCopyToClipboard({
    target: {
      target: "command",
      unavailableMessage: "Clipboard API is unavailable while copying command.",
      failureMessage: "Failed to copy command to the clipboard.",
    },
  });
  if (recommendations.length === 0) return null;
  return (
    <SettingsSection id="storage-database" title="Database">
      <SettingsRow
        title="Reclaim freed database space"
        description={
          recommendations.every((recommendation) => recommendation.reclaimable)
            ? "These databases still hold space freed by history cleanup."
            : "These databases still hold space freed by history cleanup. If a machine shows a command, run it there. It restarts the background service. Quit the desktop app first if it hosts the environment."
        }
      />
      {recommendations.map(({ environmentId, status, reclaimable }) => {
        const label =
          environments.find((environment) => environment.environmentId === environmentId)?.label ??
          environmentId;
        return reclaimable ? (
          <ReclaimRow
            key={environmentId}
            environmentId={environmentId}
            label={label}
            status={status}
          />
        ) : (
          <SettingsRow
            key={environmentId}
            title={`${formatGiB(status.reclaimableBytes)} on ${label}`}
            description={<code className="select-text break-all">{status.compactCommand}</code>}
            control={
              <Button
                variant="outline"
                size="xs"
                onClick={() => copyToClipboard(status.compactCommand, undefined)}
              >
                Copy command
              </Button>
            }
          />
        );
      })}
    </SettingsSection>
  );
}

function ReclaimRow({
  environmentId,
  label,
  status,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly status: DatabaseStorageStatus;
}) {
  const reclaim = useAtomCommand(serverEnvironment.reclaimDatabaseSpace);
  const [confirming, setConfirming] = useState(false);
  const [requested, setRequested] = useState(false);
  // A failed repair reports back after the restart, which ends the wait.
  const restarting = requested && status.reclaimFailure === undefined;
  const minutes = databaseReclaimMinutes(status);
  const amount = formatGiB(status.reclaimableBytes);
  const start = async () => {
    setConfirming(false);
    setRequested(true);
    const result = await reclaim({ environmentId, input: {} });
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: `Reclaiming ${amount} on ${label}`,
        description: `maevis there restarts and is back in about ${minutes} min.`,
      });
      return;
    }
    setRequested(false);
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: `Could not reclaim space on ${label}`,
      description: error instanceof Error ? error.message : "An error occurred.",
    });
  };
  return (
    <SettingsRow
      title={`${amount} on ${label}`}
      description={
        status.reclaimFailure !== undefined
          ? `The last attempt failed: ${status.reclaimFailure}`
          : status.incrementalVacuumEnabled
            ? `Shrinks on its own over time. Reclaiming it now restarts maevis there. It will be offline for about ${minutes} min.`
            : `Restarts maevis there. It will be offline for about ${minutes} min.`
      }
      control={
        <>
          <Button
            variant="outline"
            size="xs"
            disabled={restarting}
            onClick={() => setConfirming(true)}
          >
            {restarting ? "Restarting…" : "Reclaim"}
          </Button>
          <AlertDialog open={confirming} onOpenChange={setConfirming}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Reclaim {amount} on {label}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  maevis on {label} stops, rebuilds its database, and starts again. It will be
                  offline for about {minutes} min. Running agents stop when it restarts.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
                <Button onClick={() => void start()}>Restart and reclaim</Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </>
      }
    />
  );
}
