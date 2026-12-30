import { useAtomValue } from "@effect/atom-react";
import { relayViewsAtom } from "@maevis/client-runtime/state/relay-setup";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  chooseNotifications,
  type NotificationChoice,
  notificationSupport,
  useNotificationChoice,
} from "~/relay/notifications";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useReportError } from "./useRelayAction";

const DEFAULT_QUIET_HOURS = { start: "22:00", end: "08:00" };

/** Notifications for this browser, from every computer on the relay that serves it. */
export function DeviceNotificationSettings() {
  const gt = useGT();
  const reportError = useReportError();
  const views = useAtomValue(relayViewsAtom);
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
            : gt`An approval or a question, from any of your computers. The relay cannot read them.`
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
