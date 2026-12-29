import type { RelayView } from "@maevis/relay-link";
import { create } from "zustand";

/** What each relay last showed this device. Null until the first answer. */
export const useRelayViews = create<{ readonly views: ReadonlyArray<RelayView> | null }>(() => ({
  views: null,
}));
