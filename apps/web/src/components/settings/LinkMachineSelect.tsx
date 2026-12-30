import {
  type LinkableMachine,
  type LinkPairing,
  linkPairingNotice,
} from "@maevis/client-runtime/link-request";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { CloudOffIcon } from "lucide-react";
import { useId } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { useAtomCommand } from "~/state/use-atom-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

/**
 * Shown in place of the pairing code field while this app cannot create the code on a saved
 * machine yet. Reconnect uses the same actions as the machine's own connection controls.
 */
export function LinkPairingWait({
  machine,
  pairing,
  disabled,
  onUseCode,
}: {
  readonly machine: LinkableMachine;
  readonly pairing: Extract<LinkPairing, { kind: "checking" | "unavailable" }>;
  readonly disabled: boolean;
  readonly onUseCode: () => void;
}) {
  const messages = useMessages();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const setEnabled = useAtomCommand(environmentCatalog.setEnabled);
  const notice = linkPairingNotice(pairing, machine, messages);
  const disabledTarget = pairing.kind === "unavailable" && pairing.reason === "disabled";
  const reconnect = () =>
    // A retry does nothing while the environment is switched off.
    machine.saved?.enabled === false
      ? setEnabled({ environmentId: machine.environmentId, enabled: true })
      : retryNow(machine.environmentId);
  return (
    <div className="space-y-1.5">
      <Alert variant={pairing.kind === "unavailable" ? "warning" : "default"} role="status">
        {pairing.kind === "unavailable" ? <CloudOffIcon aria-hidden /> : null}
        <AlertTitle>{notice.title}</AlertTitle>
        {notice.detail === null ? null : <AlertDescription>{notice.detail}</AlertDescription>}
        {notice.reconnect ? (
          <AlertAction>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => void reconnect()}
            >
              {disabledTarget ? <T>Turn on</T> : <T>Reconnect</T>}
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
      <Button type="button" size="xs" variant="ghost-muted" disabled={disabled} onClick={onUseCode}>
        <T>Use a pairing code instead</T>
      </Button>
    </div>
  );
}

/** Asks for a code made on the other machine, when this app cannot create one there. */
export function LinkCodeField(props: {
  readonly machineName: string;
  /** This app's session there may not create codes. */
  readonly denied: boolean;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (code: string) => void;
}) {
  const gt = useGT();
  const { machineName } = props;
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs font-medium text-foreground">
        <T>Pairing code</T>
      </span>
      <Input
        data-broadcast-field
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        placeholder={gt`Paste the code`}
        disabled={props.disabled}
        autoComplete="one-time-code"
        nativeInput
        spellCheck={false}
      />
      <span className="block text-xs text-muted-foreground">
        {props.denied ? (
          <>{gt`Your session on ${{ machine: machineName }} cannot create pairing codes.`} </>
        ) : null}
        {gt`On ${{ machine: machineName }}, run "maevis auth pairing create", or create a code in Settings → Sharing & access.`}
      </span>
    </label>
  );
}

/** Whether a machine is linked already, or how this app knows it when not connected to it. */
export function LinkMachineBadge({ machine }: { readonly machine: LinkableMachine }) {
  const gt = useGT();
  if (machine.linked) {
    return (
      <Badge variant="success" size="sm">
        <T>Linked</T>
      </Badge>
    );
  }
  if (machine.connected) return null;
  return (
    <Badge variant="outline" size="sm">
      {gt`Not connected`}
    </Badge>
  );
}

function MachineName({ machine }: { readonly machine: LinkableMachine }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <EnvironmentMachineIcon kind={machine.machine} className="size-4 shrink-0 opacity-80" />
      <span dir="auto" className="min-w-0 truncate">
        {machine.label}
      </span>
    </span>
  );
}

/** The user's other machines. */
export function LinkMachineSelect({
  machines,
  value,
  onChange,
  disabled,
}: {
  readonly machines: ReadonlyArray<LinkableMachine>;
  readonly value: EnvironmentId | null;
  readonly onChange: (value: EnvironmentId) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const labelId = useId();
  return (
    <div className="space-y-1.5">
      <span id={labelId} className="block text-xs font-medium text-foreground">
        <T>Machine</T>
      </span>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next as EnvironmentId);
        }}
      >
        <SelectTrigger aria-labelledby={labelId}>
          <SelectValue>
            {(selected: string | null) => {
              const machine = machines.find((candidate) => candidate.environmentId === selected);
              return machine === undefined ? (
                gt`Choose a machine`
              ) : (
                <MachineName machine={machine} />
              );
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {machines.map((machine) => (
            <SelectItem key={machine.environmentId} value={machine.environmentId} hideIndicator>
              <span className="flex min-w-0 items-center justify-between gap-3">
                <MachineName machine={machine} />
                <LinkMachineBadge machine={machine} />
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
