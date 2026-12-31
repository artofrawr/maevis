import { toServerClock } from "@maevis/client-runtime/clock";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@maevis/shared/orchestrationTiming";

export function formatWorkingTimerNow(startIso: string, environmentId: EnvironmentId): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, Date.now()) - startedAtMs);
}
