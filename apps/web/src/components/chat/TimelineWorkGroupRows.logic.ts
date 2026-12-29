import { toServerClock } from "@maevis/client-runtime/clock";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@maevis/shared/orchestrationTimingCopy";
import type { M } from "gt-react";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, Date.now()) - startedAtMs, m);
}
