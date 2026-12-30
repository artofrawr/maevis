import { useAtomValue } from "@effect/atom-react";
import { relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import { AuthAccessWriteScope } from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { environmentCatalog } from "../../connection/catalog";
import { relayClient } from "../../relay/client";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { matchRelayComputers } from "@maevis/client-runtime/state/relay-setup";
import { useRelayAction } from "./RelayDevices";

export function useRelayComputers() {
  const { entries } = useAtomValue(environmentCatalog.catalogValueAtom);
  const views = useAtomValue(relayViewsAtom);
  return useMemo(() => matchRelayComputers(entries, views ?? []), [entries, views]);
}

/** The connected computer that can make a link for another device, or null when none can now. */
export function usePairingComputer(): EnvironmentId | null {
  const { listed } = useRelayComputers();
  const { presentationById } = useEnvironments();
  const connected = useMemo(
    () =>
      [...listed].flatMap(([environmentId, { relay }]) =>
        relay.approved && presentationById.get(environmentId)?.connection.phase === "connected"
          ? [{ environmentId }]
          : [],
      ),
    [listed, presentationById],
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
  const forget = useAtomCommand(environmentCatalog.remove, "environment remove");
  const { busy, run } = useRelayAction();
  const remove = (input: {
    readonly name: string;
    /** Absent for a computer only the relay lists. */
    readonly environmentId?: EnvironmentId;
    readonly onRelay?: {
      readonly relayUrl: string;
      readonly id: string;
      readonly approved: boolean;
    };
    readonly onRemoved?: () => void;
  }) => {
    const { name, environmentId } = input;
    const saved = environmentId === undefined ? undefined : listed.get(environmentId);
    const onRelay =
      input.onRelay ??
      (saved === undefined
        ? undefined
        : { relayUrl: saved.relay.url, id: saved.id, approved: saved.relay.approved });
    void Dialog.confirm({
      title: gt`Remove ${{ computer: name }}?`,
      message: onRelay?.approved
        ? gt`None of your devices can reach it until you add it again. Nothing on the computer is deleted.`
        : gt`This device forgets it. Nothing on the computer is deleted.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void run(gt`Could not remove the computer`, async () => {
          if (onRelay !== undefined) await relayClient.removeMachine(onRelay.relayUrl, onRelay.id);
          if (environmentId !== undefined) await forget(environmentId);
          input.onRemoved?.();
        }),
    });
  };
  return { busy, remove };
}
