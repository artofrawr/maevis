import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import {
  refreshToolsEnvironment,
  type ToolsEnvironment,
  unreadToolsEnvironments,
} from "@maevis/client-runtime/tools-matrix";

import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { MatrixListRow } from "./components/EnvironmentMatrix";
import { SettingsSection } from "./components/SettingsSection";

/** The environments whose servers couldn't be read, each with a way to try again. */
export function UnreadToolsSection(props: {
  readonly environments: ReadonlyArray<ToolsEnvironment>;
}) {
  const unread = unreadToolsEnvironments(props.environments);
  if (unread.length === 0) return null;
  const named = props.environments.length > 1;
  return (
    <SettingsSection separated>
      {unread.map(({ environment, error, pending, title }) => (
        <MatrixListRow
          key={environment.environmentId}
          title={named ? environment.label : title}
          note={{
            tone: "muted",
            text: [
              ...(named ? [title] : []),
              errorDisplayMessage(error) ?? "The environment request failed.",
            ].join("\n"),
          }}
          action={pending ? "Checking…" : "Try again"}
          disabled={pending}
          onPress={() => refreshToolsEnvironment(appAtomRegistry, serverEnvironment, environment)}
        />
      ))}
    </SettingsSection>
  );
}
