import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { squashAtomCommandFailure } from "@maevis/client-runtime/state/runtime";
import { readPairingLink } from "@maevis/relay-link";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { connectPairing } from "../../connection/onboarding";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";

/** Where a machine's relay pairing link lands in a browser. */
export function RelayLinkSurface() {
  const gt = useGT();
  const m = useMessages();
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const [pairingUrl] = useState(() => window.location.href);
  const link = readPairingLink(pairingUrl);
  const [status, setStatus] = useState<"confirm" | "pairing" | "paired" | "error">(
    link === null ? "error" : "confirm",
  );
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setStatus("pairing");
    // The secret works once; keep it out of the history from here on.
    window.history.replaceState(null, "", window.location.pathname);
    const result = await pair({ pairingUrl });
    if (result._tag === "Success") {
      setStatus("paired");
      return;
    }
    setError(errorDisplayMessage(squashAtomCommandFailure(result), m));
    setStatus("error");
  };

  const name = link?.machineName ?? "";
  const title = {
    confirm: gt`Connect to ${{ machine: name }}?`,
    pairing: gt`Connecting to ${{ machine: name }}`,
    paired: gt`Connected to ${{ machine: name }}`,
    error: gt`Could not connect`,
  }[status];
  const description = {
    confirm: gt`This browser will be able to run agents and read files on that machine.`,
    pairing: gt`Setting up an encrypted connection.`,
    paired: gt`This browser will reconnect on its own from now on.`,
    error:
      error ?? gt`This link is incomplete. Make a new one with "maevis relay link" on the machine.`,
  }[status];

  return (
    <StandalonePage>
      <StandalonePageHeader title={title} description={description} />
      {link === null ? null : (
        <div className="mt-5 rounded-lg border border-border/70 bg-background/55 px-3 py-3 text-xs leading-relaxed text-muted-foreground">
          <T>
            Relay:{" "}
            <span className="font-mono text-foreground/80">
              <Var>{link.relayUrl}</Var>
            </span>
          </T>
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        {status === "confirm" || status === "pairing" ? (
          <Button size="sm" disabled={status === "pairing"} onClick={() => void submit()}>
            {status === "pairing" ? gt`Connecting…` : gt`Connect`}
          </Button>
        ) : null}
        {status === "pairing" ? null : (
          <Button
            size="sm"
            variant={status === "paired" ? "default" : "outline"}
            onClick={() => (window.location.href = "/")}
          >
            {status === "paired" ? gt`Open maevis` : gt`Cancel`}
          </Button>
        )}
      </div>
    </StandalonePage>
  );
}
