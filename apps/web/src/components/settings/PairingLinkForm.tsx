import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { readRelaySetupInput } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { connectPairing } from "~/connection/onboarding";
import { relaySetup } from "~/state/machineRelay";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/** Connects this app to its first computer with the link `maevis pair` shows there. */
export function PairingLinkForm() {
  const gt = useGT();
  const m = useMessages();
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const sync = useAtomCommand(relaySetup.sync, { reportFailure: false });
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();

  const connect = async () => {
    const pairingUrl = link.trim();
    if (readRelaySetupInput(pairingUrl).kind === "join-link") {
      setProblem(gt`This link is for a computer. Run it there with ${{ command: "maevis up" }}.`);
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await pair({ pairingUrl });
    // Tells the page whether this device still needs approval.
    if (result._tag === "Success") await sync({});
    else if (!isAtomCommandInterrupted(result)) {
      setProblem(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`Make a new link and try again.`,
      );
    }
    setBusy(false);
  };

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      <div className="flex gap-2">
        <Input
          data-broadcast-field
          dir="ltr"
          aria-label={gt`Link`}
          aria-describedby={problem === null ? undefined : problemId}
          aria-invalid={problem !== null}
          placeholder={gt`Paste the link`}
          autoComplete="off"
          spellCheck={false}
          value={link}
          disabled={busy}
          onChange={(event) => {
            setLink(event.target.value);
            setProblem(null);
          }}
        />
        <Button type="submit" disabled={busy || link.trim() === ""}>
          {busy ? gt`Connecting…` : gt({ context: "verb, connect to a computer" })`Connect`}
        </Button>
      </div>
      {problem === null ? null : (
        <p id={problemId} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </form>
  );
}
