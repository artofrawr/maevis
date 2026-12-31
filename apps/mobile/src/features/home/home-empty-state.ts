import * as Workspace from "@maevis/client-runtime/state/workspace";
import type { WorkspaceState } from "../../state/workspaceModel";

export type { HomeEmptyState } from "@maevis/client-runtime/state/workspace";

export function deriveHomeEmptyState(catalogState: WorkspaceState, projectCount: number) {
  return Workspace.deriveHomeEmptyState(catalogState, projectCount);
}
