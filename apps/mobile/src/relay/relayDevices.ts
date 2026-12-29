import type { DeviceView, RelayView } from "@maevis/relay-link";

/** Devices this phone could approve and has not announced yet; adds them to `announced`. */
export function newlyWaitingDevices(
  views: ReadonlyArray<RelayView>,
  announced: Set<string>,
): ReadonlyArray<DeviceView> {
  const waiting = views
    .filter((view) => view.approved)
    .flatMap((view) => view.devices)
    .filter((device) => !device.approved && !announced.has(device.key));
  for (const device of waiting) announced.add(device.key);
  return waiting;
}
