import { useAtomValue } from "@effect/atom-react";
import { matrixEnvironmentIds } from "@maevis/client-runtime/environment-matrix";
import { runAtomCommand } from "@maevis/client-runtime/state/runtime";
import { createToolsEnvironmentsAtom } from "@maevis/client-runtime/tools-matrix";
import type { McpServerCommands } from "@maevis/client-runtime/tools-settings";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations, mcpFailuresByEnvironmentAtom } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession } from "./session";

const toolsEnvironmentsAtom = createToolsEnvironmentsAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  failuresAtom: mcpFailuresByEnvironmentAtom,
  serverEnvironment,
  sessionStateAtom: environmentSession.sessionStateAtom,
  // Settings → Tools shows one environment; of the others it only needs what they have saved.
  settingsOnly: true,
});

/** Every environment's saved MCP servers, and whether this app may change them. */
export function useToolsEnvironments() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return useAtomValue(
    toolsEnvironmentsAtom(JSON.stringify(matrixEnvironmentIds(presentations, null))),
  );
}

// A failure's cause can hold what was typed, so it's shown and not logged.
const quiet = { reportFailure: false, reportDefect: false } as const;

export const toolCommands = (environmentId: EnvironmentId): McpServerCommands => ({
  signOut: (input) =>
    runAtomCommand(
      appAtomRegistry,
      serverEnvironment.mcpGatewaySignOut,
      { environmentId, input },
      quiet,
    ),
  save: (patch) =>
    runAtomCommand(
      appAtomRegistry,
      serverEnvironment.updateSettings,
      { environmentId, input: { patch } },
      quiet,
    ),
});
