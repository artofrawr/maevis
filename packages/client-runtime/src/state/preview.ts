import type { ScopedThreadRef } from "@maevis/contracts/environment";
import { HtmlPreviewColor } from "@maevis/contracts/preview";
import { WS_METHODS } from "@maevis/contracts/rpc";
import type { HtmlRenderTheme } from "@maevis/shared/htmlRender";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const idleHtmlPreviewTheme = Atom.make(null);
const isHtmlPreviewColor = Schema.is(HtmlPreviewColor);

export function createPreviewEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const htmlPreviewTheme = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:preview:html-theme",
    tag: WS_METHODS.subscribeHtmlPreviewTheme,
    idleTtlMs: 0,
  });
  return {
    htmlPreviewTheme: (ref: ScopedThreadRef | null, theme: HtmlRenderTheme) =>
      ref === null
        ? idleHtmlPreviewTheme
        : htmlPreviewTheme({
            environmentId: ref.environmentId,
            input: {
              threadId: ref.threadId,
              theme: {
                appearance: theme.appearance,
                colors: Object.fromEntries(
                  Object.entries(theme.variables).filter(([, value]) => isHtmlPreviewColor(value)),
                ),
              },
            },
          }),
    discoveredServers: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:preview:discovered-servers",
      tag: WS_METHODS.subscribeDiscoveredLocalServers,
      // Configured URLs are part of this atom's key. Dispose immediately so
      // unmounted projects stop contributing probe candidates on the server.
      idleTtlMs: 0,
    }),
    stopLocalServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:preview:stop-local-server",
      tag: WS_METHODS.previewStopLocalServer,
    }),
  };
}
