import {
  connectionStatusText,
  type EnvironmentConnectionPresentation,
} from "@maevis/client-runtime/connection";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";

export function environmentStatusText(connection: EnvironmentConnectionPresentation): string {
  const error = connection.error;
  return connection.phase === "unsupported" && error !== null
    ? error
    : connectionStatusText(connection);
}

export function computerStatusText(environment: ConnectedEnvironmentSummary): string {
  if (!environment.isEnabled && environment.connectionState !== "unsupported") {
    return "Off";
  }
  return environmentStatusText({
    phase: environment.connectionState,
    error: environment.connectionError,
    traceId: environment.connectionErrorTraceId,
  });
}
