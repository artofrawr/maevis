import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { type ComputerJoin, relaySetupStateAtom } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import { useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { relaySetup } from "../../state/relaySetup";
import { useAtomCommand } from "../../state/use-atom-command";
import { ShareButtons } from "../connection/ShareableLink";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { leaveSettingsPage } from "./settings-navigation";

/** Shows the one command that brings a new computer onto the relay, and waits for it to arrive. */
export function SettingsAddComputerRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const setup = useAtomValue(relaySetupStateAtom);
  const readyUrl = setup?.kind === "ready" ? setup.relayUrl : null;
  // A relay that stops answering for a moment keeps the link that is already shown.
  const [relayUrl, setRelayUrl] = useState(readyUrl);
  if (relayUrl === null && readyUrl !== null) setRelayUrl(readyUrl);
  const createJoin = useAtomCommand(relaySetup.createComputerJoin, { reportFailure: false });
  // The link lets a computer in, so it lives only in this screen's state.
  const [join, setJoin] = useState<ComputerJoin | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = (result: Awaited<ReturnType<typeof createJoin>>) => {
    if (result._tag === "Success") return setJoin(result.value);
    if (isAtomCommandInterrupted(result)) return;
    setError(
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`Could not make a link. Try again.`,
    );
  };
  const inviteAgain = (url: string) => {
    setJoin(null);
    setError(null);
    void createJoin(url).then(show);
  };
  const inviteOnOpen = useEffectEvent((url: string) => void createJoin(url).then(show));
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- asks the relay for the link this screen was opened to show
  useEffect(() => {
    if (relayUrl !== null) inviteOnOpen(relayUrl);
  }, [relayUrl]);

  return (
    <SettingsScreen title={gt`Add a computer`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {relayUrl === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>Connect this device to your relay first.</T>
          </Text>
        ) : join !== null ? (
          <Invitation join={join} onNewLink={() => inviteAgain(relayUrl)} />
        ) : error !== null ? (
          <View className="gap-4">
            <Text accessibilityRole="alert" className="px-2 text-base text-danger-foreground">
              {error}
            </Text>
            <Button label={gt`Try again`} fullWidth onPress={() => inviteAgain(relayUrl)} />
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

function Invitation(props: { readonly join: ComputerJoin; readonly onNewLink: () => void }) {
  const { join } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const arrival = AsyncResult.getOrElse(useAtomValue(relaySetup.computerArrival(join)), () => null);
  if (arrival?.kind === "arrived") {
    return (
      <View accessibilityLiveRegion="polite" className="items-center gap-5 py-8">
        <SymbolView
          name="checkmark.circle.fill"
          size={44}
          tintColorClassName="accent-primary-text"
          type="monochrome"
        />
        <Text className="text-center text-xl font-maevis-bold text-foreground">
          {gt`${{ computer: arrival.label }} is ready`}
        </Text>
        <Button
          label={gt`Done`}
          tone="primary"
          fullWidth
          onPress={() =>
            leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments")
          }
        />
      </View>
    );
  }
  if (arrival?.kind === "expired") {
    return (
      <View accessibilityLiveRegion="polite" className="gap-4">
        <Text className="px-2 text-base text-foreground">
          <T>This link has expired.</T>
        </Text>
        <Button label={gt`New link`} tone="primary" fullWidth onPress={props.onNewLink} />
      </View>
    );
  }
  return (
    <>
      <SettingsSection
        title={gt`Run this on the new computer`}
        footer={gt`Install ${{ product: "maevis" }} there first, from ${{ site: "maevis.ai" }}. The command works once, for 15 minutes.`}
      >
        <Text selectable className="px-4 py-4 font-mono text-sm leading-normal text-foreground">
          {join.command}
        </Text>
      </SettingsSection>
      <ShareButtons text={join.command} target="join command" />
      <View
        accessible
        accessibilityLiveRegion="polite"
        className="flex-row items-center justify-center gap-2.5"
      >
        <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        <Text className="text-base text-foreground-muted">
          <T>Waiting for the computer…</T>
        </Text>
      </View>
    </>
  );
}
