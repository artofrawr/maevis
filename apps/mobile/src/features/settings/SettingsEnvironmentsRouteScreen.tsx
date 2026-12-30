import { useAtomValue } from "@effect/atom-react";
import { relaySetupStateAtom, relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import type { MachineView, RelayView } from "@maevis/relay-link";
import { useNavigation } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { relayClient } from "../../relay/client";
import { syncRelays, useWatchRelays } from "../../relay/relaySync";
import { addRelayComputer } from "../../state/relaySetup";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { ComputerRow } from "../connection/ComputerRow";
import { ConnectForm } from "../connection/ConnectForm";
import { PullRequestRoutingSettings } from "../connection/PullRequestRoutingSettings";
import { ApprovedDeviceRow, DeviceCode, WaitingDeviceRow } from "../connection/RelayDevices";
import {
  usePairingComputer,
  useRelayComputers,
  useRemoveComputer,
} from "../connection/useRelayComputers";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

/** The computers this app works on and the devices that share them. */
export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { connectedEnvironments } = useRemoteConnections();
  const setup = useAtomValue(relaySetupStateAtom);
  const views = useAtomValue(relayViewsAtom) ?? [];
  useWatchRelays();
  const nothingConnected =
    connectedEnvironments.length === 0 && (setup === null || setup.kind === "none");

  return (
    <SettingsScreen title={gt`Environments`}>
      <ScreenScrollView
        alwaysBounceVertical
        automaticallyAdjustKeyboardInsets={nothingConnected}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {nothingConnected ? (
          <ConnectForm onConnected={() => {}} />
        ) : (
          <>
            {setup?.kind === "waiting" ? <WaitingForApproval code={setup.code} /> : null}
            {setup?.kind === "problem" ? (
              <Notice
                tone="warning"
                title={gt`Your relay does not answer`}
                message={setup.problem}
              />
            ) : null}
            <ComputersSection ready={setup?.kind === "ready"} />
            {views.map((relay) => (
              <DevicesSection key={relay.url} relay={relay} named={views.length > 1} />
            ))}
            {setup?.kind === "ready" ? null : (
              <SettingsSection>
                <ListActionRow
                  icon="qrcode.viewfinder"
                  label={gt`Scan a code or paste a link`}
                  onPress={() => navigation.navigate("SettingsEnvironmentNew")}
                />
              </SettingsSection>
            )}
            <PullRequestRoutingSettings />
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function WaitingForApproval({ code }: { readonly code: string | null }) {
  return (
    <SettingsSection>
      <View accessibilityLiveRegion="polite" className="gap-2 px-4 py-4">
        <Text className="text-lg font-maevis-bold text-foreground">
          <T>Approve this device on a device you already use</T>
        </Text>
        {code === null ? null : <DeviceCode code={code} />}
        <Text textRole="footnote" className="text-foreground-muted">
          <T>
            Check that both show this code. Until then, this device reaches only the computer it
            paired with.
          </T>
        </Text>
      </View>
    </SettingsSection>
  );
}

function ComputersSection({ ready }: { readonly ready: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { connectedEnvironments } = useRemoteConnections();
  const { missing } = useRelayComputers();
  const ordered = [
    ...connectedEnvironments.filter(({ isPinned }) => isPinned),
    ...connectedEnvironments.filter(({ isPinned }) => !isPinned),
  ];
  if (ordered.length === 0 && missing.length === 0 && !ready) return null;
  return (
    <SettingsSection title={gt`Computers`} separated>
      {ordered.map((environment) => (
        <ComputerRow
          key={environment.environmentId}
          environment={environment}
          onPress={() =>
            navigation.navigate("SettingsEnvironmentDetail", {
              environmentId: environment.environmentId,
            })
          }
        />
      ))}
      {missing.map(({ relay, machine }) => (
        <MissingComputerRow key={machine.id} relay={relay} machine={machine} />
      ))}
      {ready ? (
        <ListActionRow
          icon="plus"
          label={gt`Add a computer`}
          onPress={() => navigation.navigate("SettingsAddComputer")}
        />
      ) : null}
    </SettingsSection>
  );
}

/** A computer the relay lists that this app has not reached yet, or no longer holds. */
function MissingComputerRow(props: { readonly relay: RelayView; readonly machine: MachineView }) {
  const { relay, machine } = props;
  const gt = useGT();
  const { remove } = useRemoveComputer();
  const add = useAtomCommand(addRelayComputer, "computer add");
  const chooseRemove = () =>
    remove({
      name: machine.name,
      onRelay: { relayUrl: relay.url, id: machine.id, approved: relay.approved },
    });
  return (
    <ListRow
      icon="desktopcomputer"
      label={machine.name}
      description={
        machine.online ? gt`Not in this app` : gt({ context: "connection status" })`Offline`
      }
      onPress={() =>
        machine.online
          ? void Dialog.choose(machine.name, [
              { text: gt`Add to this app`, onPress: () => void add({ id: machine.id }) },
              { text: gt`Remove`, style: "destructive", onPress: chooseRemove },
            ])
          : chooseRemove()
      }
    />
  );
}

function DevicesSection(props: { readonly relay: RelayView; readonly named: boolean }) {
  const { relay } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const pairingComputer = usePairingComputer();
  const host = new URL(relay.url).host;
  // Only an approved device can answer for the others.
  const waiting = relay.approved ? relay.devices.filter(({ approved }) => !approved) : [];
  const approved = relay.devices.filter((device) => device.approved || device.current);
  return (
    <SettingsSection
      title={props.named ? gt`Devices on ${{ relay: host }}` : gt`Devices`}
      footer={gt`Your relay: ${{ relay: host }}`}
      separated
    >
      {waiting.map((device) => (
        <WaitingDeviceRow key={device.id} relay={relay} device={device} />
      ))}
      {approved.map((device) => (
        <ApprovedDeviceRow key={device.id} relay={relay} device={device} />
      ))}
      {relay.approved ? (
        <ListActionRow
          icon="plus"
          label={gt`Add a device`}
          disabled={pairingComputer === null}
          {...(pairingComputer === null
            ? { description: gt`One of your computers must be connected.` }
            : {})}
          onPress={() => navigation.navigate("SettingsAddDevice")}
        />
      ) : null}
      <ListActionRow
        icon="xmark.circle"
        label={gt`Disconnect this device`}
        tone="danger"
        onPress={() =>
          void Dialog.confirm({
            title: gt`Disconnect from ${{ relay: host }}?`,
            message: gt`This device forgets the relay and its computers. To come back, connect again.`,
            confirmText: gt`Disconnect`,
            destructive: true,
            onConfirm: () => void relayClient.forgetRelay(relay.url).then(syncRelays),
          })
        }
      />
    </SettingsSection>
  );
}
