import { thrownErrorMessage } from "@maevis/client-runtime/errors";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useRunningAppVersion } from "../../state/desktopUpdate";
import { InlineButton } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function AboutVersionTitle() {
  const version = useRunningAppVersion();
  const { copyToClipboard } = useCopyToClipboard<void>({
    target: {
      target: "version",
      unavailableMessage: "Clipboard API is unavailable while copying version.",
      failureMessage: "Failed to copy version to the clipboard.",
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not copy version",
          description: thrownErrorMessage(error),
        }),
      );
    },
  });

  return (
    <span className="inline-flex items-baseline gap-2">
      <span>Version</span>
      <code className="text-2xs font-medium">
        <SharedTooltipTrigger
          render={
            <InlineButton
              tone="muted"
              aria-label={`Copy version ${version}`}
              onClick={() => copyToClipboard(version, undefined)}
            >
              {version}
            </InlineButton>
          }
          label={<>Copy version</>}
        />
      </code>
    </span>
  );
}
