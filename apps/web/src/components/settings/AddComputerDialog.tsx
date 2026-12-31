import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import type { ComputerJoin } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleCheckIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { relaySetup } from "~/state/machineRelay";
import { useAtomCommand } from "~/state/use-atom-command";
import { InstallMaevisCommands } from "../InstallMaevisCommands";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";

/** Shows the one command that brings a new computer onto the relay, and waits for it to arrive. */
export function AddComputerDialog({ relayUrl }: { readonly relayUrl: string }) {
  const createJoin = useAtomCommand(relaySetup.createComputerJoin, { reportFailure: false });
  const [open, setOpen] = useState(false);
  // The link lets a computer in, so it lives only in this dialog's state.
  const [join, setJoin] = useState<ComputerJoin | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invite = async () => {
    setJoin(null);
    setError(null);
    const result = await createJoin(relayUrl);
    if (result._tag === "Success") return setJoin(result.value);
    if (isAtomCommandInterrupted(result)) return;
    setError(
      errorDisplayMessage(squashAtomCommandFailure(result)) ?? "Could not make a link. Try again.",
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void invite();
      }}
    >
      <DialogTrigger render={<Button size="xs" />}>
        <PlusIcon aria-hidden className="size-3" />
        Add a computer
      </DialogTrigger>
      <DialogPopup className="max-w-lg">
        {open && join !== null ? (
          <Invitation join={join} onNewLink={() => void invite()} onDone={() => setOpen(false)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add a computer</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              {error === null ? (
                <div role="status" className="flex items-center gap-2 text-sm">
                  <Spinner size="sm" />
                  Making a link…
                </div>
              ) : (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </DialogPanel>
            {error === null ? null : (
              <DialogFooter>
                <Button onClick={() => void invite()}>Try again</Button>
              </DialogFooter>
            )}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function Invitation({
  join,
  onNewLink,
  onDone,
}: {
  readonly join: ComputerJoin;
  readonly onNewLink: () => void;
  readonly onDone: () => void;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const arrival = AsyncResult.getOrElse(useAtomValue(relaySetup.computerArrival(join)), () => null);
  if (arrival?.kind === "arrived") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            <span role="status" className="flex items-center gap-2">
              <CircleCheckIcon aria-hidden className="size-5 shrink-0 text-success" />
              {`${arrival.label} is ready`}
            </span>
          </DialogTitle>
          <DialogDescription>All your approved devices can use it now.</DialogDescription>
        </DialogHeader>
        <DialogFooter variant="bare">
          <Button onClick={onDone}>Done</Button>
        </DialogFooter>
      </>
    );
  }
  if (arrival?.kind === "expired") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>This link has expired</DialogTitle>
          <DialogDescription>No computer used it in time.</DialogDescription>
        </DialogHeader>
        <DialogFooter variant="bare">
          <Button onClick={onNewLink}>Make a new link</Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a computer</DialogTitle>
        <DialogDescription>
          Run this on the new computer. The command works once, for 15 minutes.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel data-broadcast-private>
        <InstallMaevisCommands command={join.command} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          Does it have the desktop app? Paste the link there, under Environments.
          <Button size="xs" variant="outline" onClick={() => copyToClipboard(join.link, undefined)}>
            {isCopied ? "Copied" : "Copy link"}
          </Button>
        </div>
      </DialogPanel>
      <DialogFooter className="sm:justify-start">
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" />
          Waiting for the computer…
        </div>
      </DialogFooter>
    </>
  );
}
