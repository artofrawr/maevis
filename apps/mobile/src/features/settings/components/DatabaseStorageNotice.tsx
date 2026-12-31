import { FORMATTING_LOCALE } from "@maevis/shared/formattingLocale";
import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { databaseReclaimMinutes, type DatabaseStorageStatus } from "@maevis/contracts/settings";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";

import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { SettingsTarget } from "../settings-environment-filter";
import { ListActionRow as SettingsActionRow } from "../../../components/ui/ListActionRow";
import { SettingsSection } from "./SettingsSection";

/** Offers to reclaim the space on every machine whose database still holds at least 1 GiB of freed pages. */
export function DatabaseStorageNotice({
  targets,
}: {
  readonly targets: readonly SettingsTarget[];
}) {
  const gib = new Intl.NumberFormat(FORMATTING_LOCALE, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const recommendations = useAtomValue(
    serverEnvironment.databaseCompactionRecommendations(
      JSON.stringify(targets.map((target) => target.environmentId)),
    ),
  );
  if (recommendations.length === 0) return null;
  return (
    <SettingsSection
      title="Reclaim database space"
      footer={
        recommendations.every((recommendation) => recommendation.reclaimable)
          ? "These databases still hold space freed by history cleanup."
          : "These databases still hold space freed by history cleanup. If a machine shows a command, run it there. It restarts the background service. Quit the desktop app first if it hosts the environment."
      }
    >
      {recommendations.map(({ environmentId, status, reclaimable }) => {
        const label = targets.find((target) => target.environmentId === environmentId)?.label ?? "";
        const amount = `${gib.format(status.reclaimableBytes / 1024 ** 3)} GiB`;
        return reclaimable ? (
          <ReclaimRow
            key={environmentId}
            environmentId={environmentId}
            label={label}
            amount={amount}
            status={status}
          />
        ) : (
          <SettingsActionRow
            key={environmentId}
            icon="doc.on.doc"
            label={label}
            description={status.compactCommand}
            detail={amount}
            onPress={() => copyTextWithHaptic(status.compactCommand, { target: "command" })}
          />
        );
      })}
    </SettingsSection>
  );
}

function ReclaimRow({
  environmentId,
  label,
  amount,
  status,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly amount: string;
  readonly status: DatabaseStorageStatus;
}) {
  const reclaim = useAtomCommand(serverEnvironment.reclaimDatabaseSpace, { reportFailure: false });
  const [requested, setRequested] = useState(false);
  // A failed repair reports back after the restart, which ends the wait.
  const restarting = requested && status.reclaimFailure === undefined;
  const minutes = databaseReclaimMinutes(status);
  const start = async () => {
    setRequested(true);
    const result = await reclaim({ environmentId, input: {} });
    if (result._tag === "Success") return;
    setRequested(false);
    if (isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      `Could not reclaim space on ${label}`,
      errorDisplayMessage(squashAtomCommandFailure(result)) ?? undefined,
    );
  };
  return (
    <SettingsActionRow
      icon="arrow.clockwise"
      label={`Reclaim space on ${label}`}
      description={
        status.reclaimFailure !== undefined
          ? `The last attempt failed: ${status.reclaimFailure}`
          : status.incrementalVacuumEnabled
            ? `Shrinks on its own over time. Reclaiming it now restarts maevis there. It will be offline for about ${minutes} min.`
            : `Restarts maevis there. It will be offline for about ${minutes} min.`
      }
      {...(restarting ? { loading: true } : { detail: amount })}
      onPress={() =>
        Dialog.confirm({
          title: `Reclaim ${amount} on ${label}?`,
          message: `maevis on ${label} stops, rebuilds its database, and starts again. It will be offline for about ${minutes} min. Running agents stop when it restarts.`,
          confirmText: "Restart and reclaim",
          onConfirm: () => void start(),
        })
      }
    />
  );
}
