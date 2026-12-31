import { AuthSettingsWriteScope } from "@maevis/contracts/auth";
import type { EnvironmentId, ProviderThreadId, ThreadId } from "@maevis/contracts/baseSchemas";
import type { McpStartupFailure } from "@maevis/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import { writeAgentMcpServerOff } from "@maevis/client-runtime/state/server";
import { isAgentMcpServerOff, isMaevisMcpServer } from "@maevis/shared/agentTools";
import { type KeyboardEvent } from "react";

import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { InlineButton } from "../ui/button";
import { useMcpSignInDialog } from "./McpSignInDialog";

const stopRowToggle = (event: KeyboardEvent<HTMLElement>) => event.stopPropagation();

/**
 * Signs an MCP server in from the notice that says it needs one. "Turn off" keeps the agent's
 * own server out of maevis's sessions on this environment without editing its config; a server maevis
 * gives agents offers "Don't ask again", which stops the notice until it is signed in.
 */
export function McpSignInAction({
  environmentId,
  threadId,
  providerThreadId,
  server,
  noticeAt,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly server: string;
  /** When the environment raised the notice, in epoch milliseconds. */
  readonly noticeAt: number;
}) {
  const allowed = useAtomValue(threadEnvironment.mcpSignInStart.permissionAtom(environmentId));
  const signedIn = useAtomValue(
    threadEnvironment.mcpSignedInAtom(environmentId, { threadId, server, noticeAt }),
  );
  const canDismiss = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const dismissedServers = settings?.dismissedMcpSignIns;
  // A server maevis gives agents is switched in Settings → Tools; the agent's own one is turned off.
  // Codex config overrides split keys on every dot, so a dotted name cannot be turned off there.
  const ownServer =
    settings != null && !isMaevisMcpServer(settings, server) && !server.includes(".");
  const turnedOff = settings != null && isAgentMcpServerOff(settings, server);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  if (!allowed) return null;

  return (
    <>
      {signedIn ? (
        <span className="shrink-0 text-sm text-success-foreground">Signed in</span>
      ) : turnedOff ? (
        <span className="shrink-0 text-sm text-muted-foreground">Turned off</span>
      ) : (
        <>
          <McpSessionSignIn
            environmentId={environmentId}
            target={{ threadId, providerThreadId }}
            server={server}
          />
          {canDismiss && settings != null && ownServer ? (
            <InlineButton
              aria-label={`Turn off ${server} for agents in maevis`}
              onClick={(event) => {
                event.stopPropagation();
                void writeAgentMcpServerOff(
                  environmentId,
                  settings.disabledAgentMcpServers,
                  { server, off: true },
                  (disabledAgentMcpServers) =>
                    updateSettings({
                      environmentId,
                      input: { patch: { disabledAgentMcpServers } },
                    }),
                );
              }}
              onKeyDown={stopRowToggle}
            >
              Turn off
            </InlineButton>
          ) : canDismiss && dismissedServers !== undefined && !dismissedServers.includes(server) ? (
            <InlineButton
              aria-label={`Don't ask to sign in to ${server} again`}
              onClick={(event) => {
                event.stopPropagation();
                void updateSettings({
                  environmentId,
                  input: { patch: { dismissedMcpSignIns: [...dismissedServers, server] } },
                });
              }}
              onKeyDown={stopRowToggle}
            >
              Don't ask again
            </InlineButton>
          ) : null}
        </>
      )}
    </>
  );
}

export function McpSessionSignIn({
  environmentId,
  target,
  server,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: McpStartupFailure["signIn"];
  readonly server: string;
}) {
  const start = useAtomCommand(threadEnvironment.mcpSignInStart, { reportFailure: false });
  const complete = useAtomCommand(threadEnvironment.mcpSignInComplete, { reportFailure: false });
  const input = target && { ...target, server };
  const { begin, dialog } = useMcpSignInDialog(
    input
      ? {
          server,
          start: async () => {
            const result = await start({ environmentId, input });
            return result._tag === "Failure"
              ? {
                  ok: false,
                  message: formatEnvironmentQueryError(result.cause),
                }
              : { ok: true, value: result.value.authorizationUrl };
          },
          complete: async (callbackUrl) => {
            const result = await complete({ environmentId, input: { ...input, callbackUrl } });
            return result._tag === "Failure"
              ? {
                  ok: false,
                  message: formatEnvironmentQueryError(result.cause),
                }
              : { ok: true, value: result.value };
          },
        }
      : null,
  );
  return (
    <>
      {target ? (
        <InlineButton
          aria-label={`Sign in to ${server}`}
          onClick={(event) => {
            event.stopPropagation();
            void begin();
          }}
          onKeyDown={stopRowToggle}
        >
          Sign in
        </InlineButton>
      ) : null}
      {dialog}
    </>
  );
}
