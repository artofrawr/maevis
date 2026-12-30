import { useNavigation, StackActions, type StaticScreenProps } from "@react-navigation/native";
import { relaySetupStateAtom } from "@maevis/client-runtime/state/relay-setup";
import { readPairingLink } from "@maevis/relay-link";
import { useGT } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { leaveSettingsPage, openSettings } from "../settings/settings-navigation";
import { ConnectForm } from "./ConnectForm";
import { pairingLinksAllowed } from "./devAutoConnect";

type ConnectionsNewRouteParams = {
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
};

/** Opened by a pairing link, and from the computers page to use another one. */
export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // Store builds take only relay links, so no link can supply an attacker-chosen host and token.
  const linkedUrl = route.params?.pairingUrl?.trim() ?? "";
  const openedLink = pairingLinksAllowed() || readPairingLink(linkedUrl) !== null ? linkedUrl : "";

  const finish = () => {
    if (!navigation.isFocused()) return;
    if (appAtomRegistry.get(relaySetupStateAtom)?.kind === "waiting") {
      openSettings(navigation, "SettingsEnvironments");
    } else if (!navigation.canGoBack()) {
      // Replacing with Home would nest it inside any sheet below; return to the opener.
      navigation.dispatch(StackActions.replace("Home"));
    } else {
      leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
    }
  };

  return (
    <SettingsScreen title={gt`Connect a computer`}>
      <ScreenScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {/* A new link replaces whatever the form held. */}
        <ConnectForm key={openedLink} openedLink={openedLink} onConnected={finish} />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
