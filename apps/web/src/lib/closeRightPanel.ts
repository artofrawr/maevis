import type { ScopedThreadRef } from "@maevis/contracts/environment";

import {
  floatPanelSurfaceOnClose,
  panelSurfaceMiniPlayerSource,
} from "../components/preview/agentOpenedPreviews";
import { getClientSettings } from "../hooks/useSettings";
import { type RightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { readLoadedDeviceState } from "../state/device";

/**
 * Closes the thread's panel, floating the device that `activeSurface` shows.
 */
export function closeRightPanel(
  threadRef: ScopedThreadRef,
  activeSurface: RightPanelSurface | null,
): void {
  const source = panelSurfaceMiniPlayerSource(activeSurface);
  if (source) {
    floatPanelSurfaceOnClose(threadRef, source, {
      autoShowFloatingPreview: getClientSettings().browserAutoShowFloatingPreview,
      deviceState: readLoadedDeviceState(threadRef.environmentId),
    });
  }
  const panels = useRightPanelStore.getState();
  panels.setMaximized(threadRef, false);
  panels.close(threadRef);
}
