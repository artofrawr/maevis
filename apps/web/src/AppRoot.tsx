import { RouterProvider } from "@tanstack/react-router";
import { isElectron } from "./env";
import { startDesktopUpdateLaunchNotice } from "./components/sidebar/updateEverythingRun";
import { useEffect, useState } from "react";

import { startBackgroundThreadAnnouncements } from "./components/BackgroundThreadAnnouncer";
import { startHostFreezeToasts } from "./components/HostFreezeToastCoordinator";
import { startLegacyThreadMigrationToast } from "./components/LegacyThreadMigrationToast";
import { startPermissionUpdateNotices } from "./components/PermissionUpdateNotice";
import { startGuideRunNotifications } from "./components/pullRequest/guide/PullRequestGuideRunCoordinator";
import { installChatRouteCommands } from "./shortcuts/chatRouteCommands";
import { installCommandPaletteCommands } from "./shortcuts/commandPaletteCommands";
import { appAtomRegistry } from "./rpc/atomRegistry";

import { QuitHoldOverlay } from "./components/QuitHoldOverlay";
import { Alert, AlertTitle } from "./components/ui/alert";
import { Kbd } from "./components/ui/kbd";
import { isMacPlatform } from "./lib/utils";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import type { AppRouter } from "./router";

function AppNotifications({ router }: { readonly router: AppRouter }) {
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- Start router-bound notifications and shortcuts for the life of the app.
  useEffect(() => {
    const stop = [
      installChatRouteCommands(router),
      installCommandPaletteCommands(router),
      startBackgroundThreadAnnouncements(appAtomRegistry, router),
      startHostFreezeToasts(),
      startLegacyThreadMigrationToast(),
      startPermissionUpdateNotices(router),
      startGuideRunNotifications(appAtomRegistry, router),
    ];
    if (isElectron) stop.push(startDesktopUpdateLaunchNotice());
    return () => {
      for (const unsubscribe of stop) unsubscribe();
    };
  }, [router]);
  return null;
}

function FullscreenExitHint() {
  const [visible, setVisible] = useState(false);
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- Listen for native window fullscreen transitions.
  useEffect(() => {
    let timer: number | undefined;
    const onFullscreenChange = (fullscreen: boolean) => {
      window.clearTimeout(timer);
      const show = fullscreen && !document.fullscreenElement;
      setVisible(show);
      if (show) timer = window.setTimeout(() => setVisible(false), 3000);
    };
    const bridge = window.desktopBridge;
    const unsubscribe = bridge?.onWindowFullscreenStateChange?.(onFullscreenChange);
    if (bridge?.getWindowFullscreenState?.()) onFullscreenChange(true);
    return () => {
      window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, []);

  if (!visible) return null;
  return (
    <div
      popover="manual"
      ref={(hint) => hint?.showPopover()}
      className="pointer-events-none fixed inset-x-0 top-16 bottom-auto mx-auto overflow-visible border-0 bg-transparent p-0"
    >
      <Alert role="status" surface="glass">
        <AlertTitle>
          Exit full screen <Kbd>F11</Kbd>
        </AlertTitle>
      </Alert>
    </div>
  );
}

export function AppRoot({ router }: { readonly router: AppRouter }) {
  return (
    <AppAtomRegistryProvider>
      <AppNotifications router={router} />
      <RouterProvider router={router} />
      <QuitHoldOverlay />
      {isElectron && !isMacPlatform(navigator.platform) ? <FullscreenExitHint /> : null}
    </AppAtomRegistryProvider>
  );
}
