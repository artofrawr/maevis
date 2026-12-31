import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { DEFAULT_FOLLOW_UP_BEHAVIOR, type FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  mobilePreferencesAtom,
  resizeImageAttachmentsFromPreferences,
  saveMobilePreferences,
} from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { SettingsScreen } from "./components/SettingsScreen";

const FOLLOW_UP_OPTIONS: ReadonlyArray<{
  readonly behavior: FollowUpBehavior;
  readonly label: string;
  readonly description: string;
}> = [
  {
    behavior: "queue",
    label: "Queue",
    description: "Your message waits and runs after the current turn finishes.",
  },
  {
    behavior: "steer",
    label: "Steer",
    description: "Your message reaches the agent right away, changing what it is working on.",
  },
];

export function SettingsFollowUpRouteScreen() {
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedBehavior = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR)
    : null;
  const streamingHapticsEnabled = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.streamingHapticsEnabled === true
    : false;
  const openThreadsAtLastUserMessage = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.openThreadsAtLastUserMessage === true
    : false;
  const resizeImageAttachments = AsyncResult.isSuccess(preferencesResult)
    ? resizeImageAttachmentsFromPreferences(preferencesResult.value)
    : true;

  const content = (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-6 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <View className="gap-3">
        <SettingsSection title="While the agent is running">
          {FOLLOW_UP_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.behavior}
              label={option.label}
              description={option.description}
              selected={selectedBehavior === option.behavior}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences({ followUpBehavior: option.behavior });
              }}
            />
          ))}
        </SettingsSection>
        <Text className="px-2 text-sm text-foreground-muted">
          Long-press the send button to use the other option for a single message. With a hardware
          keyboard, hold {Platform.OS === "android" ? "Ctrl" : "Command"} while sending.
        </Text>
      </View>
      <SettingsSection title="Opening threads">
        <SettingsSwitchRow
          label="Open threads at your last message"
          subtitle="Show your last message at the top with the reply below it, instead of jumping to the end."
          value={openThreadsAtLastUserMessage}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ openThreadsAtLastUserMessage: value });
          }}
        />
      </SettingsSection>
      <SettingsSection title="Attachments">
        <SettingsSwitchRow
          label="Resize image attachments"
          subtitle="Scale attached images to at most 2000px on the longest edge. Turn off to keep original dimensions up to 10 MB; some providers reject oversized images in long threads."
          value={resizeImageAttachments}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ resizeImageAttachments: value });
          }}
        />
      </SettingsSection>
      <SettingsSection title="Feedback">
        <SettingsSwitchRow
          label="Streaming haptics"
          subtitle="Vibrate while replies stream in."
          value={streamingHapticsEnabled}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ streamingHapticsEnabled: value });
          }}
        />
      </SettingsSection>
    </ScrollView>
  );

  return <SettingsScreen title="Chat">{content}</SettingsScreen>;
}
