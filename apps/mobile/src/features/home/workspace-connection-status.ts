import * as Workspace from "@maevis/client-runtime/state/workspace";
import type { WorkspaceState } from "../../state/workspaceModel";

export type { WorkspaceConnectionStatusPresentation } from "@maevis/client-runtime/state/workspace";

export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  syncingRows = false,
  quietSync = false,
) {
  return Workspace.workspaceConnectionStatusPresentation(state, syncingRows, quietSync);
}
