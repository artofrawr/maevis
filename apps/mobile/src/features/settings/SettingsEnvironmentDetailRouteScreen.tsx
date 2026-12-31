import { providerUpdateCheckFailed } from "@maevis/client-runtime/provider-update";
import { isProviderCheckPending } from "@maevis/client-runtime/state/provider-instance-display";
import { refusedUpdateReason, splitMoreInfoLink } from "@maevis/client-runtime/state/server";
import * as Dialog from "../../components/ui/Dialog";
import { hostFreezeNotice } from "@maevis/client-runtime/connection";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AuthProvidersManageScope, AuthOrchestrationReadScope } from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { ServerProvider } from "@maevis/contracts/server";
import { settlePromise, squashAtomCommandFailure } from "@maevis/client-runtime/state/runtime";
import { managedUpdatesDenial } from "@maevis/contracts/managedPolicy";
import { sessionPermissionsUnavailableMessage } from "@maevis/shared/authScopeOptions";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";
import { View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentSession, useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  ConnectionDiagnosisDetails,
  useConnectionDiagnosis,
} from "../connection/ConnectionDiagnosisDetails";
import { ConnectionTraceId } from "../connection/ConnectionTraceId";
import { computerStatusText } from "../connection/environmentStatusText";
import { LinkedEnvironmentsSection } from "../connection/LinkedEnvironmentsSection";
import { LinkSeveralEnvironmentsAction } from "../connection/LinkSeveralEnvironments";
import { useRemoveComputer } from "../connection/useRelayComputers";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { SessionPermissions } from "./access/SessionPermissions";
import { OutdatedServerUpdateSection } from "./OutdatedServerUpdateSection";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  canMaintainEnvironment,
  canUpdateEnvironmentProvider,
  supportsEnvironmentUpdate,
} from "./environment-maintenance";
import { leaveSettingsPage } from "./settings-navigation";
import { environmentReleaseCheckAtom, releaseCheckValue } from "./environmentUpdateCheck";

export function SettingsEnvironmentDetailRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
}>) {
  return (
    <EnvironmentDetail
      key={route.params.environmentId}
      environmentId={route.params.environmentId}
    />
  );
}

function EnvironmentDetail({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const removal = useRemoveComputer();
  const { connectedEnvironments } = useRemoteConnections();
  const environment = connectedEnvironments.find((entry) => entry.environmentId === environmentId);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const updateState = useAtomValue(serverEnvironment.updateStateAtom(environmentId));
  const outdated =
    useAtomValue(environmentPresentations.presentationAtom(environmentId))?.entry
      .serverUpdateRequired === true;
  const updateServer = useAtomCommand(serverEnvironment.updateServer);
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders);
  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [updatingProviders, setUpdatingProviders] = useState<
    ReadonlySet<ServerProvider["instanceId"]>
  >(() => new Set());
  const updatingProvidersRef = useRef(new Set<ServerProvider["instanceId"]>());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [releaseCheck, checkRelease] = useAtom(environmentReleaseCheckAtom(environmentId), {
    mode: "promiseExit",
  });
  const release = releaseCheckValue(releaseCheck);

  const connected = environment?.isEnabled === true && environment.connectionState === "connected";
  const allowed =
    !AsyncResult.isFailure(sessionResult) && canMaintainEnvironment(session, connected);
  const running = updateState.status === "running";
  const providerBusy =
    config?.providers.some(
      (provider) =>
        provider.updateState?.status === "running" || provider.updateState?.status === "queued",
    ) ?? false;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  // Provider updates run concurrently on the server; only environment-wide actions wait for them.
  const providerUpdateBlocked = !connected || pending !== null || running;
  const busy = providerUpdateBlocked || providerBusy || updatingProviders.size > 0;
  const disabled = !allowed || busy;
  const version = config?.environment.serverVersion;
  const checkedRelease = release?.fromVersion === version ? release : null;
  const capabilities = config?.environment.capabilities;
  const managedPolicy = config?.managedPolicy;
  const supportUrl = managedPolicy?.supportUrl;
  // The server refuses checks and installs; say so instead of offering them.
  const updatesDenial = managedUpdatesDenial(managedPolicy);
  const parsedError = error ? splitMoreInfoLink(error) : null;
  const refusal = checkedRelease?.targetVersion
    ? refusedUpdateReason(config, checkedRelease.targetVersion)
    : null;
  const updateFailure =
    updateState.status === "failed"
      ? splitMoreInfoLink(updateState.message)
      : refusal !== null
        ? splitMoreInfoLink(refusal)
        : null;

  async function run(label: string, action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(label);
    setError(null);
    setNotice(null);
    const result = await settlePromise(action);
    pendingRef.current = false;
    setPending(null);
    reportFailure(result);
  }

  function reportFailure(result: Awaited<ReturnType<typeof settlePromise>>) {
    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      setError(
        cause instanceof Error ? cause.message : "The action could not be completed. Try again.",
      );
    }
  }

  function requestServerUpdate() {
    const targetVersion = checkedRelease?.targetVersion;
    if (disabled || !targetVersion || !capabilities || !supportsEnvironmentUpdate(capabilities))
      return;
    Dialog.alert(
      environment ? `Update ${environment.environmentLabel}?` : "Update environment?",
      capabilities.serverSelfUpdate === "desktop-managed"
        ? `Install maevis ${targetVersion}. The desktop app will close and relaunch. Running threads may be interrupted.`
        : `Install maevis ${targetVersion}. The server will restart and reconnect. Running threads may be interrupted.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Update",
          onPress: () =>
            void run("server", async () => {
              if (
                AsyncResult.isFailure(
                  appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
                ) ||
                !canMaintainEnvironment(
                  appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId)),
                  connected,
                )
              )
                return;
              const result = await updateServer({
                environmentId,
                input: { targetVersion },
              });
              if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
              setNotice(`Updated to ${result.value.targetVersion}.`);
            }),
        },
      ],
    );
  }

  function requestProviderUpdate(provider: ServerProvider) {
    const instanceId = provider.instanceId;
    if (
      providerUpdateBlocked ||
      pendingRef.current ||
      updatingProvidersRef.current.has(instanceId) ||
      !readEnvironmentScope(environmentId, AuthProvidersManageScope) ||
      !canUpdateEnvironmentProvider(provider)
    )
      return;
    updatingProvidersRef.current.add(instanceId);
    setUpdatingProviders((previous) => new Set(previous).add(instanceId));
    setError(null);
    setNotice(null);
    void settlePromise(async () => {
      const result = await updateProvider({
        environmentId,
        input: { provider: provider.driver, instanceId },
      });
      if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
    }).then((result) => {
      updatingProvidersRef.current.delete(instanceId);
      setUpdatingProviders((previous) => {
        const next = new Set(previous);
        next.delete(instanceId);
        return next;
      });
      reportFailure(result);
    });
  }

  return (
    <SettingsScreen title={environment?.environmentLabel ?? "Computer"}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!environment ? (
          <Text className="text-base text-foreground-muted">
            This computer is no longer in this app.
          </Text>
        ) : (
          <>
            <ConnectionSection environment={environment} />
            <SettingsSection>
              <ListRow
                icon="person.2"
                label={"Sharing & access"}
                description="Clients and pairing codes"
                onPress={() => navigation.navigate("SettingsAccess", { scope: environmentId })}
              />
            </SettingsSection>
            {outdated ? (
              <OutdatedServerUpdateSection
                environmentId={environmentId}
                label={environment.environmentLabel}
              />
            ) : !connected ? (
              <Text className="px-2 text-sm text-foreground-muted">
                Connect to this computer to manage it.
              </Text>
            ) : !allowed ? (
              <Text className="px-2 text-sm text-foreground-muted">
                {AsyncResult.isFailure(sessionResult) || session === null || !session.authenticated
                  ? sessionPermissionsUnavailableMessage({
                      connected,
                      failed: AsyncResult.isFailure(sessionResult),
                      rejected:
                        !AsyncResult.isFailure(sessionResult) && session?.authenticated === false,
                    })
                  : "This connection does not have permission to manage the environment."}
              </Text>
            ) : null}
            {parsedError ? (
              <Text selectable className="px-2 text-sm text-danger-foreground">
                {parsedError.text}
                {parsedError.moreInfoUrl ? (
                  <>
                    {" "}
                    <Text
                      accessibilityRole="link"
                      className="underline"
                      onPress={() => void tryOpenExternalUrl(parsedError.moreInfoUrl!)}
                    >
                      More info
                    </Text>
                  </>
                ) : null}
              </Text>
            ) : null}
            {notice ? <Text className="px-2 text-sm text-foreground-muted">{notice}</Text> : null}
            {config && !outdated ? (
              <>
                <SettingsSection title="maevis">
                  <View className="gap-1 p-4">
                    <Text className="text-base text-foreground">
                      {connected ? (
                        <>Version {version}</>
                      ) : (
                        `Last known host version ${config.environment.serverVersion}`
                      )}
                    </Text>
                    {managedPolicy ? (
                      <Text className="text-sm text-foreground-muted">
                        Managed by {managedPolicy.organization}
                      </Text>
                    ) : null}
                    {updatesDenial ? (
                      <Text className="text-sm text-foreground-muted">{updatesDenial}</Text>
                    ) : null}
                    {running ? (
                      <Text className="text-sm text-foreground-muted">
                        {updateState.stage === "resuming"
                          ? "Restarting and reconnecting…"
                          : "Downloading update…"}
                      </Text>
                    ) : updateFailure ? (
                      <Text selectable className="text-sm text-danger-foreground">
                        {updateFailure.text}
                      </Text>
                    ) : null}
                    {checkedRelease && !updatesDenial ? (
                      <Text className="text-sm text-foreground-muted">
                        {checkedRelease.targetVersion
                          ? `Version ${checkedRelease.targetVersion} is available.`
                          : "You are up to date."}
                      </Text>
                    ) : null}
                    {checkedRelease?.targetVersion &&
                    !updatesDenial &&
                    !supportsEnvironmentUpdate(config.environment.capabilities) ? (
                      <Text className="text-sm text-foreground-muted">
                        {capabilities?.serverSelfUpdate === "desktop-managed"
                          ? "Update the desktop app on this machine."
                          : "Update and restart maevis on this machine."}
                      </Text>
                    ) : null}
                  </View>
                  {updateFailure?.moreInfoUrl ? (
                    <SettingsActionRow
                      icon="safari"
                      label="More info"
                      onPress={() => void tryOpenExternalUrl(updateFailure.moreInfoUrl!)}
                    />
                  ) : null}
                  {supportUrl ? (
                    <SettingsActionRow
                      icon="questionmark.bubble"
                      label={`Get help from ${managedPolicy.organization}`}
                      onPress={() => void tryOpenExternalUrl(supportUrl)}
                    />
                  ) : null}
                  {updatesDenial ? null : (
                    <SettingsActionRow
                      icon="arrow.clockwise"
                      label="Check for updates"
                      disabled={disabled}
                      loading={pending === "check"}
                      onPress={() => {
                        if (disabled) return;
                        const fromVersion = config.environment.serverVersion;
                        void run("check", async () => {
                          const exit = await checkRelease(async () => fromVersion);
                          // `run` owns the error message, so a failed lookup rethrows to it.
                          if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
                        });
                      }}
                    />
                  )}
                  {checkedRelease?.targetVersion &&
                  !updatesDenial &&
                  refusal === null &&
                  supportsEnvironmentUpdate(config.environment.capabilities) ? (
                    <SettingsActionRow
                      icon="arrow.up.circle"
                      label={`Update to ${checkedRelease.targetVersion}`}
                      disabled={disabled}
                      loading={pending === "server" || running}
                      onPress={requestServerUpdate}
                    />
                  ) : null}
                </SettingsSection>
                <SettingsSection title="Providers">
                  <SettingsActionRow
                    icon="arrow.clockwise"
                    label="Refresh providers"
                    disabled={busy || !canRead}
                    loading={pending === "refresh"}
                    onPress={() => {
                      if (busy || !canRead) return;
                      void run("refresh", async () => {
                        if (!readEnvironmentScope(environmentId, AuthOrchestrationReadScope))
                          return;
                        const result = await refreshProviders({
                          environmentId,
                          input: { refreshModels: true, reloadSecrets: true },
                        });
                        if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
                        setNotice("Provider status refreshed.");
                      });
                    }}
                  />
                  {config.providers
                    .filter((provider) => provider.enabled)
                    .map((provider) => (
                      <View key={provider.instanceId}>
                        <View className="gap-1 p-4">
                          <View className="flex-row items-center gap-2">
                            <ProviderIcon
                              provider={provider.driver}
                              iconUrl={provider.iconUrl}
                              size={18}
                            />
                            <Text className="min-w-0 flex-1 text-base font-maevis-medium text-foreground">
                              {provider.displayName ?? provider.driver}
                            </Text>
                          </View>
                          <Text className="text-sm text-foreground-muted">
                            {provider.versionAdvisory?.latestVersion &&
                            !providerUpdateCheckFailed(
                              provider.versionAdvisory,
                              provider.compatibilityAdvisory,
                            )
                              ? `${
                                  provider.installed
                                    ? (provider.version ?? "Version unknown")
                                    : provider.driver !== "acpRegistry" &&
                                        isProviderCheckPending(provider)
                                      ? "Checking…"
                                      : "Not installed"
                                } · Latest ${provider.versionAdvisory.latestVersion}`
                              : provider.installed
                                ? (provider.version ?? "Version unknown")
                                : provider.driver !== "acpRegistry" &&
                                    isProviderCheckPending(provider)
                                  ? "Checking…"
                                  : "Not installed"}
                          </Text>
                          {provider.updateState && provider.updateState.status !== "idle" ? (
                            <Text
                              selectable
                              className={
                                provider.updateState.status === "failed"
                                  ? "text-sm text-danger-foreground"
                                  : "text-sm text-foreground-muted"
                              }
                            >
                              {provider.updateState.message ??
                                {
                                  queued: "Update queued",
                                  running: "Update running",
                                  succeeded: "Update succeeded",
                                  failed: "Update failed",
                                  unchanged: "Update unchanged",
                                }[provider.updateState.status]}
                            </Text>
                          ) : null}
                          {providerUpdateCheckFailed(
                            provider.versionAdvisory,
                            provider.compatibilityAdvisory,
                          ) ? (
                            <Text className="text-sm text-foreground-muted">
                              Could not check for updates
                            </Text>
                          ) : null}
                          {provider.compatibilityAdvisory?.message ? (
                            <Text selectable className="text-sm text-foreground-muted">
                              {provider.compatibilityAdvisory.message}
                            </Text>
                          ) : null}
                          {provider.unavailableReason || provider.message ? (
                            <Text selectable className="text-sm text-foreground-muted">
                              {provider.unavailableReason ?? provider.message}
                            </Text>
                          ) : null}
                          {provider.versionAdvisory?.status === "behind_latest" &&
                          !provider.versionAdvisory.canUpdate ? (
                            <Text className="text-sm text-foreground-muted">
                              Update this provider on the environment's machine.
                            </Text>
                          ) : null}
                        </View>
                        {canUpdateEnvironmentProvider(provider) ? (
                          <SettingsActionRow
                            icon="arrow.up.circle"
                            label={`Update ${provider.displayName ?? provider.driver}`}
                            disabled={
                              providerUpdateBlocked ||
                              updatingProviders.has(provider.instanceId) ||
                              !canManageProviders
                            }
                            loading={updatingProviders.has(provider.instanceId)}
                            onPress={() => requestProviderUpdate(provider)}
                          />
                        ) : null}
                      </View>
                    ))}
                </SettingsSection>
              </>
            ) : null}
            {connected ? (
              <>
                <LinkedEnvironmentsSection
                  environmentId={environmentId}
                  environmentLabel={environment.environmentLabel}
                />
                <LinkSeveralEnvironmentsAction
                  environmentId={environmentId}
                  environmentLabel={environment.environmentLabel}
                />
              </>
            ) : null}
            <SettingsSection>
              <SettingsActionRow
                icon="trash"
                tone="danger"
                label="Remove computer"
                loading={removal.busy}
                onPress={() =>
                  removal.remove({
                    name: environment.environmentLabel,
                    environmentId,
                    onRemoved: () => {
                      if (!navigation.isFocused()) return;
                      leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
                    },
                  })
                }
              />
            </SettingsSection>
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

/** Whether this device uses the computer, how it is doing, and what to try when it does not answer. */
function ConnectionSection(props: { readonly environment: ConnectedEnvironmentSummary }) {
  const { environment } = props;
  const { environmentId } = environment;
  const { onReconnectEnvironment, onSetEnvironmentEnabled, onSetEnvironmentPinned } =
    useRemoteConnections();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const { diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  const enabled = environment.isEnabled;
  const connected = enabled && environment.connectionState === "connected";
  const freeze = enabled
    ? hostFreezeNotice(environment.environmentLabel, config?.lastEventLoopStall)
    : null;
  const failed = enabled && environment.connectionError !== null;
  return (
    <SettingsSection title="Connection" separated>
      <SettingsSwitchRow
        icon="bolt.horizontal.circle"
        label="Use this computer"
        subtitle={computerStatusText(environment)}
        value={enabled}
        onValueChange={(next) => void onSetEnvironmentEnabled(environmentId, next)}
      />
      {diagnosis !== null || freeze !== null ? (
        <View className="gap-3 px-4 py-4">
          {diagnosis === null ? null : (
            <>
              <Text className="text-base text-danger-foreground">{diagnosis.headline}</Text>
              {diagnosis.retryAttempt === null ? null : (
                <Text className="text-sm text-foreground-muted">
                  {`Retrying · attempt ${diagnosis.retryAttempt}`}
                </Text>
              )}
              <ConnectionDiagnosisDetails
                hostLabel={environment.environmentLabel}
                diagnosis={diagnosis}
              />
              {failed && environment.connectionErrorTraceId ? (
                <Text className="text-sm text-foreground-muted">
                  <ConnectionTraceId traceId={environment.connectionErrorTraceId} />
                </Text>
              ) : null}
            </>
          )}
          {freeze === null ? null : (
            <Text className="text-sm text-warning-foreground">
              {`${freeze.title}. ${freeze.description}`}
            </Text>
          )}
        </View>
      ) : null}
      {enabled && !connected ? (
        <SettingsActionRow
          icon="arrow.clockwise"
          label="Reconnect"
          onPress={() => void onReconnectEnvironment(environmentId)}
        />
      ) : null}
      <SettingsSwitchRow
        icon="pin"
        label="Pin"
        subtitle="Pinned computers come first in lists."
        value={environment.isPinned}
        onValueChange={(pinned) => void onSetEnvironmentPinned(environmentId, pinned)}
      />
      <SessionPermissions environmentId={environmentId} connected={connected} />
    </SettingsSection>
  );
}
