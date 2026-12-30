/// <reference types="vite-plus/client" />

import type { ThreadId } from "@maevis/contracts/baseSchemas";
import type { DesktopBridge } from "@maevis/contracts/ipc";

interface ImportMetaEnv {
  readonly VITE_HTTP_URL: string;
  readonly VITE_WS_URL: string;
  readonly VITE_RELEASE_CHANNEL: string;
  readonly MAEVIS_DESKTOP_UPDATE_REPOSITORY: string;
  readonly APP_VERSION: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare global {
  interface Window {
    desktopBridge?: DesktopBridge;
    /** Dev builds only, from DevReplayHost. Agents call these from the browser console. */
    maevisDev?: {
      readonly replayScenarios: () => ReadonlyArray<string>;
      readonly replay: (scenario?: string) => Promise<ThreadId>;
      readonly addComputer: (pairingUrl: string) => Promise<void>;
    };
  }
}
