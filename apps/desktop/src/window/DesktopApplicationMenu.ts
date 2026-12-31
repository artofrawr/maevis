import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { desktopDownloadPage } from "@maevis/shared/cliRelease";
import * as Electron from "electron";

import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import { pickCustomFrontend } from "./DesktopFrontendPicker.ts";
import * as DesktopWindow from "./DesktopWindow.ts";

export class DesktopApplicationMenuActionError extends Schema.TaggedError<DesktopApplicationMenuActionError>()(
  "DesktopApplicationMenuActionError",
  {
    action: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop menu action "${this.action}" failed.`;
  }
}

export class DesktopApplicationMenu extends Context.Service<
  DesktopApplicationMenu,
  {
    /** For dialogs shown before the menu exists. */
    readonly configure: Effect.Effect<void>;
  }
>()("@maevis/desktop/window/DesktopApplicationMenu") {}

type DesktopApplicationMenuRuntimeServices =
  | DesktopUpdates.DesktopUpdates
  | DesktopWindow.DesktopWindow
  | ElectronShell.ElectronShell
  | DesktopEnvironment.DesktopEnvironment
  | ElectronWindow.ElectronWindow
  | ElectronDialog.ElectronDialog;

const { logInfo: logUpdaterInfo } = makeComponentLogger("desktop-updater");

const { logError: logMenuError } = makeComponentLogger("desktop-menu");

const dispatchMenuAction = Effect.fn("desktop.menu.dispatchMenuAction")(function* (
  action: string,
): Effect.fn.Return<void, DesktopWindow.DesktopWindowError, DesktopWindow.DesktopWindow> {
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.dispatchMenuAction(action, {
    reveal: action !== "paste-as-text",
  });
});

const zoomMainWindow = Effect.fn("desktop.menu.zoomMainWindow")(function* (
  direction: DesktopWindow.MainWindowZoomDirection,
): Effect.fn.Return<void, never, DesktopWindow.DesktopWindow> {
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.zoomMain(direction);
});

const runMainContentsCommand = Effect.fn("desktop.menu.runMainContentsCommand")(function* (
  command: DesktopWindow.MainWindowContentsCommand,
): Effect.fn.Return<void, never, DesktopWindow.DesktopWindow> {
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.runMainContentsCommand(command);
});

const checkForUpdatesFromMenu = Effect.fn("desktop.menu.checkForUpdates")(function* (
  checkLock: Semaphore.Semaphore,
) {
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const checked = yield* updates.check("menu").pipe(
    Effect.andThen(
      // Another check may already be running. A background one can go on to download what it
      // found, so read the state a moment later instead of on the first change.
      Effect.repeat(updates.getState, {
        while: ({ status }) => status === "checking",
        schedule: Schedule.spaced("1 second"),
        times: 90,
      }),
    ),
    checkLock.withPermitsIfAvailable(1),
  );
  // While an earlier click waits, show what is known now. "checking" has no dialog of its own.
  let updateState = Option.isSome(checked) ? checked.value : yield* updates.getState;
  while (updateState.status === "downloaded") {
    const version = updateState.downloadedVersion ?? updateState.availableVersion;
    const { response } = yield* electronDialog.showMessageBox({
      type: "info",
      title: "Update ready",
      message:
        version === null
          ? "A new version of Maevis is ready to install."
          : `Maevis ${version} is ready to install.`,
      detail: "Maevis will restart to install it. Any running tasks will be interrupted.",
      buttons: ["Restart", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return;
    if (version === null) return yield* updates.install.pipe(Effect.asVoid);
    const result = yield* updates.installPrepared(version);
    if (result.accepted || result.state.downloadedVersion === version) return;
    updateState = result.state;
  }

  if (updateState.status === "up-to-date") {
    yield* electronDialog.showMessageBox({
      type: "info",
      title: "You're up to date!",
      message: `Maevis ${updateState.currentVersion} is currently the newest version available.`,
      buttons: ["OK"],
    });
  } else if (updateState.status === "manual" && updateState.availableVersion) {
    const { response } = yield* electronDialog.showMessageBox({
      type: "info",
      title: "Manual update required",
      message: `Maevis ${updateState.availableVersion} is available.`,
      detail:
        "This copy can’t install updates. Run the AppImage directly or install the .deb on Ubuntu or Debian.",
      buttons: ["Open downloads", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      const shell = yield* ElectronShell.ElectronShell;
      yield* shell.openExternal(desktopDownloadPage(updateState.channel));
    }
  } else if (updateState.status === "available") {
    const { response } = yield* electronDialog.showMessageBox({
      type: "info",
      title: "Update available",
      message:
        updateState.availableVersion === null
          ? "A new version of Maevis is available."
          : `Maevis ${updateState.availableVersion} is available.`,
      detail: `You're running Maevis ${updateState.currentVersion}.`,
      buttons: ["Download", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) yield* updates.download;
  } else if (updateState.status === "downloading") {
    yield* electronDialog.showMessageBox({
      type: "info",
      title: "Update downloading",
      message:
        updateState.availableVersion === null
          ? "A new version of Maevis is already downloading."
          : `Maevis ${updateState.availableVersion} is already downloading.`,
      buttons: ["OK"],
    });
  } else if (updateState.status === "error") {
    yield* electronDialog.showMessageBox({
      type: "warning",
      title: "Update check failed",
      message: "Could not check for updates.",
      detail: updateState.message ?? "An unknown error occurred. Please try again later.",
      buttons: ["OK"],
    });
  }
});

const handleCheckForUpdatesClick = Effect.fn("desktop.menu.handleCheckForUpdatesClick")(function* (
  checkLock: Semaphore.Semaphore,
) {
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const disabledReason = yield* updates.disabledReason;
  if (Option.isSome(disabledReason)) {
    yield* logUpdaterInfo("manual update check requested, but updates are disabled", {
      disabledReason: disabledReason.value,
    });
    yield* electronDialog.showMessageBox({
      type: "info",
      title: "Updates unavailable",
      message: "Automatic updates are not available right now.",
      detail: disabledReason.value,
      buttons: ["OK"],
    });
    return;
  }

  // Opening a window before backend confirmation can strand it on failed auth bootstrap.
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.activate;
  yield* checkForUpdatesFromMenu(checkLock);
});

/** @public */
export const make = Effect.gen(function* () {
  const electronMenu = yield* ElectronMenu.ElectronMenu;
  const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const context = yield* Effect.context<DesktopApplicationMenuRuntimeServices>();
  const runPromise = Effect.runPromiseWith(context);
  const runFork = Effect.runForkWith(context);
  const runSync = Effect.runSyncWith(context);
  const updateCheckLock = yield* Semaphore.make(1);

  const runMenuEffect = <E>(
    action: string,
    effect: Effect.Effect<void, E, DesktopApplicationMenuRuntimeServices>,
  ) => {
    void runPromise(
      effect.pipe(
        Effect.annotateLogs({ action }),
        Effect.withSpan("desktop.menu.action"),
        Effect.catchCause((cause) => {
          const error = new DesktopApplicationMenuActionError({ action, cause });
          return logMenuError(error.message, { error });
        }),
      ),
    );
  };

  const configure = Effect.gen(function* () {
    const saved = (yield* settings.get).customFrontend;
    const active = frontend.current() !== undefined;
    const source = saved && ("server" in saved ? saved.server : saved.directory);
    const chooseFrontend = pickCustomFrontend(
      settings.get.pipe(Effect.map((current) => current.customFrontend)),
      frontend.choose,
    );

    const checkForUpdatesClick = () => {
      runMenuEffect("check-for-updates", handleCheckForUpdatesClick(updateCheckLock));
    };
    const settingsClick = () => {
      runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
    };
    const pasteAsTextClick = (
      _item: Electron.MenuItem,
      _window: Electron.BaseWindow | undefined,
      event: Electron.KeyboardEvent,
    ) => {
      if (event.triggeredByAccelerator === true) {
        // Chromium pastes this chord itself except on macOS. Paste synchronously there:
        // a renderer round trip can land after the terminal's own clipboard read.
        if (environment.platform === "darwin") {
          runSync(electronMenu.pasteAndMatchStyle);
        }
        return;
      }
      runMenuEffect("paste-as-text", dispatchMenuAction("paste-as-text"));
    };
    const zoomClick = (direction: DesktopWindow.MainWindowZoomDirection) => () => {
      runMenuEffect(`zoom-${direction}`, zoomMainWindow(direction));
    };
    const mainContentsClick = (command: DesktopWindow.MainWindowContentsCommand) => () => {
      runMenuEffect(command, runMainContentsCommand(command));
    };
    const template: Electron.MenuItemConstructorOptions[] = [];

    if (environment.platform === "darwin") {
      template.push({
        label: environment.displayName,
        submenu: [
          { role: "about", label: `About ${environment.displayName}` },
          {
            label: "Check for Updates...",
            click: checkForUpdatesClick,
          },
          { type: "separator" },
          {
            label: "Settings...",
            accelerator: "CmdOrCtrl+,",
            click: settingsClick,
          },
          { type: "separator" },
          { role: "services", label: "Services" },
          { type: "separator" },
          { role: "hide", label: `Hide ${environment.displayName}` },
          { role: "hideOthers", label: "Hide Others" },
          {
            role: "unhide",
            label: "Show All",
          },
          { type: "separator" },
          { role: "quit", label: `Quit ${environment.displayName}` },
        ],
      });
    }

    template.push(
      {
        label: "File",
        submenu: [
          ...(environment.platform === "darwin"
            ? []
            : [
                {
                  label: "Settings...",
                  accelerator: "CmdOrCtrl+,",
                  click: settingsClick,
                },
                { type: "separator" as const },
              ]),
          {
            label: "Close Developer Tools",
            accelerator: "CmdOrCtrl+W",
            visible: false,
            click: () => {
              Electron.webContents
                .getAllWebContents()
                .find((contents) => !contents.isDestroyed() && contents.isDevToolsFocused())
                ?.closeDevTools();
            },
          },
          // Cmd/Ctrl+W belongs to the renderer's tab close; it must never close the window.
          environment.platform === "darwin"
            ? { label: "Close Window", click: (_item, window) => window?.close() }
            : {
                role: "quit",
                label: environment.platform === "win32" ? "Exit" : "Quit",
              },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo", label: "Undo" },
          { role: "redo", label: "Redo" },
          { type: "separator" },
          { role: "cut", label: "Cut" },
          { role: "copy", label: "Copy" },
          { role: "paste", label: "Paste" },
          {
            label: "Paste as Text",
            accelerator: "CmdOrCtrl+Shift+V",
            click: pasteAsTextClick,
          },
          { role: "delete", label: "Delete" },
          { type: "separator" },
          { role: "selectAll", label: "Select All" },
          ...(environment.platform === "darwin"
            ? [
                { type: "separator" as const },
                {
                  label: "Speech",
                  submenu: [
                    { role: "startSpeaking" as const, label: "Start Speaking" },
                    { role: "stopSpeaking" as const, label: "Stop Speaking" },
                  ],
                },
              ]
            : []),
        ],
      },
      {
        label: "View",
        submenu: [
          /* Native reload/DevTools/zoom roles target focused guests; these commands must target the app. */
          {
            label: "Reload",
            accelerator: "CmdOrCtrl+R",
            click: mainContentsClick("reload"),
          },
          {
            label: "Force Reload",
            accelerator: "Shift+CmdOrCtrl+R",
            click: mainContentsClick("forceReload"),
          },
          {
            label: "Toggle Developer Tools",
            accelerator: environment.platform === "darwin" ? "Alt+Command+I" : "Ctrl+Shift+I",
            click: mainContentsClick("toggleDevTools"),
          },
          {
            label: "Use Custom Frontend…",
            click: () => runMenuEffect("use-custom-frontend", chooseFrontend),
          },
          ...(source
            ? [
                { label: source.replaceAll("&", "&&"), enabled: false },
                ...(!active ? [{ label: "Saved frontend unavailable", enabled: false }] : []),
                {
                  label: environment.isDevelopment
                    ? "Restore Default Frontend"
                    : "Restore Bundled Frontend",
                  click: () => runMenuEffect("restore-frontend", frontend.restore),
                },
              ]
            : []),
          { type: "separator" },
          { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: zoomClick("reset") },
          { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: zoomClick("in") },
          {
            label: "Zoom In",
            accelerator: "CmdOrCtrl+Plus",
            visible: false,
            click: zoomClick("in"),
          },
          ...(environment.platform === "darwin"
            ? [
                {
                  label: "Zoom In",
                  accelerator: "CmdOrCtrl+Shift+=",
                  visible: false,
                  click: zoomClick("in"),
                },
              ]
            : []),
          { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: zoomClick("out") },
          // Keypad codes do not match number-row accelerators.
          {
            label: "Actual Size",
            accelerator: "CmdOrCtrl+num0",
            visible: false,
            click: zoomClick("reset"),
          },
          {
            label: "Zoom In",
            accelerator: "CmdOrCtrl+numadd",
            visible: false,
            click: zoomClick("in"),
          },
          {
            label: "Zoom Out",
            accelerator: "CmdOrCtrl+numsub",
            visible: false,
            click: zoomClick("out"),
          },
          { type: "separator" },
          { role: "togglefullscreen", label: "Toggle Full Screen" },
        ],
      },
      {
        // Electron's default Window submenu adds a Ctrl+W close role off macOS.
        role: "windowMenu",
        label: "Window",
        submenu: [
          // The minimize role registers Ctrl+M off macOS, taking it from user keybindings.
          environment.platform === "darwin"
            ? { role: "minimize", label: "Minimize" }
            : {
                label: "Minimize",
                click: (_item, window) => window?.minimize(),
              },
          // Electron's zoom role does nothing off macOS.
          ...(environment.platform === "darwin"
            ? [
                {
                  role: "zoom" as const,
                  label: "Zoom",
                },
                { type: "separator" as const },
                { role: "front" as const, label: "Bring All to Front" },
              ]
            : []),
        ],
      },
      {
        role: "help",
        label: "Help",
        submenu: [
          {
            label: "Check for Updates...",
            click: checkForUpdatesClick,
          },
        ],
      },
    );

    yield* electronMenu.setApplicationMenu(template);
  }).pipe(Effect.withSpan("desktop.menu.configure"));

  yield* frontend.onChange(() => runFork(configure));
  return DesktopApplicationMenu.of({ configure });
});

export const layer = Layer.effect(DesktopApplicationMenu, make);
