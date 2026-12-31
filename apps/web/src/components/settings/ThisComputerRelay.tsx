import { useAtomValue } from "@effect/atom-react";
import { managedCapabilityDenial } from "@maevis/contracts/managedPolicy";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { readRelaySetupInput, relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { useId, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { connectPairing } from "~/connection/onboarding";
import { relayClient } from "~/relay/client";
import { useManagedPolicy } from "~/state/managedPolicy";
import { machineRelayEnvironment, relaySetup, useOwnRelayStatus } from "~/state/machineRelay";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ITEM_ROW_CLASSNAME } from "./itemRows";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { commandValue, useRelayAction } from "./useRelayAction";

const RELAY_GUIDE_URL = "https://maevis.ai/docs/relay/";

/** Puts this app on the relay its own computer is on, so it can use and approve the others. */
function useJoinWithThisApp(environmentId: EnvironmentId, computerName: string) {
  const makeLink = useAtomCommand(machineRelayEnvironment.pairingLink, { reportFailure: false });
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const sync = useAtomCommand(relaySetup.sync, { reportFailure: false });
  return async () => {
    const link = commandValue(await makeLink({ environmentId, input: {} }));
    if (link === null) return;
    commandValue(await pair({ pairingUrl: link.url, deviceName: computerName }));
    await sync({});
  };
}

/** This computer's place on the relay: the one form that sets it up, or where it stands. */
export function ThisComputerRelay({
  environmentId,
  computerName,
}: {
  readonly environmentId: EnvironmentId;
  readonly computerName: string;
}) {
  const { status, refresh } = useOwnRelayStatus();
  const views = useAtomValue(relayViewsAtom);
  const leave = useAtomCommand(machineRelayEnvironment.leave, { reportFailure: false });
  const joinWithThisApp = useJoinWithThisApp(environmentId, computerName);
  const denial = managedCapabilityDenial(useManagedPolicy(environmentId), "remoteClients");
  const { busy, run } = useRelayAction();
  if (status === null) return null;
  const search = searchableSetting("relay");
  if (!status.configured) {
    return denial === undefined ? (
      <RelaySetupForm
        id={search.id}
        environmentId={environmentId}
        computerName={computerName}
        onJoined={refresh}
      />
    ) : (
      <SettingsRow
        {...search}
        description="Use this computer from your other devices."
        control={<Button size="xs">Set up</Button>}
        managed={denial}
      />
    );
  }

  const host = status.relayUrl === undefined ? "" : new URL(status.relayUrl).host;
  const view = views?.find(({ url }) => url === status.relayUrl);
  const leaveRelay = () =>
    run("Could not leave the relay", async () => {
      const confirmed = await requestConfirmDialog(
        `Take this computer off the relay?
Your other devices cannot reach it until you set it up again. Nothing on it is deleted.`,
        { variant: "destructive" },
      );
      if (confirmed !== true) return;
      commandValue(await leave({ environmentId, input: {} }));
      refresh();
      // The other devices would list it as offline for good.
      if (view?.approved === true && status.machineId !== undefined) {
        await relayClient.removeMachine(view.url, status.machineId);
      }
    });
  return (
    <>
      <SettingsRow
        {...search}
        description={
          status.connected
            ? `Connected to ${host}. Your devices can use this computer from anywhere.`
            : host
        }
        status={
          status.connected ? null : <span role="status">{status.problem ?? "Connecting…"}</span>
        }
        control={
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void leaveRelay()}>
            Leave relay
          </Button>
        }
      />
      {views !== null && view === undefined ? (
        <SettingsRow
          title="Your other computers"
          description="This app is not on the relay yet. Connect it to see and use them here."
          control={
            <Button
              size="xs"
              disabled={busy || !status.connected}
              onClick={() => void run("Could not connect this app", joinWithThisApp)}
            >
              Connect this app
            </Button>
          }
        />
      ) : null}
    </>
  );
}

function RelaySetupForm({
  id,
  environmentId,
  computerName,
  onJoined,
}: {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly computerName: string;
  readonly onJoined: () => void;
}) {
  const setup = useAtomCommand(machineRelayEnvironment.setup, { reportFailure: false });
  const joinWithThisApp = useJoinWithThisApp(environmentId, computerName);
  const [text, setText] = useState("");
  const [ownerToken, setOwnerToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const input = readRelaySetupInput(text);
  const needsToken = input.kind === "address";
  const shownProblem = problem ?? (input.kind === "invalid" ? input.message : null);

  const join = async () => {
    if (input.kind !== "address" && input.kind !== "join-link") return;
    setBusy(true);
    setProblem(null);
    try {
      commandValue(
        await setup({
          environmentId,
          input:
            input.kind === "address"
              ? { relayUrl: input.relayUrl, ownerToken: ownerToken.trim(), name: computerName }
              : { relayUrl: input.link, name: computerName },
        }),
      );
      // Without this the computer is on the relay but its own app sees none of the others. The
      // row that replaces this form offers it again if it fails.
      await joinWithThisApp().catch(() => undefined);
      onJoined();
    } catch (error) {
      setProblem(errorDisplayMessage(error) ?? String(error));
    }
    setBusy(false);
  };

  return (
    <form
      id={id}
      className={ITEM_ROW_CLASSNAME}
      onSubmit={(event) => {
        event.preventDefault();
        void join();
      }}
    >
      <h3 className="text-sm font-medium text-foreground">Use maevis from your other devices</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        They meet this computer at a relay you host. It cannot read what it passes on.{" "}
        <a
          href={RELAY_GUIDE_URL}
          target="_blank"
          rel="noreferrer noopener"
          className="underline underline-offset-2 hover:text-foreground"
        >
          How to host a relay
        </a>
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block min-w-0 flex-1">
          <span className="mb-1.5 block text-xs font-medium text-foreground">
            Relay address or join link
          </span>
          <Input
            data-broadcast-field
            dir="ltr"
            value={text}
            disabled={busy}
            onChange={(event) => {
              setText(event.target.value);
              setProblem(null);
            }}
            placeholder="relay.example.com"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={shownProblem !== null}
            aria-describedby={shownProblem === null ? undefined : problemId}
          />
        </label>
        {needsToken ? (
          <label className="block min-w-0 flex-1">
            <span className="mb-1.5 block text-xs font-medium text-foreground">Owner token</span>
            <Input
              type="password"
              autoComplete="off"
              value={ownerToken}
              disabled={busy}
              onChange={(event) => {
                setOwnerToken(event.target.value);
                setProblem(null);
              }}
            />
          </label>
        ) : null}
        <Button
          type="submit"
          disabled={
            busy || (input.kind !== "join-link" && !(needsToken && ownerToken.trim() !== ""))
          }
        >
          {busy ? "Connecting…" : "Connect"}
        </Button>
      </div>
      {shownProblem === null ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Already use maevis on another computer? Choose Add a computer there and paste its link
          here.
        </p>
      ) : (
        <p id={problemId} role="alert" className="mt-2 text-xs text-destructive">
          {shownProblem}
        </p>
      )}
    </form>
  );
}
