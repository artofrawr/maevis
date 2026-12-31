import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";

export function useWorkspaceCompose() {
  const workspace = useWorkspaceTabControls();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  if (!workspace) return null;
  return { label: "New chat", onPress: startNewTask } as const;
}
