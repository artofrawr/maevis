import { useAtomValue } from "@effect/atom-react";
import { matchRelayComputers, relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import { AuthAccessWriteScope } from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { useGT } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";
import { environmentCatalog } from "~/connection/catalog";
import { relayClient } from "~/relay/client";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useOwnRelayStatus } from "~/state/machineRelay";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { commandValue, useRelayAction } from "./useRelayAction";

export function useRelayComputers() {
  const { entries } = useAtomValue(environmentCatalog.catalogValueAtom);
  const views = useAtomValue(relayViewsAtom);
  const own = useOwnRelayStatus().status;
  const { listed, missing } = matchRelayComputers(entries, views ?? []);
  // This computer is reached directly, so its entry has no relay address to match.
  return { listed, missing: missing.filter(({ machine }) => machine.id !== own?.machineId) };
}

/** The connected computer that can make a link for another device, or null when none can now. */
export function usePairingComputer(): EnvironmentId | null {
  const primaryId = usePrimaryEnvironmentId();
  const own = useOwnRelayStatus().status;
  const { listed } = useRelayComputers();
  const { environments } = useEnvironments();
  const connected = environments.filter(
    ({ environmentId, connection }) =>
      connection.phase === "connected" &&
      (environmentId === primaryId
        ? own?.connected === true
        : listed.get(environmentId)?.relay.approved === true),
  );
  const writable = useEnvironmentsWithScope(connected, AuthAccessWriteScope);
  return connected.find(({ environmentId }) => writable.has(environmentId))?.environmentId ?? null;
}

/**
 * Removes a computer after asking. An approved device takes it off the relay for every device;
 * any other only forgets it here.
 */
export function useRemoveComputer() {
  const gt = useGT();
  const { listed } = useRelayComputers();
  const forget = useAtomCommand(environmentCatalog.remove, { reportFailure: false });
  const { busy, run } = useRelayAction();
  const remove = async (input: {
    readonly name: string;
    /** Absent for a computer only the relay lists. */
    readonly environmentId?: EnvironmentId;
    readonly onRelay?: {
      readonly relayUrl: string;
      readonly id: string;
      readonly approved: boolean;
    };
  }) => {
    const { name, environmentId } = input;
    const saved = environmentId === undefined ? undefined : listed.get(environmentId);
    const onRelay =
      input.onRelay ??
      (saved === undefined
        ? undefined
        : { relayUrl: saved.relay.url, id: saved.id, approved: saved.relay.approved });
    const confirmed = await requestConfirmDialog(
      onRelay?.approved
        ? gt`Remove ${{ computer: name }}?
None of your devices can reach it until you add it again. Nothing on the computer is deleted.`
        : gt`Remove ${{ computer: name }} from this device?
This device forgets it. Nothing on the computer is deleted.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    await run(gt`Could not remove the computer`, async () => {
      if (onRelay !== undefined) await relayClient.removeMachine(onRelay.relayUrl, onRelay.id);
      if (environmentId !== undefined) commandValue(await forget(environmentId));
    });
  };
  return { busy, remove };
}
