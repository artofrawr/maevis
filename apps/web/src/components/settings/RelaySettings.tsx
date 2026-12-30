import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { MachineRelayPairingLink } from "@maevis/contracts/environmentHttp";
import type { DeviceView, MachineView, RelayView } from "@maevis/relay-link";
import { T, useGT, useMessages, Var } from "gt-react";
import { Fragment, useState } from "react";

import { ensureLocalApi } from "~/localApi";
import { relayClient } from "~/relay/client";
import {
  chooseNotifications,
  type NotificationChoice,
  notificationSupport,
  useNotificationChoice,
} from "~/relay/notifications";
import { useRelayViews } from "~/relay/relayViews";
import { machineRelayEnvironment } from "~/state/machineRelay";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { QRCodeSvg } from "../ui/qr-code";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { SettingsRow, SettingsSection } from "./settingsLayout";

function useReportError() {
  const m = useMessages();
  return (title: string, error: unknown) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: errorDisplayMessage(error, m) ?? String(error),
      }),
    );
}

/** Puts one machine on a relay and shows the code that pairs a phone with it. */
export function MachineRelaySettings({
  environmentId,
  machineName,
}: {
  readonly environmentId: EnvironmentId;
  readonly machineName: string;
}) {
  const gt = useGT();
  const reportError = useReportError();
  const statusQuery = useEnvironmentQuery(
    machineRelayEnvironment.status({ environmentId, input: {} }),
  );
  const status = statusQuery.data;
  const setup = useAtomCommand(machineRelayEnvironment.setup, { reportFailure: false });
  const makeLink = useAtomCommand(machineRelayEnvironment.pairingLink, { reportFailure: false });
  const leave = useAtomCommand(machineRelayEnvironment.leave, { reportFailure: false });
  const [link, setLink] = useState<MachineRelayPairingLink | null>(null);
  const [relayUrl, setRelayUrl] = useState("");
  const [ownerToken, setOwnerToken] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async <A,>(
    title: string,
    action: () => Promise<AtomCommandResult<A, unknown>>,
    done: (value: A) => void,
  ) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result._tag === "Success") done(result.value);
    else if (!isAtomCommandInterrupted(result))
      reportError(title, squashAtomCommandFailure(result));
  };

  if (status === null) return null;

  return (
    <SettingsSection
      id="machine-relay"
      title={gt`Reach this machine from anywhere`}
      description={gt`Through a relay you run. It passes on encrypted traffic and cannot read it.`}
    >
      {status.configured ? (
        <>
          <SettingsRow
            title={status.relayUrl ?? ""}
            description={
              status.connected
                ? gt`Connected as ${{ machine: status.machineName ?? machineName }}.`
                : (status.problem ?? gt`Connecting…`)
            }
            control={
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      gt`Could not leave the relay`,
                      () => leave({ environmentId, input: {} }),
                      () => {
                        statusQuery.refresh();
                        setLink(null);
                      },
                    )
                  }
                >
                  <T>Leave relay</T>
                </Button>
                <Button
                  size="xs"
                  disabled={busy || !status.connected}
                  onClick={() =>
                    void run(
                      gt`Could not make a pairing link`,
                      () => makeLink({ environmentId, input: {} }),
                      setLink,
                    )
                  }
                >
                  <T>Pair a device</T>
                </Button>
              </div>
            }
          />
          {link === null ? null : (
            <div className={ITEM_ROW_CLASSNAME}>
              <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
                <QRCodeSvg value={link.url} size={176} marginSize={3} title={gt`Pairing code`} />
                <div className="min-w-0 space-y-2 text-xs text-muted-foreground">
                  <p>
                    <T>
                      Scan this with your phone, or open the link on another computer. It works once
                      and expires in a few minutes. Anyone who has it can control this machine.
                    </T>
                  </p>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void navigator.clipboard.writeText(link.url)}
                  >
                    <T>Copy link</T>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <form
          className={ITEM_ROW_CLASSNAME}
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              gt`Could not join the relay`,
              () => setup({ environmentId, input: { relayUrl, ownerToken, name: machineName } }),
              () => {
                statusQuery.refresh();
                setOwnerToken("");
              },
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-foreground">
                <T>Relay address</T>
              </span>
              <Input
                dir="ltr"
                value={relayUrl}
                onChange={(event) => setRelayUrl(event.target.value)}
                placeholder="relay.example.com"
                spellCheck={false}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-foreground">
                <T>Owner token</T>
              </span>
              <Input
                type="password"
                autoComplete="off"
                value={ownerToken}
                onChange={(event) => setOwnerToken(event.target.value)}
              />
            </label>
            <Button
              type="submit"
              size="sm"
              disabled={busy || !relayUrl.trim() || !ownerToken.trim()}
            >
              {busy ? gt`Joining…` : gt`Join relay`}
            </Button>
          </div>
        </form>
      )}
    </SettingsSection>
  );
}

function useRelayAction() {
  const reportError = useReportError();
  const [busy, setBusy] = useState(false);
  const run = async (title: string, action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      reportError(title, error);
    }
    setBusy(false);
  };
  return { busy, run };
}

function MachineRow({
  relay,
  machine,
}: {
  readonly relay: RelayView;
  readonly machine: MachineView;
}) {
  const gt = useGT();
  const { busy, run } = useRelayAction();

  return (
    <SettingsRow
      title={machine.name}
      description={
        machine.online
          ? gt({ context: "connection status" })`Online`
          : gt({ context: "connection status" })`Offline`
      }
      control={
        relay.approved ? (
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={busy}
            aria-label={gt`Remove ${{ machine: machine.name }} from the relay`}
            onClick={() =>
              void run(gt`Could not remove the machine`, async () => {
                const confirmed = await ensureLocalApi().dialogs.confirm(
                  gt`Remove ${{ machine: machine.name }} from the relay? None of your devices can reach it through the relay until you set it up again. Nothing on the machine is deleted.`,
                  { variant: "destructive" },
                );
                if (confirmed) await relayClient.removeMachine(relay.url, machine.id);
              })
            }
          >
            <T>Remove</T>
          </Button>
        ) : null
      }
    />
  );
}

function DeviceRow({ relay, device }: { readonly relay: RelayView; readonly device: DeviceView }) {
  const gt = useGT();
  const { busy, run } = useRelayAction();

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium text-foreground">
            {device.current ? gt`${{ device: device.name }} (this device)` : device.name}
          </p>
          <p className="text-xs text-muted-foreground">
            {device.approved ? (
              <T>Can reach every machine on this relay.</T>
            ) : device.current ? (
              <T>
                Waiting for approval. On an approved device, check that it shows{" "}
                <span className="font-mono text-foreground">
                  <Var>{device.code}</Var>
                </span>
                .
              </T>
            ) : !relay.approved ? (
              <T>Waiting for approval on an approved device.</T>
            ) : (
              <T>
                Approve only if that device shows{" "}
                <span className="font-mono text-foreground">
                  <Var>{device.code}</Var>
                </span>
                .
              </T>
            )}
          </p>
        </div>
        {device.current || !relay.approved ? null : (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={busy}
              onClick={() =>
                void run(gt`Could not remove the device`, async () => {
                  const confirmed = await ensureLocalApi().dialogs.confirm(
                    gt`Remove ${{ device: device.name }}? It loses access to every machine on this relay.`,
                    { variant: "destructive" },
                  );
                  if (confirmed) await relayClient.removeDevice(relay.url, device);
                })
              }
            >
              <T>Remove</T>
            </Button>
            {device.approved ? null : (
              <Button
                size="xs"
                disabled={busy}
                onClick={() =>
                  void run(gt`Could not approve the device`, () =>
                    relayClient.approve(relay.url, device),
                  )
                }
              >
                <T>Approve</T>
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const DEFAULT_QUIET_HOURS = { start: "22:00", end: "08:00" };

/** Notifications for this browser, from every machine on the relay that serves it. */
export function DeviceNotificationSettings() {
  const gt = useGT();
  const reportError = useReportError();
  const views = useRelayViews((state) => state.views);
  const choice = useNotificationChoice((state) => state.choice);
  const [busy, setBusy] = useState(false);
  const support = notificationSupport();
  if (support === "none" || views === null) return null;

  const choose = async (next: NotificationChoice | null) => {
    setBusy(true);
    try {
      if (!(await chooseNotifications(next, views))) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Notifications are blocked`,
            description: gt`Allow them for this site in the browser's settings, then try again.`,
          }),
        );
      }
    } catch (error) {
      reportError(gt`Could not change notifications`, error);
    }
    setBusy(false);
  };

  return (
    <SettingsSection title={gt`Notifications on this device`}>
      <SettingsRow
        title={gt`When an agent needs you`}
        description={
          support === "install"
            ? gt`Add maevis to your Home Screen from the share menu, then turn this on there.`
            : gt`An approval or a question, from any of your machines. The relay cannot read them.`
        }
        control={
          <Switch
            aria-label={gt`When an agent needs you`}
            checked={choice !== null}
            disabled={busy || support === "install"}
            onCheckedChange={(on) =>
              void choose(on ? { completions: true, quietHours: null } : null)
            }
          />
        }
      />
      {choice === null ? null : (
        <>
          <SettingsRow
            title={gt`When a turn finishes`}
            description={gt`After 30 seconds, unless you have already looked.`}
            control={
              <Switch
                aria-label={gt`When a turn finishes`}
                checked={choice.completions}
                disabled={busy}
                onCheckedChange={(completions) => void choose({ ...choice, completions })}
              />
            }
          />
          <SettingsRow
            title={gt`Quiet hours`}
            description={gt`Nothing is sent between these times.`}
            control={
              <div className="flex flex-wrap items-center justify-end gap-2">
                {choice.quietHours === null ? null : (
                  <>
                    <Input
                      nativeInput
                      type="time"
                      required
                      aria-label={gt`Quiet from`}
                      value={choice.quietHours.start}
                      onChange={({ target }) => {
                        if (target.value === "" || choice.quietHours === null) return;
                        const quietHours = { ...choice.quietHours, start: target.value };
                        void choose({ ...choice, quietHours });
                      }}
                    />
                    <Input
                      nativeInput
                      type="time"
                      required
                      aria-label={gt`Quiet until`}
                      value={choice.quietHours.end}
                      onChange={({ target }) => {
                        if (target.value === "" || choice.quietHours === null) return;
                        const quietHours = { ...choice.quietHours, end: target.value };
                        void choose({ ...choice, quietHours });
                      }}
                    />
                  </>
                )}
                <Switch
                  aria-label={gt`Quiet hours`}
                  checked={choice.quietHours !== null}
                  disabled={busy}
                  onCheckedChange={(on) =>
                    void choose({ ...choice, quietHours: on ? DEFAULT_QUIET_HOURS : null })
                  }
                />
              </div>
            }
          />
        </>
      )}
    </SettingsSection>
  );
}

/** The relays this device is on, with their machines and the devices that share them. */
export function RelayDevicesSettings() {
  const gt = useGT();
  const views = useRelayViews((state) => state.views);
  return (views ?? []).map((relay) => (
    <Fragment key={relay.url}>
      {relay.machines.length === 0 ? null : (
        <SettingsSection title={gt`Machines on ${{ relay: new URL(relay.url).host }}`}>
          {relay.machines.map((machine) => (
            <MachineRow key={machine.id} relay={relay} machine={machine} />
          ))}
        </SettingsSection>
      )}
      <SettingsSection
        title={gt`Devices on ${{ relay: new URL(relay.url).host }}`}
        headerAction={
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              void ensureLocalApi()
                .dialogs.confirm(
                  gt`Disconnect this device from ${{ relay: new URL(relay.url).host }}? To return, it needs a new pairing link and approval. If no other device is approved, every machine has to be set up again.`,
                  { variant: "destructive" },
                )
                .then((confirmed) => (confirmed ? relayClient.forgetRelay(relay.url) : undefined));
            }}
          >
            <T>Disconnect this device</T>
          </Button>
        }
      >
        {relay.problem === null ? null : (
          <SettingsRow title={gt`Relay unavailable`} description={relay.problem} />
        )}
        {relay.devices.map((device) => (
          <DeviceRow key={device.id} relay={relay} device={device} />
        ))}
      </SettingsSection>
    </Fragment>
  ));
}
