import { usageAccessReadsSentence } from "@maevis/client-runtime/state/usage-access";
import {
  type ProviderInstanceConfig,
  withProviderUsageAccess,
} from "@maevis/contracts/providerInstance";

import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

/** Whether maevis may read an agent's usage, and what it reads. */
export function ProviderUsageAccess(props: {
  readonly instance: ProviderInstanceConfig;
  readonly disabled: boolean;
  readonly onApply: (next: ProviderInstanceConfig) => void;
}) {
  const { instance } = props;
  const reads = usageAccessReadsSentence(instance.driver);
  if (reads === null) return null;
  return (
    <SettingsSection footer={reads}>
      <SettingsSwitchRow
        label="Show in Usage"
        value={instance.usageAccess === "allowed"}
        disabled={props.disabled}
        onValueChange={(allowed) =>
          props.onApply(
            withProviderUsageAccess(instance, instance.driver, allowed ? "allowed" : "denied"),
          )
        }
      />
    </SettingsSection>
  );
}
