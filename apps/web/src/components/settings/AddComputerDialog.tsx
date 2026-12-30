import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import type { ComputerJoin } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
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
  const gt = useGT();
  const m = useMessages();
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
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`Could not make a link. Try again.`,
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
        <T>Add a computer</T>
      </DialogTrigger>
      <DialogPopup className="max-w-lg">
        {open && join !== null ? (
          <Invitation join={join} onNewLink={() => void invite()} onDone={() => setOpen(false)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <T>Add a computer</T>
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>
              {error === null ? (
                <div role="status" className="flex items-center gap-2 text-sm">
                  <Spinner size="sm" />
                  <T>Making a link…</T>
                </div>
              ) : (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </DialogPanel>
            {error === null ? null : (
              <DialogFooter>
                <Button onClick={() => void invite()}>
                  <T>Try again</T>
                </Button>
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
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const arrival = AsyncResult.getOrElse(useAtomValue(relaySetup.computerArrival(join)), () => null);
  if (arrival?.kind === "arrived") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            <span role="status" className="flex items-center gap-2">
              <CircleCheckIcon aria-hidden className="size-5 shrink-0 text-success" />
              {gt`${{ computer: arrival.label }} is ready`}
            </span>
          </DialogTitle>
          <DialogDescription>
            <T>All your approved devices can use it now.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter variant="bare">
          <Button onClick={onDone}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </>
    );
  }
  if (arrival?.kind === "expired") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            <T>This link has expired</T>
          </DialogTitle>
          <DialogDescription>
            <T>No computer used it in time.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter variant="bare">
          <Button onClick={onNewLink}>
            <T>Make a new link</T>
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Add a computer</T>
        </DialogTitle>
        <DialogDescription>
          <T>Run this on the new computer. The command works once, for 15 minutes.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel data-broadcast-private>
        <InstallMaevisCommands command={join.command} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <T>Does it have the desktop app? Paste the link there, under Environments.</T>
          <Button size="xs" variant="outline" onClick={() => copyToClipboard(join.link, undefined)}>
            {isCopied ? gt`Copied` : gt`Copy link`}
          </Button>
        </div>
      </DialogPanel>
      <DialogFooter className="sm:justify-start">
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" />
          <T>Waiting for the computer…</T>
        </div>
      </DialogFooter>
    </>
  );
}
