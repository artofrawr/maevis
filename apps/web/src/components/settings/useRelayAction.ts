import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import { useMessages } from "gt-react";
import { useState } from "react";

import { stackedThreadToast, toastManager } from "../ui/toast";

export function useReportError() {
  const m = useMessages();
  return (title: string, error: unknown) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: errorDisplayMessage(error, m) ?? String(error),
      }),
    );
}

/** Runs one change to a relay at a time and shows why it failed. */
export function useRelayAction() {
  const reportError = useReportError();
  const [busy, setBusy] = useState(false);
  const run = async (failureTitle: string, action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      reportError(failureTitle, error);
    }
    setBusy(false);
  };
  return { busy, run };
}

/** A command's value; throws what made it fail. Null when it was cancelled. */
export function commandValue<A>(result: AtomCommandResult<A, unknown>): A | null {
  if (result._tag === "Success") return result.value;
  if (isAtomCommandInterrupted(result)) return null;
  throw squashAtomCommandFailure(result);
}
