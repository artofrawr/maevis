import type { ThreadSyncPhase } from "@maevis/client-runtime/state/threads";

export function threadSyncLabel(phase: ThreadSyncPhase): string {
  switch (phase) {
    case "loading":
      return "Loading messages...";
    case "syncing":
      return "Syncing messages...";
    case "failed":
      return "Could not sync messages";
  }
}
