import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { orderPinnedEnvironmentsFirst } from "@maevis/client-runtime/state/presentation";
import { relaySetupStateAtom } from "@maevis/client-runtime/state/relay-setup";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { Fragment, useState } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { useSetEnvironmentPinned } from "~/hooks/useEnvironmentPin";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useWatchRelays } from "~/relay/RelayCoordinator";
import { environmentIdsKey } from "~/state/environmentAtomList";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironment,
} from "~/state/environments";
import { usePeerLinkHosts } from "~/state/peerLinks";
import { environmentUpdateStatesAtom } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "~/versionSkew";
import { isPinnedSectionBoundary } from "../../hooks/useEnvironmentPin";
import { ServerUpdatesAction, type ServerUpdateTarget } from "../ServerUpdateAction";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AddComputerDialog } from "./AddComputerDialog";
import { MissingComputerRow, NoComputers, ThisComputerRow } from "./ComputerRows";
import { DeviceNotificationSettings } from "./DeviceNotificationSettings";
import { EnvironmentsMap } from "./EnvironmentsMap";
import { LinkedEnvironmentsSettings } from "./LinkedEnvironmentsSettings";
import { LoadBalancingSettings } from "./LoadBalancingSettings";
import { LocalEnvironmentSetting } from "./LocalEnvironmentSetting";
import { PullRequestRoutingSettings } from "./PullRequestRoutingSettings";
import { ApproveThisDevice, RelayDevicesSettings } from "./RelayDevicesSettings";
import { SavedBackendListRow } from "./SavedEnvironmentRows";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useSearchableSetting, useSettingsSubsection } from "./settingsSearch";
import { ThisComputerRelay } from "./ThisComputerRelay";
import { useRelayComputers, useRemoveComputer } from "./useRelayComputers";

/** The computers this app works on and the devices that share them. */
export function EnvironmentsSettings() {
  const subsection = useSettingsSubsection();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const primaryEnvironment = usePrimaryEnvironment();
  const peerLinkHosts = usePeerLinkHosts();
  const relay = useAtomValue(relaySetupStateAtom);
  const { missing } = useRelayComputers();
  const removal = useRemoveComputer();
  const [removingId, setRemovingId] = useState<EnvironmentId | null>(null);
  const setEnvironmentEnabled = useAtomCommand(environmentCatalog.setEnabled, {
    reportFailure: false,
  });
  const setPinned = useSetEnvironmentPinned();
  useWatchRelays();
  const savedEnvironments = environments.filter(
    (environment) => environment.entry.target._tag !== "PrimaryConnectionTarget",
  );
  const listedEnvironments = savedEnvironments.filter(
    (environment) => !isDesktopLocalConnectionTarget(environment.entry.target),
  );
  const hasPinnedListedEnvironments = listedEnvironments.some((environment) => environment.pinned);
  const savedUpdateStates = useAtomValue(
    environmentUpdateStatesAtom(
      environmentIdsKey(savedEnvironments.map(({ environmentId }) => environmentId)),
    ),
  );
  const savedServerUpdateStates = savedEnvironments.map((environment, index) => ({
    environment,
    updateStatus: savedUpdateStates[index]!.status,
  }));
  const savedServerUpdateTargets = savedServerUpdateStates.flatMap(
    ({ environment, updateStatus }): ServerUpdateTarget[] => {
      const mismatch = resolveServerConfigVersionMismatch(environment.serverConfig, m);
      const selfUpdate = resolveServerSelfUpdateCapability(environment.serverConfig);
      const desktopAppUpdate = supportsDesktopAppUpdate(environment.serverConfig);
      if (
        !mismatch ||
        updateStatus === "running" ||
        !environment.entry.enabled ||
        environment.connection.phase !== "connected" ||
        isDesktopLocalConnectionTarget(environment.entry.target) ||
        selfUpdate === null ||
        (selfUpdate === "desktop-managed" && !desktopAppUpdate)
      ) {
        return [];
      }
      return [
        {
          environmentId: environment.environmentId,
          serverLabel: environment.label,
          selfUpdate,
          installation: environment.serverConfig?.environment.capabilities.serverInstallation,
          desktopAppUpdate,
          targetVersion: mismatch.clientVersion,
        },
      ];
    },
  );
  const loadBalancingEnvironments = orderPinnedEnvironmentsFirst(
    [
      ...(primaryEnvironment ? [primaryEnvironment] : []),
      ...savedEnvironments.filter((environment) => environment.entry.enabled),
    ].filter((environment) => environment.connection.phase !== "unsupported"),
    (environment) => environment.pinned,
  );
  // The list says it all while every computer comes over the relay; the map is for links between them.
  const roomForMap = useMediaQuery("md");
  const [pickedView, setPickedView] = useState<"map" | "list" | null>(null);
  const nothingToMap = savedEnvironments.length === 0;
  const view = roomForMap && !nothingToMap ? (pickedView ?? "list") : "list";

  const setEnabled = async (environmentId: EnvironmentId, enabled: boolean) => {
    const result = await setEnvironmentEnabled({ environmentId, enabled });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: enabled ? gt`Could not switch it on` : gt`Could not switch it off`,
        description: errorDisplayMessage(error, m) ?? String(error),
      }),
    );
  };
  const remove = async ({ environmentId, label }: EnvironmentPresentation) => {
    setRemovingId(environmentId);
    await removal.remove({ name: label, environmentId });
    setRemovingId(null);
  };
  const savedRow = (environment: EnvironmentPresentation) => (
    <SavedBackendListRow
      key={environment.environmentId}
      environment={environment}
      removingEnvironmentId={removingId}
      onSetEnabled={setEnabled}
      onSetPinned={setPinned}
      onRemove={remove}
    />
  );
  const noComputers = environments.length === 0 && missing.length === 0;

  return (
    <SettingsPageContainer>
      <ApproveThisDevice />
      {window.desktopBridge || primaryEnvironment ? (
        <SettingsSection {...subsection("this-computer")}>
          {window.desktopBridge ? <LocalEnvironmentSetting /> : null}
          {primaryEnvironment ? (
            <ThisComputerRelay
              environmentId={primaryEnvironment.environmentId}
              computerName={primaryEnvironment.label}
            />
          ) : null}
        </SettingsSection>
      ) : null}
      <SettingsSection
        {...searchableSetting("remote-environments")}
        titleAction={
          roomForMap && !nothingToMap ? (
            <ToggleGroup
              className="ms-2"
              aria-label={gt`Show computers as`}
              value={[view]}
              onValueChange={([next]) => {
                if (next === "map" || next === "list") setPickedView(next);
              }}
            >
              <Toggle value="map">
                {gt({ context: "view switch: show machines as a diagram" })`Map`}
              </Toggle>
              <Toggle value="list">
                {gt({ context: "view switch: show items as a list" })`List`}
              </Toggle>
            </ToggleGroup>
          ) : null
        }
        headerAction={
          <div className="flex items-center gap-1">
            {savedServerUpdateTargets.length > 0 ? (
              <ServerUpdatesAction targets={savedServerUpdateTargets} variant="ghost-muted" />
            ) : null}
            {relay?.kind === "ready" ? <AddComputerDialog relayUrl={relay.relayUrl} /> : null}
          </div>
        }
      >
        {view === "map" ? (
          <EnvironmentsMap
            footerId={searchableSetting("linked-environments").id}
            renderSavedEnvironment={(environment) =>
              listedEnvironments.some(
                ({ environmentId }) => environmentId === environment.environmentId,
              )
                ? savedRow(environment)
                : null
            }
          />
        ) : (
          <>
            {environments
              .filter((environment) => !listedEnvironments.includes(environment))
              .map((environment) => (
                <ThisComputerRow key={environment.environmentId} environment={environment} />
              ))}
            {listedEnvironments.map((environment, index) => (
              <Fragment key={environment.environmentId}>
                {hasPinnedListedEnvironments && index === 0 ? (
                  <ListHeading>
                    <T context="section heading for pinned environments">Pinned</T>
                  </ListHeading>
                ) : null}
                {hasPinnedListedEnvironments &&
                isPinnedSectionBoundary(listedEnvironments, index, ({ pinned }) => pinned) ? (
                  <ListHeading>
                    <T context="section heading for unpinned computers">Other computers</T>
                  </ListHeading>
                ) : null}
                {savedRow(environment)}
              </Fragment>
            ))}
          </>
        )}
        {missing.map(({ relay: listedOn, machine }) => (
          <MissingComputerRow key={machine.id} relay={listedOn} machine={machine} />
        ))}
        {noComputers ? <NoComputers /> : null}
      </SettingsSection>
      <RelayDevicesSettings />
      {view === "list" && environments.length + missing.length > 1
        ? peerLinkHosts.map((environment, index) => (
            <LinkedEnvironmentsSettings
              key={environment.environmentId}
              environmentId={environment.environmentId}
              environmentLabel={peerLinkHosts.length > 1 ? environment.label : null}
              isSearchTarget={index === 0}
            />
          ))
        : null}
      <DeviceNotificationSettings />
      <LoadBalancingSettings environments={loadBalancingEnvironments} />
      <PullRequestRoutingSettings environments={loadBalancingEnvironments} />
    </SettingsPageContainer>
  );
}

function ListHeading({ children }: { readonly children: React.ReactNode }) {
  return (
    <div className="bg-muted/20 px-3 py-1.5 text-xs font-medium text-muted-foreground sm:px-4">
      {children}
    </div>
  );
}
