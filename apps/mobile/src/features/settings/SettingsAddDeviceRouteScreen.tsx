import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@maevis/client-runtime/clock";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useWatchRelays } from "../../relay/relaySync";
import { appAtomRegistry } from "../../state/atom-registry";
import { machineRelay } from "../../state/machineRelay";
import { useAtomCommand } from "../../state/use-atom-command";
import { WaitingDeviceRow } from "../connection/RelayDevices";
import { QrCode, ShareButtons } from "../connection/ShareableLink";
import { usePairingComputer } from "../connection/useRelayComputers";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

interface DeviceLink {
  readonly url: string;
  readonly expiresAtMs: number;
  /** The computer that made it, whose clock the end is told by. */
  readonly environmentId: EnvironmentId;
}

const relayDevices = () =>
  (appAtomRegistry.get(relayViewsAtom) ?? []).flatMap((relay) => relay.devices);

/** Shows a one-time code for another phone, browser or desktop app, then lets it in. */
export function SettingsAddDeviceRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  useWatchRelays();
  const pairingComputer = usePairingComputer();
  // The computer may drop off while its link is still shown.
  const [computer, setComputer] = useState(pairingComputer);
  if (computer === null && pairingComputer !== null) setComputer(pairingComputer);
  const createLink = useAtomCommand(machineRelay.pairingLink, {
    // The failure cause can hold the request; nothing about a link belongs in the console.
    reportFailure: false,
    reportDefect: false,
  });
  // The link lets a device in, so it lives only in this screen's state.
  const [link, setLink] = useState<DeviceLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [knownKeys] = useState(() => new Set(relayDevices().map((device) => device.key)));
  const nowMs = useVisibleSecondClock(link !== null);
  const expired = link !== null && link.expiresAtMs <= toServerClock(link.environmentId, nowMs);

  const show = (environmentId: EnvironmentId, result: Awaited<ReturnType<typeof createLink>>) => {
    if (result._tag === "Success") {
      const { url, expiresAt } = result.value;
      return setLink({ url, expiresAtMs: DateTime.toEpochMillis(expiresAt), environmentId });
    }
    if (isAtomCommandInterrupted(result)) return;
    setError(
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`Could not make a link. Try again.`,
    );
  };
  const makeLink = (environmentId: EnvironmentId) =>
    void createLink({ environmentId, input: {} }).then((result) => show(environmentId, result));
  const renewLink = (environmentId: EnvironmentId) => {
    setLink(null);
    setError(null);
    makeLink(environmentId);
  };
  const makeOnOpen = useEffectEvent((id: EnvironmentId) => makeLink(id));
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- asks a computer for the link this screen was opened to show
  useEffect(() => {
    if (computer !== null) makeOnOpen(computer);
  }, [computer]);

  return (
    <SettingsScreen title={gt`Add a device`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <NewDevices knownKeys={knownKeys} />
        {computer === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>One of your computers must be connected.</T>
          </Text>
        ) : link !== null && !expired ? (
          <>
            <QrCode url={link.url} />
            <Text textRole="footnote" className="px-2 text-center text-foreground-muted">
              {gt`Scan this with the other device's camera, or open the link there. It works once, for 15 minutes. Then approve the device here.`}
            </Text>
            <ShareButtons text={link.url} target="pairing link" link />
          </>
        ) : link !== null || error !== null ? (
          <View className="gap-4">
            <Text
              accessibilityRole={error === null ? undefined : "alert"}
              accessibilityLiveRegion="polite"
              className={
                error === null
                  ? "px-2 text-base text-foreground"
                  : "px-2 text-base text-danger-foreground"
              }
            >
              {error ?? gt`This link has expired.`}
            </Text>
            <Button
              label={gt`New link`}
              tone="primary"
              fullWidth
              onPress={() => renewLink(pairingComputer ?? computer)}
            />
          </View>
        ) : (
          <View className="items-center py-8">
            <AppActivityIndicator colorClassName="accent-icon-muted" />
          </View>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

/** Devices that appeared since this screen opened: first with their code, then as let in. */
function NewDevices({ knownKeys }: { readonly knownKeys: ReadonlySet<string> }) {
  const gt = useGT();
  const views = useAtomValue(relayViewsAtom) ?? [];
  const rows = views
    .filter((relay) => relay.approved)
    .flatMap((relay) =>
      relay.devices
        .filter((device) => !device.approved || !knownKeys.has(device.key))
        .map((device) => ({ relay, device })),
    );
  if (rows.length === 0) return null;
  return (
    <SettingsSection separated>
      {rows.map(({ relay, device }) =>
        device.approved ? (
          <ListRowLayout
            key={device.id}
            icon="checkmark"
            label={gt`${{ device: device.name }} is ready`}
          />
        ) : (
          <WaitingDeviceRow key={device.id} relay={relay} device={device} />
        ),
      )}
    </SettingsSection>
  );
}
