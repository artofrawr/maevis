import { useAtomValue } from "@effect/atom-react";
import { relaySetupStateAtom, relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import type { DeviceView, RelayView } from "@maevis/relay-link";
import { T, useGT } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";
import { relayClient } from "~/relay/client";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { AddDevice } from "./AddDevice";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useRelayAction } from "./useRelayAction";
import { useOwnRelayStatus } from "~/state/machineRelay";

/** The code both devices show, large enough to compare at a glance. */
function DeviceCode({ code }: { readonly code: string }) {
  return (
    <p
      dir="ltr"
      className="font-mono text-lg tracking-wide whitespace-nowrap text-foreground select-all"
    >
      {code}
    </p>
  );
}

/** Shown until an approved device lets this one in. */
export function ApproveThisDevice() {
  const gt = useGT();
  const setup = useAtomValue(relaySetupStateAtom);
  if (setup?.kind !== "waiting") return null;
  return (
    <SettingsSection title={gt`Approve this device`}>
      <div role="status" className={ITEM_ROW_CLASSNAME}>
        <p className="text-sm text-foreground">
          <T>On a device you already use, open Settings → Environments and approve this code:</T>
        </p>
        {setup.code === null ? null : <DeviceCode code={setup.code} />}
        <p className="mt-1 text-xs text-muted-foreground">
          <T>Until then, this device reaches only the computer it paired with.</T>
        </p>
      </div>
    </SettingsSection>
  );
}

export function DeviceRow({
  relay,
  device,
}: {
  readonly relay: RelayView;
  readonly device: DeviceView;
}) {
  const gt = useGT();
  const { busy, run } = useRelayAction();
  const waiting = !device.approved && relay.approved;

  const remove = () =>
    run(gt`Could not remove the device`, async () => {
      // Refusing a device that was never let in takes nothing away.
      const confirmed =
        waiting ||
        (await requestConfirmDialog(
          gt`Remove ${{ device: device.name }}?
It loses access to all your computers.`,
          { variant: "destructive" },
        ));
      if (confirmed === true) await relayClient.removeDevice(relay.url, device);
    });
  const disconnect = () =>
    run(gt`Could not disconnect this device`, async () => {
      const confirmed = await requestConfirmDialog(
        gt`Disconnect this device from ${{ relay: new URL(relay.url).host }}?
It forgets the relay and its computers. To come back, it needs a new link and approval. If no other device is approved, every computer has to be set up again.`,
        { variant: "destructive" },
      );
      if (confirmed === true) await relayClient.forgetRelay(relay.url);
    });

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p
            className="truncate text-sm font-medium text-foreground"
            dir={textDirection(device.name)}
          >
            {device.name}
          </p>
          {waiting ? (
            <>
              <DeviceCode code={device.code} />
              <p className="text-xs text-muted-foreground">
                <T>Approve only if that device shows this code.</T>
              </p>
            </>
          ) : device.current || !device.approved ? (
            <p className="text-xs text-muted-foreground">
              {device.current ? gt`This device` : gt`Waiting for approval`}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {device.current ? (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => void disconnect()}
            >
              <T>Disconnect</T>
            </Button>
          ) : relay.approved ? (
            <Button
              size="xs"
              variant={waiting ? "outline" : "ghost-muted"}
              disabled={busy}
              aria-label={gt`Remove ${{ device: device.name }}`}
              onClick={() => void remove()}
            >
              <T>Remove</T>
            </Button>
          ) : null}
          {waiting ? (
            <Button
              size="xs"
              disabled={busy}
              aria-label={gt`Approve ${{ device: device.name }}`}
              onClick={() =>
                void run(gt`Could not approve the device`, () =>
                  relayClient.approve(relay.url, device),
                )
              }
            >
              <T>Approve</T>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The devices that share the user's computers, on each relay this app is on. */
export function RelayDevicesSettings() {
  const gt = useGT();
  const views = useAtomValue(relayViewsAtom) ?? [];
  const own = useOwnRelayStatus().status;
  return (
    <>
      {views.map((relay, index) => {
        const host = new URL(relay.url).host;
        return (
          <SettingsSection
            key={relay.url}
            {...(index === 0 ? { id: "relay-devices" } : {})}
            title={views.length > 1 ? gt`Devices on ${{ relay: host }}` : gt`Devices`}
            description={gt`Your phones, browsers and apps on the relay ${{ relay: host }}. It passes on encrypted traffic and cannot read it.`}
            headerAction={relay.approved ? <AddDevice /> : undefined}
          >
            {relay.problem === null ? null : (
              <SettingsRow title={gt`Your relay does not answer`} description={relay.problem} />
            )}
            {relay.devices
              .toSorted((left, right) => Number(left.approved) - Number(right.approved))
              .map((device) => (
                <DeviceRow key={device.id} relay={relay} device={device} />
              ))}
          </SettingsSection>
        );
      })}
      {/* This computer is on a relay this app never joined, as after `maevis up` in a shell. */}
      {views.length === 0 && own?.configured === true ? (
        <SettingsSection id="relay-devices" title={gt`Devices`} headerAction={<AddDevice />}>
          <SettingsRow
            title={gt`Use this computer from your phone or another browser`}
            description={gt`Add a device to get a link for it.`}
          />
        </SettingsSection>
      ) : null}
    </>
  );
}
