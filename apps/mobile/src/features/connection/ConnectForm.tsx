import { useAtomValue } from "@effect/atom-react";
import { readPairingLink } from "@maevis/relay-link";
import { readRelaySetupInput } from "@maevis/client-runtime/state/relay-setup";
import { useIsFocused } from "@react-navigation/native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FrostedCutout } from "../../components/ui/FrostedCutout";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { cn } from "../../lib/cn";
import { syncRelays } from "../../relay/relaySync";
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsSection } from "../settings/components/SettingsSection";
import { autoConnectReport, devAutoConnectAttemptAtom } from "./devAutoConnect";
import { extractPairingUrlFromQrPayload } from "./pairing";

/**
 * Connects this device to its first computer: scan the code the computer shows, or paste its link.
 * A link that came from outside the app is only named, and waits for Connect.
 */
export function ConnectForm(props: {
  /** The link the app was opened with; empty when the user came here. */
  readonly openedLink?: string;
  readonly onConnected: () => void;
}) {
  const gt = useGT();
  const openedLink = props.openedLink ?? "";
  const [link, setLink] = useState(openedLink);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The user's own edit or submit dismisses the dev auto-connect report.
  const [ownAttempt, setOwnAttempt] = useState(false);
  const autoConnect = autoConnectReport(
    useAtomValue(devAutoConnectAttemptAtom),
    openedLink,
    ownAttempt,
  );
  const connecting = submitting || autoConnect.connecting;
  const problem = submitError ?? autoConnect.error ?? undefined;
  const mounted = useRef(true);
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- records unmount so a pairing that settles after this form is gone does not update or navigate
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const opened = openedLink === "" ? null : readPairingLink(openedLink);

  const connect = async (pairingUrl: string) => {
    if (connecting || pairingUrl.trim() === "") return;
    setOwnAttempt(true);
    if (readRelaySetupInput(pairingUrl).kind === "join-link") {
      setSubmitError(
        gt`This link is for a computer. Run it there with ${{ command: "maevis up" }}.`,
      );
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    const outcome = await pairEnvironment(pairingUrl.trim());
    // Tells the next screen whether this device still needs approval.
    if (outcome.ok) await syncRelays();
    if (!mounted.current) return;
    setSubmitting(false);
    setSubmitError(outcome.error);
    void Haptics.notificationAsync(
      outcome.ok
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    );
    if (outcome.ok) props.onConnected();
  };

  if (opened !== null) {
    return (
      <View className="gap-6">
        <SettingsSection
          problem={problem}
          footer={gt`Only continue if you made this link yourself.`}
        >
          <View className="gap-1 px-4 py-4">
            <Text className="text-lg font-maevis-bold text-foreground">{opened.machineName}</Text>
            <Text className="text-sm leading-normal text-foreground-muted">
              {gt`Through the relay at ${{ relay: new URL(opened.relayUrl).host }}`}
            </Text>
          </View>
        </SettingsSection>
        <Button
          label={gt({ context: "verb, connect to a computer" })`Connect`}
          tone="primary"
          fullWidth
          loading={connecting}
          onPress={() => void connect(openedLink)}
        />
      </View>
    );
  }

  return (
    <View className="gap-6">
      <ScanCard
        busy={connecting}
        onLink={(scanned) => {
          setLink(scanned);
          // Scanning the code on a computer's own screen is the whole request.
          void connect(scanned);
        }}
      />
      <SettingsSection title={gt`Or paste the link`} problem={problem}>
        <ListInputRow
          accessibilityLabel={gt`Link`}
          placeholder="https://"
          keyboard="url"
          value={link}
          disabled={connecting}
          returnKeyType="done"
          onChangeText={(value) => {
            setLink(value);
            setSubmitError(null);
            setOwnAttempt(true);
          }}
          onSubmit={(value) => void connect(value)}
        />
      </SettingsSection>
      <Button
        label={gt({ context: "verb, connect to a computer" })`Connect`}
        tone="primary"
        fullWidth
        disabled={link.trim() === ""}
        loading={connecting}
        onPress={() => void connect(link)}
      />
    </View>
  );
}

const SCAN_CARD_HEIGHT = 270;
const SCAN_RETICLE_SIZE = 150;
const SCAN_RETICLE_TOP = 36;
const SCAN_RETICLE_RADIUS = 28;

function ScanCard(props: { readonly busy: boolean; readonly onLink: (link: string) => void }) {
  const gt = useGT();
  const light = useAppearancePreferences().themeAppearance === "light";
  const [permission, requestPermission] = useCameraPermissions();
  const focused = useIsFocused();
  // Parks the camera after a good scan until it is asked for again.
  const [parked, setParked] = useState(false);
  const rejected = useRef(false);
  const cameraActive = permission?.granted === true && focused && !parked && !props.busy;

  const startCamera = async () => {
    const next = await requestPermission();
    if (next.granted) {
      setParked(false);
      return;
    }
    if (next.canAskAgain) return;
    Dialog.alert(
      gt`Camera access needed`,
      gt`Camera access was denied for this app. Open Settings to enable it.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const scan = ({ data }: { readonly data: string }) => {
    if (parked || rejected.current) return;
    const link = extractPairingUrlFromQrPayload(data);
    // Any link goes to the pairing check, which says what is wrong with it.
    if (/^https?:\/\//i.test(link)) {
      setParked(true);
      props.onLink(link);
      return;
    }
    rejected.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    Dialog.alert(gt`This is not a maevis code`, undefined, [
      {
        text: gt`OK`,
        onPress: () => {
          rejected.current = false;
        },
      },
    ]);
  };

  return (
    <Pressable
      accessibilityRole={cameraActive ? undefined : "button"}
      accessibilityLabel={cameraActive ? undefined : gt`Scan QR code`}
      disabled={cameraActive || props.busy}
      onPress={() => void startCamera()}
      className={cn(
        "overflow-hidden rounded-[26px] border-continuous",
        light ? "bg-white" : "bg-black",
      )}
      style={{ height: SCAN_CARD_HEIGHT }}
    >
      <Svg accessibilityElementsHidden height="100%" style={StyleSheet.absoluteFill} width="100%">
        <Defs>
          <RadialGradient id="pairing-scan-backdrop" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={light ? "#f4f4f5" : "#2e2e2e"} />
            <Stop offset="100%" stopColor={light ? "#d9d9dc" : "#0e0e0e"} />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#pairing-scan-backdrop)" height="100%" width="100%" />
      </Svg>

      {cameraActive ? (
        <>
          <CameraView
            active
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={scan}
            style={StyleSheet.absoluteFill}
          />
          <FrostedCutout
            cutoutTop={SCAN_RETICLE_TOP}
            cutoutWidth={SCAN_RETICLE_SIZE}
            cutoutHeight={SCAN_RETICLE_SIZE}
            cutoutRadius={SCAN_RETICLE_RADIUS}
            appearance={light ? "light" : "dark"}
          />
        </>
      ) : null}

      <View
        pointerEvents="none"
        className="absolute inset-x-0 items-center gap-3.5 px-6"
        style={{ top: SCAN_RETICLE_TOP }}
      >
        <View
          className={cn(
            "items-center justify-center gap-2 border-continuous border-[3px]",
            light ? "border-black/70" : "border-white/80",
          )}
          style={{
            borderRadius: SCAN_RETICLE_RADIUS,
            height: SCAN_RETICLE_SIZE,
            width: SCAN_RETICLE_SIZE,
          }}
        >
          {cameraActive ? null : (
            <>
              <SymbolView
                name="qrcode.viewfinder"
                size={44}
                tintColorClassName={light ? "accent-black/60" : "accent-white/70"}
                type="monochrome"
                weight="light"
              />
              <Text
                className={cn(
                  "font-maevis-medium text-sm",
                  light ? "text-black/70" : "text-white/80",
                )}
              >
                <T>Tap to scan</T>
              </Text>
            </>
          )}
        </View>
        <Text className={cn("text-center text-sm", light ? "text-black/70" : "text-white/80")}>
          {gt`On your computer, run ${{ command: "maevis pair" }} or choose Add a device in the app.`}
        </Text>
      </View>
    </Pressable>
  );
}
