import type { MouseEvent as ReactMouseEvent } from "react";

const isThumbButton = (event: ReactMouseEvent) => event.button === 3 || event.button === 4;

export function preventThumbButtonFocus(event: ReactMouseEvent) {
  if (isThumbButton(event)) event.preventDefault();
}

// Chromium runs app-router history on a thumb-button mouseup unless it is cancelled.
export function cancelThumbButtonNavigation(event: ReactMouseEvent) {
  if (isThumbButton(event)) event.preventDefault();
}
