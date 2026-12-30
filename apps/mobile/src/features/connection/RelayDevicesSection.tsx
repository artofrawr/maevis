import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import type { DeviceView, MachineView, RelayView } from "@maevis/relay-link";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { relayClient } from "../../relay/client";
import { relayViewsAtom } from "../../state/relayMachines";
import { SettingsSection } from "../settings/components/SettingsSection";

function useRelayAction() {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const run = async (title: string, action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      Dialog.alert(title, errorDisplayMessage(error, m) ?? String(error));
    }
    setBusy(false);
  };
  return { busy, run };
}

function MachineRow({
  relay,
  machine,
}: {
  readonly relay: RelayView;
  readonly machine: MachineView;
}) {
  const gt = useGT();
  const { busy, run } = useRelayAction();
  const remove = () =>
    void Dialog.confirm({
      title: gt`Remove ${{ machine: machine.name }} from the relay?`,
      message: gt`None of your devices can reach it through the relay until you set it up again. Nothing on the machine is deleted.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void run(gt`Could not remove the machine`, () =>
          relayClient.removeMachine(relay.url, machine.id),
        ),
    });

  return (
    <View>
      <ListRowLayout
        icon="desktopcomputer"
        label={machine.name}
        description={
          machine.online
            ? gt({ context: "connection status" })`Online`
            : gt({ context: "connection status" })`Offline`
        }
      />
      {relay.approved ? (
        <View className="flex-row justify-end gap-2 px-4 pb-3">
          <Button
            size="compact"
            tone="danger"
            label={gt`Remove`}
            accessibilityLabel={gt`Remove ${{ machine: machine.name }} from the relay`}
            disabled={busy}
            onPress={remove}
          />
        </View>
      ) : null}
    </View>
  );
}

function DeviceRow({ relay, device }: { readonly relay: RelayView; readonly device: DeviceView }) {
  const gt = useGT();
  const { busy, run } = useRelayAction();
  const remove = () =>
    void Dialog.confirm({
      title: gt`Remove ${{ device: device.name }}?`,
      message: gt`It loses access to every machine on this relay.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void run(gt`Could not remove the device`, () =>
          relayClient.removeDevice(relay.url, device),
        ),
    });

  return (
    <View>
      <ListRowLayout
        icon={device.approved ? "checkmark.shield" : "exclamationmark.triangle"}
        label={device.current ? gt`${{ device: device.name }} (this device)` : device.name}
        description={
          device.approved
            ? gt`Can reach every machine on this relay.`
            : device.current
              ? gt`Waiting for approval. On an approved device, check that it shows ${{ code: device.code }}.`
              : !relay.approved
                ? gt`Waiting for approval on another device.`
                : gt`Approve only if that device shows ${{ code: device.code }}.`
        }
      />
      {device.current || !relay.approved ? null : (
        <View className="flex-row justify-end gap-2 px-4 pb-3">
          <Button
            size="compact"
            tone="danger"
            label={gt`Remove`}
            accessibilityLabel={gt`Remove ${{ device: device.name }}`}
            disabled={busy}
            onPress={remove}
          />
          {device.approved ? null : (
            <Button
              size="compact"
              tone="primary"
              label={gt`Approve`}
              accessibilityLabel={gt`Approve ${{ device: device.name }}`}
              loading={busy}
              onPress={() =>
                void run(gt`Could not approve the device`, () =>
                  relayClient.approve(relay.url, device),
                )
              }
            />
          )}
        </View>
      )}
    </View>
  );
}

/** The relays this phone is on, with their machines and the devices that share them. */
export function RelayDevicesSection() {
  const gt = useGT();
  const views = useAtomValue(relayViewsAtom);
  if (views === null || views.length === 0) return null;
  return (
    <View className="mt-5 gap-5">
      {views.map((relay) => {
        const host = new URL(relay.url).host;
        return (
          <Fragment key={relay.url}>
            {relay.machines.length === 0 ? null : (
              <SettingsSection title={gt`Machines on ${{ relay: host }}`} separated>
                {relay.machines.map((machine) => (
                  <MachineRow key={machine.id} relay={relay} machine={machine} />
                ))}
              </SettingsSection>
            )}
            <SettingsSection
              title={gt`Devices on ${{ relay: host }}`}
              problem={relay.problem ?? undefined}
              separated
            >
              {relay.devices.map((device) => (
                <DeviceRow key={device.id} relay={relay} device={device} />
              ))}
              <ListActionRow
                label={gt`Disconnect this phone`}
                tone="danger"
                onPress={() =>
                  void Dialog.confirm({
                    title: gt`Disconnect from ${{ relay: host }}?`,
                    message: gt`This phone forgets the relay and the machines it reaches through it. To come back, pair again.`,
                    confirmText: gt`Disconnect`,
                    destructive: true,
                    onConfirm: () => void relayClient.forgetRelay(relay.url),
                  })
                }
              />
            </SettingsSection>
          </Fragment>
        );
      })}
    </View>
  );
}
