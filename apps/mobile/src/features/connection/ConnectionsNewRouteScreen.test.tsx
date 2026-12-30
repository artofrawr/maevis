import { buildPairingLink } from "@maevis/relay-link";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { Children, pairEnvironment } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  pairEnvironment: vi.fn(),
}));

vi.mock("react-native", () => ({
  View: Children,
  Pressable: Children,
  Linking: { openSettings: vi.fn() },
  StyleSheet: { absoluteFill: {} },
}));
vi.mock("react-native-svg", () => ({
  default: Children,
  Defs: Children,
  RadialGradient: Children,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  useIsFocused: () => true,
  useNavigation: () => ({ isFocused: () => true, canGoBack: () => true, dispatch: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [null, vi.fn()],
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: async () => {},
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/FrostedCutout", () => ({ FrostedCutout: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/ListInputRow", () => ({
  ListInputRow: (props: { value: string; onChangeText: (value: string) => void }) => (
    <input value={props.value} onChange={(event) => props.onChangeText(event.target.value)} />
  ),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: (props: { children?: ReactNode; problem?: string }) => (
    <>
      {props.children}
      {props.problem}
    </>
  ),
}));
vi.mock("../settings/settings-navigation", () => ({
  leaveSettingsPage: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  workspaceHasColumns: () => false,
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: () => null } }));
vi.mock("../../relay/relaySync", () => ({ syncRelays: async () => {} }));
vi.mock("./devAutoConnect", () => ({
  autoConnectReport: () => ({ connecting: false, error: null }),
  devAutoConnectAttemptAtom: {},
  // As in a store build.
  pairingLinksAllowed: () => false,
}));
vi.mock("../../state/use-remote-environment-registry", () => ({ pairEnvironment }));

import { ConnectionsNewRouteScreen } from "./ConnectionsNewRouteScreen";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  pairEnvironment.mockReset().mockResolvedValue({ ok: false, error: "The link was used." });
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

const open = (pairingUrl?: string) =>
  act(() =>
    root.render(
      <ConnectionsNewRouteScreen
        route={{ params: pairingUrl === undefined ? undefined : { pairingUrl } }}
      />,
    ),
  );
const pressConnect = () =>
  act(async () => container.querySelector<HTMLButtonElement>("button")!.click());

it("names the computer of a link from outside the app and waits for Connect", async () => {
  const pairingUrl = buildPairingLink({
    relayUrl: "https://relay.example.com",
    machineId: "0123456789abcdef0123456789abcdef",
    machineKey: btoa("k".repeat(32)),
    machineName: "studio",
    invite: "invite",
    secret: "secret",
  });
  open(pairingUrl);
  expect(container.textContent).toContain("studio");
  expect(container.textContent).toContain("relay.example.com");
  expect(pairEnvironment).not.toHaveBeenCalled();
  await pressConnect();
  expect(pairEnvironment).toHaveBeenCalledWith(pairingUrl);
  expect(container.textContent).toContain("The link was used.");
});

it("fills in nothing from a link that names its own host", () => {
  open("http://127.0.0.1:3773/pair#token=code");
  expect(container.querySelector("input")!.value).toBe("");
});

it("does not use up a link that is meant for a new computer", async () => {
  open();
  const input = container.querySelector("input")!;
  const key = "A".repeat(43);
  const link = `https://relay.example.com/join#i=invite&s=secret&l=1.${key}.${key}`;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      `maevis up '${link}'`,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await pressConnect();
  expect(pairEnvironment).not.toHaveBeenCalled();
  expect(container.textContent).toContain("This link is for a computer.");
});
