import { useAtomValue } from "@effect/atom-react";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";
import { useGT, useMessages } from "gt-react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { environmentPresentations } from "../../state/presentation";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { serverEnvironment } from "../../state/server";
import { useConnectionDiagnosis } from "./ConnectionDiagnosisDetails";
import { ConnectionStatusDot } from "./ConnectionStatusDot";
import { computerStatusText } from "./environmentStatusText";

/** One saved computer with its state; opens its own page. */
export function ComputerRow(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly onPress: () => void;
}) {
  const { environment } = props;
  const gt = useGT();
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(environment.environmentId));
  const presentation = useAtomValue(
    environmentPresentations.presentationAtom(environment.environmentId),
  );
  const { diagnosis } = useConnectionDiagnosis(environment.environmentId, presentation);
  const { connectionState } = environment;
  const shown = environment.isEnabled || connectionState === "unsupported";
  return (
    <ListRow
      leading={
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(config)}
          size={20}
          tintColorClassName="accent-icon"
        />
      }
      mark={
        <ConnectionStatusDot
          state={shown ? connectionState : "available"}
          pulse={shown && (connectionState === "connecting" || connectionState === "reconnecting")}
          size={8}
        />
      }
      label={environment.environmentLabel}
      {...(diagnosis === null
        ? { description: computerStatusText(environment, m) }
        : { problem: diagnosis.headline })}
      {...(environment.isPinned
        ? { detail: gt({ context: "section heading for pinned environments" })`Pinned` }
        : {})}
      onPress={props.onPress}
    />
  );
}
