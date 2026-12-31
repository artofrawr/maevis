import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { squashAtomCommandFailure } from "@maevis/client-runtime/state/runtime";
import { readPairingLink } from "@maevis/relay-link";
import { useState } from "react";

import { connectPairing } from "../../connection/onboarding";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";

/** Where a computer's relay pairing link lands in a browser. */
export function RelayLinkSurface() {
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
    setError(errorDisplayMessage(squashAtomCommandFailure(result)));
    setStatus("error");
  };

  const name = link?.machineName ?? "";
  const title = {
    confirm: `Connect to ${name}?`,
    pairing: `Connecting to ${name}`,
    paired: `Connected to ${name}`,
    error: "Could not connect",
  }[status];
  const description = {
    confirm: "This browser will be able to run agents and read files on that computer.",
    pairing: "Setting up an encrypted connection.",
    paired: "This browser will reconnect on its own from now on.",
    error: error ?? 'This link is incomplete. Make a new one with "maevis pair" on the computer.',
  }[status];

  return (
    <StandalonePage>
      <StandalonePageHeader title={title} description={description} />
      {link === null ? null : (
        <div className="mt-5 rounded-lg border border-border/70 bg-background/55 px-3 py-3 text-xs leading-relaxed text-muted-foreground">
          Relay: <span className="font-mono text-foreground/80">{link.relayUrl}</span>
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        {status === "confirm" || status === "pairing" ? (
          <Button size="sm" disabled={status === "pairing"} onClick={() => void submit()}>
            {status === "pairing" ? "Connecting…" : "Connect"}
          </Button>
        ) : null}
        {status === "pairing" ? null : (
          <Button
            size="sm"
            variant={status === "paired" ? "default" : "outline"}
            onClick={() => (window.location.href = "/")}
          >
            {status === "paired" ? "Open maevis" : "Cancel"}
          </Button>
        )}
      </div>
    </StandalonePage>
  );
}
