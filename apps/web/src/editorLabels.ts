import { EDITORS, type EditorId } from "@maevis/contracts/editor";

import { getLocalFileManagerName } from "~/lib/utils";

const editorLabels = new Map<EditorId, string>(EDITORS.map((editor) => [editor.id, editor.label]));

// Desktop uses the contract label to find Cursor.app and the Windows install directory.
export function editorDisplayName(editorId: EditorId, shiftHeld = false) {
  if (editorId === "cursor" && !shiftHeld) return "Grok Build";
  return editorLabels.get(editorId) ?? "Editor";
}

export function editorLabelForPlatform(
  editorId: EditorId,
  platform: string,
  shiftHeld = false,
): string {
  if (editorId === "file-manager") {
    return getLocalFileManagerName(platform);
  }

  return editorDisplayName(editorId, shiftHeld);
}

export function openInEditorMenuLabel(editorId: EditorId | null): string {
  return editorId === null || editorId === "file-manager"
    ? "Open in editor"
    : `Open in ${editorDisplayName(editorId)}`;
}
