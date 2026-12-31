import { useAtomValue } from "@effect/atom-react";
import { relaySetupStateAtom, relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import type { DeviceView, RelayView } from "@maevis/relay-link";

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
  const setup = useAtomValue(relaySetupStateAtom);
  if (setup?.kind !== "waiting") return null;
  return (
    <SettingsSection title="Approve this device">
      <div role="status" className={ITEM_ROW_CLASSNAME}>
        <p className="text-sm text-foreground">
          On a device you already use, open Settings → Environments and approve this code:
        </p>
        {setup.code === null ? null : <DeviceCode code={setup.code} />}
        <p className="mt-1 text-xs text-muted-foreground">
          Until then, this device reaches only the computer it paired with.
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
  const { busy, run } = useRelayAction();
  const waiting = !device.approved && relay.approved;

  const remove = () =>
    run("Could not remove the device", async () => {
      // Refusing a device that was never let in takes nothing away.
      const confirmed =
        waiting ||
        (await requestConfirmDialog(
          `Remove ${device.name}?
It loses access to all your computers.`,
          { variant: "destructive" },
        ));
      if (confirmed === true) await relayClient.removeDevice(relay.url, device);
    });
  const disconnect = () =>
    run("Could not disconnect this device", async () => {
      const confirmed = await requestConfirmDialog(
        `Disconnect this device from ${new URL(relay.url).host}?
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
                Approve only if that device shows this code.
              </p>
            </>
          ) : device.current || !device.approved ? (
            <p className="text-xs text-muted-foreground">
              {device.current ? "This device" : "Waiting for approval"}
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
              Disconnect
            </Button>
          ) : relay.approved ? (
            <Button
              size="xs"
              variant={waiting ? "outline" : "ghost-muted"}
              disabled={busy}
              aria-label={`Remove ${device.name}`}
              onClick={() => void remove()}
            >
              Remove
            </Button>
          ) : null}
          {waiting ? (
            <Button
              size="xs"
              disabled={busy}
              aria-label={`Approve ${device.name}`}
              onClick={() =>
                void run("Could not approve the device", () =>
                  relayClient.approve(relay.url, device),
                )
              }
            >
              Approve
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The devices that share the user's computers, on each relay this app is on. */
export function RelayDevicesSettings() {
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
            title={views.length > 1 ? `Devices on ${host}` : "Devices"}
            description={`Your phones, browsers and apps on the relay ${host}. It passes on encrypted traffic and cannot read it.`}
            headerAction={relay.approved ? <AddDevice /> : undefined}
          >
            {relay.problem === null ? null : (
              <SettingsRow title="Your relay does not answer" description={relay.problem} />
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
        <SettingsSection id="relay-devices" title="Devices" headerAction={<AddDevice />}>
          <SettingsRow
            title="Use this computer from your phone or another browser"
            description="Add a device to get a link for it."
          />
        </SettingsSection>
      ) : null}
    </>
  );
}
