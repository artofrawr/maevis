import { toServerClock } from "@maevis/client-runtime/clock";
import {
  formatProviderSubagentStatus,
  type ProviderSubagentStatus,
} from "@maevis/client-runtime/state/thread-execution";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { isOrchestrationV2WorkActive } from "@maevis/contracts/orchestrationV2";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { Button } from "../../components/ui/Button";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { useVisibleSecondClock } from "./use-visible-second-clock";

export function ProviderSubagentBar(props: {
  readonly provider: { readonly driver: string; readonly iconUrl?: string | undefined } | null;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly environmentId: EnvironmentId;
  readonly status: ProviderSubagentStatus | null;
  readonly onOpenParent: (() => void) | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { status } = props;
  const live = status !== null && isOrchestrationV2WorkActive(status.status);
  const nowMs = toServerClock(props.environmentId, useVisibleSecondClock(live));
  const visibleStatus = formatProviderSubagentStatus(status, nowMs, messages);
  const statusLabel = live
    ? formatProviderSubagentStatus({ ...status, startedAt: null }, 0, messages)
    : visibleStatus;
  const modelDescription =
    props.effortLabel === null ? props.modelLabel : `${props.modelLabel}, ${props.effortLabel}`;

  return (
    <ReadOnlyComposerBar>
      <View
        accessible
        accessibilityLabel={gt`${{ modelDescription }} subagent, ${{ statusLabel }}. It runs on its own and cannot take messages.`}
        className="min-w-0 flex-1 gap-0.5"
      >
        <View className="min-w-0 flex-row items-center gap-1.5">
          {props.provider ? (
            <ProviderIcon
              iconUrl={props.provider.iconUrl}
              provider={props.provider.driver}
              size={16}
            />
          ) : null}
          <Text
            numberOfLines={1}
            className="min-w-0 shrink font-maevis-bold text-sm text-foreground"
          >
            {props.modelLabel}
          </Text>
          {props.effortLabel === null ? null : (
            <Text
              numberOfLines={1}
              className="shrink-0 font-sans text-sm text-foreground-secondary"
            >
              {props.effortLabel}
            </Text>
          )}
        </View>
        <Text
          numberOfLines={1}
          className="font-sans text-xs text-foreground-secondary"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {visibleStatus}
        </Text>
      </View>
      {props.onOpenParent ? (
        <Button label={gt`Open parent`} tone="secondary" onPress={props.onOpenParent} />
      ) : null}
    </ReadOnlyComposerBar>
  );
}
