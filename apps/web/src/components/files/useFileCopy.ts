import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { DesktopCopyFileInput } from "@maevis/contracts/ipc";
import { fileBasename, resolveWorkspaceFilePath } from "@maevis/shared/path";

import { readHostEnvironmentId } from "~/state/primaryEnvironment";

import { toastManager } from "../ui/toast";
import { useFileUrl } from "./useFileUrl";

/** Only the desktop app can put a file itself on the OS clipboard; a browser tab cannot. */
export function canCopyFiles(): boolean {
  return typeof window !== "undefined" && typeof window.desktopBridge?.copyFile === "function";
}

// Resolving a slow remote file must not overwrite a copy the user made after it.
let latestCopy = 0;

/** Copies the file and reports it in a toast, at once for a file that has to download first. */
export async function copyFileToClipboard(
  environmentId: EnvironmentId | null,
  source: () => Promise<Omit<DesktopCopyFileInput, "environmentId">>,
): Promise<void> {
  const copy = ++latestCopy;
  let toast: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (environmentId === null || environmentId !== readHostEnvironmentId()) {
    toast = toastManager.add({
      type: "loading",
      title: "Downloading file…",
      description: "You can paste it when the download finishes.",
    });
  } else {
    timer = setTimeout(() => {
      if (copy !== latestCopy) return;
      toast = toastManager.add({ type: "loading", title: "Copying file…" });
    }, 300);
  }
  try {
    const file = await source();
    const result =
      copy === latestCopy
        ? await window.desktopBridge?.copyFile?.({ ...file, environmentId })
        : "superseded";
    clearTimeout(timer);
    if (result === "superseded") {
      if (toast !== undefined) toastManager.close(toast);
      return;
    }
    if (result !== "copied") {
      throw new Error(
        result === "web-page"
          ? "This link returned a web page instead of media. Open the original URL."
          : result === "write-failed"
            ? "The file could not be saved on this computer. Check its free disk space."
            : result === "fetch-failed"
              ? "The file could not be fetched. Check the connection and try again."
              : "Please try again.",
      );
    }
    toastManager.add({
      id: toast,
      type: "success",
      title: "File copied",
      description: file.name,
    });
  } catch (cause) {
    clearTimeout(timer);
    if (copy !== latestCopy) {
      if (toast !== undefined) toastManager.close(toast);
      return;
    }
    toastManager.add({
      id: toast,
      type: "error",
      title: "Could not copy file",
      description: errorDisplayMessage(cause) ?? "Please try again.",
    });
  }
}

/** Null where copying cannot work, so callers hide the action. */
export function useFileCopy(environmentId: EnvironmentId | null) {
  const fileUrl = useFileUrl(environmentId);
  if (fileUrl === null || !canCopyFiles()) return null;
  return (cwd: string, filePath: string | Promise<string>) =>
    void copyFileToClipboard(environmentId, async () => {
      const requested = await filePath;
      const path = resolveWorkspaceFilePath(requested, cwd);
      const url = await fileUrl(cwd, requested);
      return { path, url, name: fileBasename(path) };
    });
}
