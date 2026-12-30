import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import type { MachineRelayPairingLink } from "@maevis/contracts/environmentHttp";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { CircleCheckIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { machineRelayEnvironment } from "~/state/machineRelay";
import { useAtomCommand } from "~/state/use-atom-command";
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
import { QRCodeSvg } from "../ui/qr-code";
import { Spinner } from "../ui/spinner";
import { DeviceRow } from "./RelayDevicesSettings";
import { usePairingComputer } from "./useRelayComputers";

/** Lets a phone or browser in: its link first, then the device itself for approval. */
export function AddDevice() {
  const gt = useGT();
  const m = useMessages();
  const pairingComputer = usePairingComputer();
  const makeLink = useAtomCommand(machineRelayEnvironment.pairingLink, { reportFailure: false });
  const views = useAtomValue(relayViewsAtom);
  const [open, setOpen] = useState(false);
  // The link lets a device in, so it lives only in this dialog's state.
  const [link, setLink] = useState<MachineRelayPairingLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The devices from before, so the new one stands out.
  const [known, setKnown] = useState<ReadonlySet<string>>(new Set());
  const devices = (views ?? []).flatMap((relay) =>
    relay.devices.map((device) => ({ relay, device })),
  );
  const arrived = devices.filter(({ device }) => !known.has(device.key) && !device.current);

  const invite = async () => {
    setLink(null);
    setError(null);
    if (pairingComputer === null) {
      setError(gt`One of your computers must be connected.`);
      return;
    }
    const result = await makeLink({ environmentId: pairingComputer, input: {} });
    if (result._tag === "Success") return setLink(result.value);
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
        if (!next) return setLink(null);
        setKnown(new Set(devices.map(({ device }) => device.key)));
        void invite();
      }}
    >
      <DialogTrigger render={<Button size="xs" />}>
        <PlusIcon aria-hidden className="size-3" />
        <T>Add a device</T>
      </DialogTrigger>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add a device</T>
          </DialogTitle>
          {arrived.length === 0 ? (
            <DialogDescription>
              <T>Scan this with the phone app, or open the link in a browser.</T>
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {arrived.length === 0 ? (
          <DialogPanel>
            <DeviceLink link={link} error={error} onNewLink={() => void invite()} />
          </DialogPanel>
        ) : (
          <>
            <DialogPanel>
              {arrived.map(({ relay, device }) =>
                device.approved ? (
                  <p
                    key={device.key}
                    role="status"
                    className="flex items-center gap-2 text-sm font-medium"
                  >
                    <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-success" />
                    {gt`${{ device: device.name }} is ready`}
                  </p>
                ) : (
                  <div key={device.key} className="rounded-xl border">
                    <DeviceRow relay={relay} device={device} />
                  </div>
                ),
              )}
            </DialogPanel>
            <DialogFooter variant="bare">
              {arrived.every(({ device }) => device.approved) ? (
                <Button onClick={() => setOpen(false)}>
                  <T>Done</T>
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setOpen(false)}>
                  <T>Later</T>
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function DeviceLink({
  link,
  error,
  onNewLink,
}: {
  readonly link: MachineRelayPairingLink | null;
  readonly error: string | null;
  readonly onNewLink: () => void;
}) {
  const gt = useGT();
  const nowMs = useNowSecond();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  if (error !== null || (link !== null && DateTime.toEpochMillis(link.expiresAt) <= nowMs)) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-destructive">
          {error ?? gt`This link has expired.`}
        </p>
        <Button size="sm" onClick={onNewLink}>
          {error === null ? gt`Make a new link` : gt`Try again`}
        </Button>
      </div>
    );
  }
  if (link === null) {
    return (
      <div role="status" className="flex items-center gap-2 text-sm">
        <Spinner size="sm" />
        <T>Making a link…</T>
      </div>
    );
  }
  return (
    <div data-broadcast-private className="flex flex-col items-center gap-4 text-center">
      <QRCodeSvg value={link.url} size={208} marginSize={3} title={gt`Pairing code`} />
      <Button size="sm" variant="outline" onClick={() => copyToClipboard(link.url, undefined)}>
        {isCopied ? gt`Copied` : gt`Copy link`}
      </Button>
      <p className="text-xs text-muted-foreground">
        <T>
          It works once, for 15 minutes. Don't share it: whoever opens it can use your computer.
        </T>
      </p>
    </div>
  );
}
