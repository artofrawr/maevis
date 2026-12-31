import { Button } from "../../components/ui/Button";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ConnectionTraceId } from "./ConnectionTraceId";
import {
  type EnvironmentConnectionPhase,
  type EnvironmentConnectionPresentation,
} from "@maevis/client-runtime/connection";
import { SymbolView } from "../../components/ui/AppSymbol";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

function noticeTitle(phase: EnvironmentConnectionPhase, environmentLabel: string): string {
  const environment = environmentLabel;
  switch (phase) {
    case "offline":
      return "You are offline";
    case "connecting":
      return `Connecting to ${environment}...`;
    case "reconnecting":
      return `Reconnecting to ${environment}...`;
    case "unsupported":
      return "Client not supported";
    case "error":
      return `${environment} is unavailable`;
    case "available":
      return `${environment} is disconnected`;
    case "connected":
      return "";
  }
}

type ConnectionNoticeResource = "preview" | "review" | "terminal";

const OFFLINE_DETAIL = {
  preview: "Cached data remains available. The preview will load when your connection returns.",
  review: "Cached data remains available. The review will load when your connection returns.",
  terminal: "Cached data remains available. The terminal will load when your connection returns.",
} satisfies Record<ConnectionNoticeResource, string>;

const CONNECTING_DETAIL = {
  preview: "The preview will load as soon as the environment is ready.",
  review: "The review will load as soon as the environment is ready.",
  terminal: "The terminal will load as soon as the environment is ready.",
} satisfies Record<ConnectionNoticeResource, string>;

const RECONNECT_DETAIL = {
  preview: "Reconnect the environment to load the preview.",
  review: "Reconnect the environment to load the review.",
  terminal: "Reconnect the environment to load the terminal.",
} satisfies Record<ConnectionNoticeResource, string>;

function noticeDetail(
  phase: EnvironmentConnectionPhase,
  resource: ConnectionNoticeResource,
  error: string | null,
): string {
  if (error) {
    return phase === "reconnecting" ? `The app will keep retrying automatically. ${error}` : error;
  }

  switch (phase) {
    case "offline":
      return OFFLINE_DETAIL[resource];
    case "connecting":
    case "reconnecting":
      return CONNECTING_DETAIL[resource];
    case "unsupported":
      return "Use compatible versions of the app and server to connect.";
    case "available":
    case "error":
      return RECONNECT_DETAIL[resource];
    case "connected":
      return "";
  }
}

export function EnvironmentConnectionNotice(props: {
  readonly environmentLabel: string;
  readonly connection: EnvironmentConnectionPresentation;
  readonly resource: ConnectionNoticeResource;
  readonly onRetry: () => void;
}) {
  const isRetrying =
    props.connection.phase === "connecting" || props.connection.phase === "reconnecting";

  return (
    <View className="flex-1 items-center justify-center px-8">
      <View className="max-w-[320px] items-center gap-3">
        {isRetrying ? (
          <AppActivityIndicator size="small" colorClassName={"accent-icon-muted"} />
        ) : (
          <SymbolView
            name={props.connection.phase === "offline" ? "wifi.slash" : "bolt.horizontal.circle"}
            size={24}
            tintColorClassName={"accent-icon-muted"}
            type="monochrome"
          />
        )}

        <Text className="text-center text-lg font-maevis-bold text-foreground">
          {noticeTitle(props.connection.phase, props.environmentLabel)}
        </Text>
        <Text className="text-center text-sm leading-normal text-foreground-muted">
          {noticeDetail(props.connection.phase, props.resource, props.connection.error)}
          {props.connection.traceId ? (
            <ConnectionTraceId traceId={props.connection.traceId} />
          ) : null}
        </Text>

        {props.connection.phase !== "offline" && props.connection.phase !== "unsupported" ? (
          <View className="mt-1">
            <Button label="Retry now" tone="secondary" onPress={props.onRetry} />
          </View>
        ) : null}
      </View>
    </View>
  );
}
