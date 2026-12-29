import {
  threadRuntimeCanArchive,
  type ThreadRuntimeSummary,
} from "@maevis/client-runtime/state/models";

export function threadCanArchive(runtime: ThreadRuntimeSummary | null | undefined): boolean {
  return threadRuntimeCanArchive(runtime);
}
