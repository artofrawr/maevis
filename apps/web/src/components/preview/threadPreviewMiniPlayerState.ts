import { useAtomValue } from "@effect/atom-react";
import type { DeviceScreenSize } from "@maevis/client-runtime/device/stream";
import { scopedThreadKey } from "@maevis/client-runtime/environment";
import type { ScopedThreadRef } from "@maevis/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { create } from "zustand";

import {
  type PreviewMiniPlayerSource,
  type PreviewMiniPlayerSize,
  type PreviewMiniPlayerState,
  previewMiniPlayerSourceKey,
} from "~/previewMiniPlayerStore";
import type { ChatCanvasPreview } from "../chat/chatCanvasLayout";
import { deviceScreenKey, deviceStreamScreenAtom } from "../device/deviceStreamScreen";
import { resolveDeviceMiniPlayerSourceSize } from "./previewMiniPlayerLayout";

// The source size a resize in progress lays the frame out from, so a source that changes shape
// under a held handle cannot resize the player by itself. It lives outside the player so the chat
// canvas lays out the frame from the same source size the player uses.
export const useHeldSourceSize = create<{
  readonly key: string;
  readonly source: PreviewMiniPlayerSize;
} | null>(() => null);

const NO_DEVICE_SCREEN_ATOM = Atom.make<DeviceScreenSize | null>(null).pipe(
  Atom.withLabel("device-stream-screen:none"),
);

export const miniPlayerSourceSlotKey = (threadRef: ScopedThreadRef, sourceKey: string) =>
  `${scopedThreadKey(threadRef)}\u0000${sourceKey}`;

// The mini player's device stream view, named so the canvas can read the
// screen size that view reports. Not per thread: only the active thread's player
// mounts, so switching threads that float the same device keeps its stream.
export const miniPlayerDeviceViewId = (
  threadRef: ScopedThreadRef,
  source: PreviewMiniPlayerSource,
) =>
  `preview-mini-player\u0000${deviceScreenKey(threadRef.environmentId, source.hostId, source.deviceId)}`;

/** The mini player as the chat canvas lays it out; null when no player renders. */
export function useThreadPreviewCanvasSource(
  threadRef: ScopedThreadRef | null,
  miniPlayer: PreviewMiniPlayerState | null,
): ChatCanvasPreview | null {
  const source = miniPlayer?.source ?? null;
  const sourceKey = source ? previewMiniPlayerSourceKey(source) : null;
  const screen = useAtomValue(
    threadRef && source
      ? deviceStreamScreenAtom(miniPlayerDeviceViewId(threadRef, source))
      : NO_DEVICE_SCREEN_ATOM,
  );
  const heldSource = useHeldSourceSize((state) =>
    threadRef && sourceKey !== null && state?.key === miniPlayerSourceSlotKey(threadRef, sourceKey)
      ? state.source
      : null,
  );
  if (!miniPlayer || !source || sourceKey === null) return null;
  return {
    key: sourceKey,
    width: miniPlayer.width,
    position: miniPlayer.position,
    source: heldSource ?? resolveDeviceMiniPlayerSourceSize(source.platform, screen),
  };
}
