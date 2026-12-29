export const FILE_PREVIEW_DIALOG_ID = "file-preview-dialog";

/** `doc` is the window to ask about: each thread pop-out has its own focus. */
export function isPreviewFocused(doc: Document = document): boolean {
  // The file dialog is modal: keys pressed in a menu over it are not for the chat behind it either.
  // Looked up by id because this runs on key presses, where a selector would walk the whole thread.
  if (doc.getElementById(FILE_PREVIEW_DIALOG_ID)) return true;
  const activeElement = doc.activeElement;
  if (!(activeElement instanceof HTMLElement)) return false;
  if (!activeElement.isConnected) return false;
  // A side chat shares the preview's right panel but is a chat, not the preview.
  return (
    activeElement.closest("[data-preview-panel-mode]") !== null &&
    activeElement.closest("[data-side-chat-pane]") === null
  );
}

export function isPanelFindAvailable(): boolean {
  const panel = document.activeElement?.closest("[data-preview-panel-mode]");
  if (!panel) return false;
  return Array.from(panel.querySelectorAll("[data-panel-find-responder]")).some(
    (responder) => responder.getClientRects().length > 0,
  );
}
