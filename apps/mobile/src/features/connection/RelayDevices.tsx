import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import type { DeviceView, RelayView } from "@maevis/relay-link";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { relayClient } from "../../relay/client";

/** Runs one change to the relay's list and shows why it failed. */
export function useRelayAction() {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const run = async (failureTitle: string, action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      Dialog.alert(failureTitle, errorDisplayMessage(error, m) ?? String(error));
    }
    setBusy(false);
  };
  return { busy, run };
}

/** The code both devices show, large enough to compare at a glance. */
export function DeviceCode({ code }: { readonly code: string }) {
  return (
    <Text
      selectable
      numberOfLines={1}
      adjustsFontSizeToFit
      className="font-mono text-2xl tracking-widest text-foreground"
    >
      {code}
    </Text>
  );
}

/** A device that asks to join. Only the code tells it apart from anyone else's. */
export function WaitingDeviceRow(props: {
  readonly relay: RelayView;
  readonly device: DeviceView;
}) {
  const { relay, device } = props;
  const gt = useGT();
  const { busy, run } = useRelayAction();
  return (
    <View className="gap-3 bg-grouped-card px-4 py-4">
      <View className="gap-1">
        <Text textRole="body" className="font-maevis-medium text-foreground">
          {device.name}
        </Text>
        <DeviceCode code={device.code} />
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Approve only if that device shows this code.`}
        </Text>
      </View>
      <View className="flex-row gap-2">
        <Button
          size="compact"
          tone="primary"
          label={gt`Approve`}
          accessibilityLabel={gt`Approve ${{ device: device.name }}`}
          loading={busy}
          onPress={() =>
            void run(gt`Could not approve the device`, () => relayClient.approve(relay.url, device))
          }
        />
        <Button
          size="compact"
          label={gt`Remove`}
          accessibilityLabel={gt`Remove ${{ device: device.name }}`}
          disabled={busy}
          onPress={() =>
            void run(gt`Could not remove the device`, () =>
              relayClient.removeDevice(relay.url, device),
            )
          }
        />
      </View>
    </View>
  );
}

export function ApprovedDeviceRow(props: {
  readonly relay: RelayView;
  readonly device: DeviceView;
}) {
  const { relay, device } = props;
  const gt = useGT();
  const { busy, run } = useRelayAction();
  return (
    <ListRowLayout
      icon="iphone"
      label={device.name}
      {...(device.current ? { detail: gt`This device` } : {})}
      accessory={
        // An unapproved device cannot change the list.
        device.current || !relay.approved ? undefined : (
          <Button
            size="compact"
            tone="text"
            label={gt`Remove`}
            accessibilityLabel={gt`Remove ${{ device: device.name }}`}
            loading={busy}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Remove ${{ device: device.name }}?`,
                message: gt`It loses access to all your computers.`,
                confirmText: gt`Remove`,
                destructive: true,
                onConfirm: () =>
                  void run(gt`Could not remove the device`, () =>
                    relayClient.removeDevice(relay.url, device),
                  ),
              })
            }
          />
        )
      }
    />
  );
}
