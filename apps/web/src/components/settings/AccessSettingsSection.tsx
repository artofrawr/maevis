import { useAtomValue } from "@effect/atom-react";
import {
  type AccessEnvironment,
  permissionRows,
  permissionsSummary,
} from "@maevis/client-runtime/access-matrix";
import {
  ACCESS_SETTINGS,
  type AccessSettingId,
  accessSettingTarget,
  type AccessSettingsEnvironment,
  createAccessSettingsAtom,
  createAccessSettingWriter,
  isAccessSettingSaving,
  isAccessSettingShown,
} from "@maevis/client-runtime/access-settings";
import {
  environmentWriteFailure,
  matrixState,
  matrixStateLabel,
} from "@maevis/client-runtime/environment-matrix";
import { scopedSwitch } from "@maevis/client-runtime/scoped-switch";
import { useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { accessEnvironmentsAtom } from "./accessEnvironments";
import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

export const ACCESS_SETTINGS_SECTION_ID = "access-settings";

const settingsAtom = createAccessSettingsAtom({
  accessEnvironmentsAtom,
  presentationsAtom: environmentPresentations.presentationsAtom,
});

const { save: saveSwitch } = createAccessSettingWriter({
  registry: appAtomRegistry,
  settingsAtom,
  updateSettings: serverEnvironment.updateSettings,
});

const SEARCH_IDS = {
  preview: "preview-tunnel",
} as const satisfies Record<AccessSettingId, string>;

/** Switches that write to every environment at once, and what this client may do on each. */
export function AccessSettingsSection() {
  const settings = useAtomValue(settingsAtom);
  const [showsPermissions, setShowsPermissions] = useState(false);
  const environments = settings.map(({ environment }) => environment);
  const summary = permissionsSummary(environments);
  const descriptions: Record<AccessSettingId, string> = {
    preview: "Lets other devices open an environment's local servers.",
  };
  return (
    <>
      {environments.length === 0 ? null : (
        <SettingsSection
          id={ACCESS_SETTINGS_SECTION_ID}
          title="Settings"
          description="A change applies to every environment that is connected and allows it."
        >
          {ACCESS_SETTINGS.map(({ id }) => {
            if (!isAccessSettingShown(id, settings)) return null;
            return (
              <AccessSwitch
                key={id}
                id={id}
                title={searchableSetting(SEARCH_IDS[id]).title}
                description={descriptions[id]}
                settings={settings}
              />
            );
          })}
          <SettingsRow
            title="Your permissions"
            description={summary === null ? "Checking…" : summary}
            control={
              <Button size="sm" variant="outline" onClick={() => setShowsPermissions(true)}>
                Show
              </Button>
            }
          />
        </SettingsSection>
      )}
      <Dialog open={showsPermissions} onOpenChange={setShowsPermissions}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Your permissions</DialogTitle>
            <DialogDescription>What this client may do on each environment.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Permissions environments={environments} />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function Permissions({
  environments,
}: {
  readonly environments: ReadonlyArray<AccessEnvironment>;
}) {
  return (
    <Table aria-label="Your permissions">
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Permission</TableHead>
          {environments.map(({ environmentId, label }) => (
            <TableHead key={environmentId} scope="col">
              <span dir={textDirection(label)}>{label}</span>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {permissionRows(environments).map((row) => (
          <TableRow key={row.key}>
            <TableCell>{row.name}</TableCell>
            {environments.map((environment) => (
              <TableCell key={environment.environmentId}>
                {matrixStateLabel(matrixState(row, environment))}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AccessSwitch(props: {
  readonly id: AccessSettingId;
  readonly title: string;
  readonly description: string;
  readonly settings: ReadonlyArray<AccessSettingsEnvironment>;
}) {
  const { id, title, settings } = props;
  const state = scopedSwitch(settings.flatMap((entry) => accessSettingTarget(id, entry) ?? []));
  const saving = isAccessSettingSaving(id, settings);

  const save = async (environments: ReadonlyArray<AccessEnvironment>, on: boolean) => {
    const outcome = await saveSwitch(id, environments, on);
    const failure = environmentWriteFailure(outcome);
    if (failure === null) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: failure.title,
        description: failure.message,
        actionProps: {
          children: "Try again",
          onClick: () =>
            void save(
              outcome.failed.map(({ environment }) => environment),
              on,
            ),
        },
      }),
    );
  };
  const slow = useDelayedStatus(id, saving ? true : null, 500) !== null;
  return (
    <SettingsRow
      title={title}
      description={props.description}
      status={
        state.note === null ? null : (
          <span className="block whitespace-pre-line text-muted-foreground">
            {state.mixed ? state.note : (state.details ?? state.note)}
          </span>
        )
      }
      control={
        <div className="flex items-center gap-2">
          <span className="flex size-4 items-center justify-center">
            {slow ? <Spinner /> : null}
          </span>
          <Switch
            aria-label={title}
            aria-busy={saving}
            mixed={state.mixed}
            checked={state.value}
            disabled={state.disabled}
            onCheckedChange={(on) => {
              if (!saving) void save(state.writes(on), on);
            }}
          />
        </div>
      }
    />
  );
}
