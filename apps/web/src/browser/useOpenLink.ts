import type { ScopedThreadRef } from "@maevis/contracts/environment";

import { useOpenInSystemBrowser } from "./useOpenInSystemBrowser";

/** Opens a link from a thread; rejects when the system browser cannot reach it. */
export const useOpenLink = (threadRef: ScopedThreadRef | null | undefined) =>
  useOpenInSystemBrowser(threadRef?.environmentId ?? null);
