import { delegatableScopes } from "@maevis/client-runtime/environment-access";
import { thrownErrorMessage } from "@maevis/client-runtime/errors";

import { managedCapabilityDenial } from "@maevis/client-runtime/contract-labels";
import { SessionPermissions } from "./SessionPermissions";
import { Navigate, useLocation, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, EllipsisIcon, PencilIcon, PinIcon, PinOffIcon } from "lucide-react";
import { useAtomValue } from "@effect/atom-react";
import { type ReactNode, useState } from "react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  type AuthPairingCredentialResult,
} from "@maevis/contracts/auth";
import { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { DesktopWslState } from "@maevis/contracts/ipc";
import { allowsPreviewTunnel, isManagedSettingPath } from "@maevis/contracts/managedPolicy";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";
import { settlePromise } from "@maevis/client-runtime/state/runtime";
import * as Cause from "effect/Cause";

import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import {
  applyWslEnableSelection,
  isWslSettingsRowVisible,
  resolveLocalVersionStatusLabel,
} from "./ConnectionsSettings.logic";
import { useAccessEnvironment } from "./useAccessEnvironment";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { ManagedByOrganization } from "../ManagedPolicy";
import { useSearchableSetting } from "./settingsSearch";
import { EnvironmentIconMenu } from "./EnvironmentIconPicker";
import { RenameEnvironmentDialog } from "./RenameEnvironmentDialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Spinner } from "../ui/spinner";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "~/versionSkew";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionState,
} from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import {
  desktopWslAccessStateAtom,
  refreshDesktopWslState,
  setDesktopWslState,
} from "~/state/desktopWslState";
import { useDesktopUpdateState } from "~/state/desktopUpdate";
import { useEnvironment, useEnvironments, usePrimaryEnvironment } from "~/state/environments";
import { useSetEnvironmentPinned } from "~/hooks/useEnvironmentPin";
import { useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { serverEnvironment } from "~/state/server";
import { ServerUpdateAction, ServerUpdateProgress } from "../ServerUpdateAction";
import { CreatePairingLink } from "./AuthorizedClientsSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { ACCESS_SETTINGS_SECTION_ID, AccessSettingsSection } from "./AccessSettingsSection";
import {
  AccessClientsSettings,
  ALL_CLIENTS_SECTION_ID,
  type PairingLinkSharing,
} from "./AccessClientsSettings";
import { LocalEnvironmentMcpUrlRow } from "./SavedEnvironmentRows";

// Colons are invalid in distro names, keeping picker sentinels collision-free.
const BACKEND_VALUE_DEFAULT_WSL = "backend:default-wsl";
const BACKEND_VALUE_WSL_OFF = "backend:wsl-off";

// Subscribes on its own so desktop download progress does not re-render the page.
function LocalVersionStatusLabel() {
  const m = useMessages();
  const updateState = useDesktopUpdateState();
  return (
    <span className="text-xs text-muted-foreground">
      {resolveLocalVersionStatusLabel(updateState, m)}
    </span>
  );
}

/** Opens an environment's page with the dialog for a new pairing link. */
const CREATE_LINK_TARGET = "create-pairing-link";
/** Where the clients table was before it moved to the top. */
const AUTHORIZED_CLIENTS_TARGET = "authorized-clients";
const CLIENTS_FALLBACKS = {
  [AUTHORIZED_CLIENTS_TARGET]: ALL_CLIENTS_SECTION_ID,
  [CREATE_LINK_TARGET]: ALL_CLIENTS_SECTION_ID,
};
/** One environment's settings are in its own section. */
const ENVIRONMENT_FALLBACKS = {
  ...CLIENTS_FALLBACKS,
  [ACCESS_SETTINGS_SECTION_ID]: "connections-environment",
};

/** Who may reach one environment, and what it offers them. */
export function AccessSettings() {
  const { search } = useSettingsScope();
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const machine = search.machine === undefined ? null : EnvironmentId.make(search.machine);
  const { candidates, environment } = useAccessEnvironment(machine);
  const target = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  const several = candidates.length > 1;
  if (machine !== null && environment?.environmentId !== machine) {
    return (
      <SettingsPageContainer>
        <div className="flex flex-wrap items-center gap-3 px-3 text-sm text-muted-foreground sm:px-4">
          <p>{m(msg("This environment is no longer available."))}</p>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void navigate({
                to: "/settings/access",
                search: (previous) => ({ ...previous, machine: undefined }),
                hash: "",
              })
            }
          >
            {gt`All environments`}
          </Button>
        </div>
      </SettingsPageContainer>
    );
  }
  // Search and links name a section. All but the clients belong to one environment.
  const everyClient = target === ALL_CLIENTS_SECTION_ID;
  const needsEnvironment =
    target !== "" &&
    !everyClient &&
    target !== AUTHORIZED_CLIENTS_TARGET &&
    target !== ACCESS_SETTINGS_SECTION_ID;
  if (several && environment !== null && (machine === null ? needsEnvironment : everyClient)) {
    return (
      <Navigate
        to="/settings/access"
        search={(previous) => ({
          ...previous,
          machine: everyClient ? undefined : environment.environmentId,
        })}
        hash={target}
        replace
      />
    );
  }
  const openEnvironment = (environmentId: EnvironmentId, hash: string) =>
    void navigate({
      to: "/settings/access",
      search: (previous) => ({ ...previous, machine: environmentId }),
      hash,
      resetScroll: false,
    });
  const accessEnvironmentId = environment?.environmentId ?? null;
  const links = {
    onCreateLink: (id: EnvironmentId) => openEnvironment(id, CREATE_LINK_TARGET),
  };
  return (
    <SettingsPageContainer
      searchTargetFallbacks={
        several && machine === null ? CLIENTS_FALLBACKS : ENVIRONMENT_FALLBACKS
      }
    >
      {several && machine === null ? (
        <>
          <AccessClientsSettings environmentId={null} {...links} />
          <AccessSettingsSection />
        </>
      ) : (
        // Keyed so pairing credentials and pending work never carry over to another environment.
        <ConnectionsSettingsContent
          key={accessEnvironmentId ?? "none"}
          accessEnvironmentId={accessEnvironmentId}
          renderClients={({ createLink, sharing }) =>
            accessEnvironmentId === null ? null : (
              <AccessClientsSettings
                environmentId={accessEnvironmentId}
                createLink={createLink}
                sharing={sharing}
                {...links}
              />
            )
          }
          createsLink={target === CREATE_LINK_TARGET}
        />
      )}
    </SettingsPageContainer>
  );
}

function ConnectionsSettingsContent({
  accessEnvironmentId,
  createsLink = false,
  renderClients,
}: {
  readonly accessEnvironmentId: EnvironmentId | null;
  readonly createsLink?: boolean;
  readonly renderClients?: (props: {
    readonly createLink: ReactNode;
    readonly sharing: PairingLinkSharing;
  }) => ReactNode;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const desktopBridge = window.desktopBridge;
  const { environments } = useEnvironments();
  const primaryEnvironment = usePrimaryEnvironment();
  const handleSetEnvironmentPinned = useSetEnvironmentPinned();
  const primaryEnvironmentId = primaryEnvironment?.environmentId ?? null;
  const accessEnvironment = useEnvironment(accessEnvironmentId);
  // Pinned when the dialog opens, so a change of selection never renames another server.
  const [renameEnvironmentId, setRenameEnvironmentId] = useState<EnvironmentId | null>(null);
  const renameEnvironment = useEnvironment(renameEnvironmentId);
  // WSL controls change the backend this app spawned.
  const isPrimaryAccess =
    accessEnvironmentId !== null && accessEnvironmentId === primaryEnvironmentId;
  const accessSessionState = useEnvironmentSessionState(accessEnvironmentId);
  const [createdPairingCredentials, setCreatedPairingCredentials] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const [newestPairingLinkId, setNewestPairingLinkId] = useState<string | null>(null);
  const handlePairingLinkCreated = (created: AuthPairingCredentialResult, watched: boolean) => {
    setCreatedPairingCredentials((current) => new Map(current).set(created.id, created.credential));
    if (watched) setNewestPairingLinkId(created.id);
  };
  const [isUpdatingWslBackend, setIsUpdatingWslBackend] = useState(false);
  const [desktopWslMutationError, setDesktopWslMutationError] = useState<string | null>(null);
  type PendingWslChange =
    | { readonly kind: "disable"; readonly wasWslOnly: boolean }
    | { readonly kind: "distro"; readonly nextDistro: string | null }
    | { readonly kind: "enable"; readonly nextDistro: string | null }
    | { readonly kind: "wsl-only"; readonly nextValue: boolean };
  const [pendingWslChange, setPendingWslChange] = useState<PendingWslChange | null>(null);
  const isWslConfirmDialogOpen = pendingWslChange !== null;
  const primaryServerConfig = primaryEnvironment?.serverConfig ?? null;
  const primaryVersionMismatch = resolveServerConfigVersionMismatch(primaryServerConfig, m);
  const primaryServerUpdateState = useAtomValue(
    serverEnvironment.updateStateAtom(primaryEnvironmentId),
  );
  const canWriteAccess = useEnvironmentScope(accessEnvironmentId, AuthAccessWriteScope);
  const canMaintain = useEnvironmentScope(accessEnvironmentId, AuthEnvironmentMaintainScope);
  const canManageLocalBackend = isPrimaryAccess && !isLocalEnvironmentDisabled() && canMaintain;
  const desktopWsl = useEnvironmentQuery(
    canManageLocalBackend && desktopBridge ? desktopWslAccessStateAtom : null,
    m,
  );
  const desktopWslState = desktopWsl.data;
  const desktopWslError = desktopWslMutationError ?? desktopWsl.error;
  const isLoadingWslState = desktopWsl.isPending && desktopWsl.data === null;

  const updateAccessSettings = useUpdateEnvironmentSettings(accessEnvironmentId);
  const applyWslSettingChange = async (apply: () => Promise<DesktopWslState>) => {
    if (
      !desktopBridge ||
      primaryEnvironmentId === null ||
      !readEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope)
    )
      return;
    setIsUpdatingWslBackend(true);
    setDesktopWslMutationError(null);
    const settled = await settlePromise(apply);
    if (settled._tag === "Success") {
      setDesktopWslState(settled.value);
    } else {
      const error = Cause.squash(settled.cause);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to update WSL backend.`;
      setDesktopWslMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not change WSL backend`,
          description: message,
        }),
      );
      refreshDesktopWslState();
    }
    setIsUpdatingWslBackend(false);
  };

  const loadWslState = () => {
    setDesktopWslMutationError(null);
    refreshDesktopWslState();
  };

  const hasWslRegistrationToLose = environments.some((environment) =>
    isDesktopLocalConnectionTarget(environment.entry.target),
  );

  const handleSelectWslMode = (value: string) => {
    if (!desktopBridge || !desktopWslState) return;
    const defaultDistroName =
      desktopWslState.distros.find((distro) => distro.isDefault)?.name ?? null;
    if (value === BACKEND_VALUE_WSL_OFF) {
      // Unavailable WSL can remain wslOnly while disabled; switching to Windows must clear both.
      if (!desktopWslState.enabled && !desktopWslState.wslOnly) return;
      const wasWslOnly = desktopWslState.wslOnly;
      if (hasWslRegistrationToLose || wasWslOnly) {
        setPendingWslChange({ kind: "disable", wasWslOnly });
        return;
      }
      void applyWslSettingChange(() => desktopBridge.setWslBackendEnabled(false));
      return;
    }
    const nextDistro = value === BACKEND_VALUE_DEFAULT_WSL ? null : value;
    const resolvedNext = nextDistro ?? defaultDistroName;
    if (!desktopWslState.enabled) {
      setPendingWslChange({ kind: "enable", nextDistro });
      return;
    }
    const resolvedCurrent = desktopWslState.distro ?? defaultDistroName;
    if (resolvedCurrent === resolvedNext) return;
    if (hasWslRegistrationToLose || desktopWslState.wslOnly) {
      setPendingWslChange({ kind: "distro", nextDistro });
      return;
    }
    void applyWslSettingChange(() => desktopBridge.setWslDistro(nextDistro));
  };

  const handleConfirmEnableWsl = (mode: "both" | "wsl-only") => {
    if (!desktopBridge || !pendingWslChange || pendingWslChange.kind !== "enable") return;
    const nextDistro = pendingWslChange.nextDistro;
    setPendingWslChange(null);
    const persistedDistro = desktopWslState?.distro ?? null;
    void applyWslSettingChange(() =>
      applyWslEnableSelection({
        bridge: desktopBridge,
        mode,
        nextDistro,
        persistedDistro,
      }),
    );
  };

  const handleToggleWslOnly = (enabled: boolean) => {
    if (!desktopBridge || !desktopWslState || desktopWslState.wslOnly === enabled) return;
    setPendingWslChange({ kind: "wsl-only", nextValue: enabled });
  };

  const handleConfirmWslChange = () => {
    if (!desktopBridge || !pendingWslChange) return;
    const change = pendingWslChange;
    if (change.kind === "enable") return;
    setPendingWslChange(null);
    if (change.kind === "disable") {
      void applyWslSettingChange(async () => {
        const next = await desktopBridge.setWslBackendEnabled(false);
        if (next.wslOnly) {
          return await desktopBridge.setWslOnly(false);
        }
        return next;
      });
      return;
    }
    if (change.kind === "distro") {
      void applyWslSettingChange(() => desktopBridge.setWslDistro(change.nextDistro));
      return;
    }
    void applyWslSettingChange(() => desktopBridge.setWslOnly(change.nextValue));
  };

  const renderWslRow = () => {
    if (!desktopWslState) {
      if (
        isWslSettingsRowVisible({ state: null, error: desktopWslError }) &&
        canManageLocalBackend
      ) {
        return (
          <SettingsRow
            {...searchableSetting("wsl-backend")}
            description={gt`Couldn't load the WSL backend state.`}
            status={<span className="block text-destructive">{desktopWslError}</span>}
            control={
              <Button
                size="sm"
                variant="outline"
                onClick={loadWslState}
                disabled={isLoadingWslState}
              >
                {isLoadingWslState ? gt`Retrying…` : gt`Retry`}
              </Button>
            }
          />
        );
      }
      return null;
    }
    if (!isWslSettingsRowVisible({ state: desktopWslState, error: desktopWslError })) {
      return null;
    }
    if (!desktopWslState.available) {
      return (
        <SettingsRow
          {...searchableSetting("wsl-backend")}
          description={gt`WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.`}
          status={
            desktopWslError ? (
              <span className="block text-destructive">{desktopWslError}</span>
            ) : null
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={isUpdatingWslBackend}
              onClick={() => handleSelectWslMode(BACKEND_VALUE_WSL_OFF)}
            >
              <T>Switch to Windows</T>
            </Button>
          }
        />
      );
    }
    const defaultDistroName =
      desktopWslState.distros.find((distro) => distro.isDefault)?.name ?? null;
    const selectValue = !desktopWslState.enabled
      ? BACKEND_VALUE_WSL_OFF
      : (desktopWslState.distro ?? defaultDistroName ?? BACKEND_VALUE_DEFAULT_WSL);
    const selectLabel =
      selectValue === BACKEND_VALUE_WSL_OFF
        ? gt({ context: "WSL backend is off" })`Off`
        : selectValue === BACKEND_VALUE_DEFAULT_WSL
          ? gt`Default distro`
          : selectValue;
    return (
      <>
        <SettingsRow
          {...searchableSetting("wsl-backend")}
          description={gt`Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.`}
          status={
            desktopWslError ? (
              <span className="block text-destructive">{desktopWslError}</span>
            ) : desktopWslState.preflightError ? (
              <span className="block text-destructive">
                <T>
                  WSL backend couldn't start: <Var>{desktopWslState.preflightError}</Var>
                </T>
              </span>
            ) : null
          }
          control={
            <Select
              value={selectValue}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                handleSelectWslMode(value);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`WSL backend`}
                disabled={isUpdatingWslBackend}
              >
                <SelectValue>{selectLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value={BACKEND_VALUE_WSL_OFF}>
                  {gt({ context: "WSL backend is off" })`Off`}
                </SelectItem>
                {desktopWslState.distros.length === 0 ? (
                  <SelectItem hideIndicator value={BACKEND_VALUE_DEFAULT_WSL}>
                    <T>Default distro</T>
                  </SelectItem>
                ) : (
                  desktopWslState.distros.map((distro) => (
                    <SelectItem hideIndicator key={distro.name} value={distro.name}>
                      {distro.name}
                      {distro.isDefault ? ` ${gt`(default)`}` : ""}
                    </SelectItem>
                  ))
                )}
              </SelectPopup>
            </Select>
          }
        />
        {desktopWslState.enabled ? (
          <SettingsRow
            title={gt`WSL only`}
            description={gt`Run only the WSL backend. maevis restarts when this changes.`}
            className="bg-muted/20 pl-7 sm:pl-8"
            control={
              <Switch
                checked={desktopWslState.wslOnly}
                disabled={isUpdatingWslBackend}
                onCheckedChange={(checked) => handleToggleWslOnly(checked)}
                aria-label={gt`Run WSL only`}
              />
            }
          />
        ) : null}
      </>
    );
  };

  const accessServerConfig = accessEnvironment?.serverConfig ?? null;
  const renameDialog = renameEnvironment ? (
    <RenameEnvironmentDialog
      open
      onOpenChange={(open) => {
        if (!open) setRenameEnvironmentId(null);
      }}
      target={{
        environmentId: renameEnvironment.environmentId,
        label: renameEnvironment.label,
        serverConfig:
          renameEnvironment.connection.phase === "connected"
            ? renameEnvironment.serverConfig
            : null,
      }}
    />
  ) : null;
  const accessPolicy = accessServerConfig?.managedPolicy;
  const previewTunnelDenial =
    managedCapabilityDenial(accessPolicy, "previewTunnel", m) ??
    (accessPolicy !== undefined && isManagedSettingPath(accessPolicy, "enablePreviewTunnel")
      ? gt`Managed by ${{ organization: accessPolicy.organization }}.`
      : undefined);
  const primarySettings = (
    <>
      {renameDialog}
      {accessEnvironmentId !== null ? (
        <>
          {renderClients?.({
            createLink: canWriteAccess ? (
              <CreatePairingLink
                environmentId={accessEnvironmentId}
                initiallyOpen={createsLink}
                delegatableScopes={delegatableScopes(accessSessionState.data)}
                onPairingLinkCreated={handlePairingLinkCreated}
              />
            ) : null,
            sharing: {
              newestLinkId: newestPairingLinkId,
              credentials: createdPairingCredentials,
              localUrl: isPrimaryAccess ? (accessEnvironment?.displayUrl ?? null) : null,
            },
          })}
          <SettingsSection
            {...searchableSetting("connections-environment")}
            title={accessEnvironment?.label ?? gt`This computer`}
            icon={
              <EnvironmentMachineIcon
                aria-hidden
                kind={
                  accessServerConfig ? resolveEnvironmentMachineKind(accessServerConfig) : "desktop"
                }
                className="size-4"
              />
            }
            headerAction={
              accessEnvironmentId !== null ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label={gt`More actions for this computer`}
                      />
                    }
                  >
                    <EllipsisIcon className="size-3.5" />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {accessEnvironment ? (
                      <MenuItem
                        onClick={() =>
                          handleSetEnvironmentPinned(
                            accessEnvironment.environmentId,
                            !accessEnvironment.pinned,
                          )
                        }
                      >
                        {accessEnvironment.pinned ? <PinOffIcon /> : <PinIcon />}
                        {accessEnvironment.pinned
                          ? gt({ context: "verb, unpin an environment" })`Unpin`
                          : gt({ context: "verb, pin an environment" })`Pin`}
                      </MenuItem>
                    ) : null}
                    <EnvironmentIconMenu
                      environmentId={accessEnvironmentId}
                      serverConfig={accessServerConfig}
                    />
                    <MenuItem onClick={() => setRenameEnvironmentId(accessEnvironmentId)}>
                      <PencilIcon />
                      <T>Rename…</T>
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              ) : null
            }
          >
            {accessServerConfig?.managedPolicy ? (
              <div className="px-3 py-2 sm:px-4">
                <ManagedByOrganization policy={accessServerConfig.managedPolicy} />
              </div>
            ) : null}
            {canManageLocalBackend ? (
              <SettingsRow
                title={gt`Version`}
                description={
                  primaryServerUpdateState.status !== "idle" ? (
                    <ServerUpdateProgress state={primaryServerUpdateState} />
                  ) : (
                    [
                      primaryServerConfig === null
                        ? null
                        : primaryEnvironment?.connection.phase === "connected"
                          ? primaryServerConfig.environment.serverVersion
                          : gt`Last known host version ${{ version: primaryServerConfig.environment.serverVersion }}`,
                      primaryEnvironment?.displayUrl ?? null,
                    ]
                      .filter((value): value is string => value !== null)
                      .join(" · ") || gt`Loading…`
                  )
                }
                control={
                  primaryVersionMismatch &&
                  primaryEnvironmentId !== null &&
                  primaryServerUpdateState.status !== "running" ? (
                    <ServerUpdateAction
                      size="sm"
                      environmentId={primaryEnvironmentId}
                      serverLabel={
                        primaryEnvironment
                          ? gt`${{ environment: primaryEnvironment.label }} server`
                          : gt`server`
                      }
                      selfUpdate={resolveServerSelfUpdateCapability(primaryServerConfig)}
                      installation={
                        primaryServerConfig?.environment.capabilities.serverInstallation
                      }
                      desktopAppUpdate={supportsDesktopAppUpdate(primaryServerConfig)}
                      targetVersion={primaryVersionMismatch.clientVersion}
                      label={
                        primaryServerUpdateState.status === "failed"
                          ? gt`Retry update`
                          : gt`Update to ${{ version: primaryVersionMismatch.clientVersion }}`
                      }
                    />
                  ) : primaryServerUpdateState.status === "idle" && primaryServerConfig ? (
                    <LocalVersionStatusLabel />
                  ) : undefined
                }
              />
            ) : null}
            {canManageLocalBackend && desktopBridge ? renderWslRow() : null}
            {isPrimaryAccess && accessEnvironment ? (
              <LocalEnvironmentMcpUrlRow entry={accessEnvironment.entry} />
            ) : null}
            {accessServerConfig?.environment.capabilities.previewTunnelSetting ? (
              <SettingsRow
                title={searchableSetting("preview-tunnel").title}
                description={gt`Lets other devices open this computer's local servers through port forwarding.`}
                managed={previewTunnelDenial}
                control={
                  <Switch
                    checked={allowsPreviewTunnel(accessServerConfig)}
                    disabled={!canWriteAccess}
                    aria-label={gt`Allow the preview tunnel`}
                    onCheckedChange={(enabled) =>
                      void updateAccessSettings({ enablePreviewTunnel: enabled })
                    }
                  />
                }
              />
            ) : null}
            {accessEnvironment ? (
              <details className="group px-3 sm:px-4">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <T>Permissions</T>
                  <ChevronRightIcon
                    aria-hidden
                    className="size-3 text-muted-foreground group-open:rotate-90"
                  />
                </summary>
                <SessionPermissions
                  environmentId={accessEnvironment.environmentId}
                  connected={accessEnvironment.connection.phase === "connected"}
                />
              </details>
            ) : null}
          </SettingsSection>

          <AlertDialog
            open={isWslConfirmDialogOpen && canManageLocalBackend}
            onOpenChange={(open) => {
              if (isUpdatingWslBackend) return;
              if (!open) setPendingWslChange(null);
            }}
          >
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {pendingWslChange?.kind === "disable"
                    ? pendingWslChange.wasWslOnly
                      ? gt`Turn off WSL and switch back to Windows?`
                      : gt`Disable WSL backend?`
                    : pendingWslChange?.kind === "distro"
                      ? gt`Switch WSL distro?`
                      : pendingWslChange?.kind === "enable"
                        ? gt`Start the WSL backend`
                        : pendingWslChange?.nextValue
                          ? gt`Run only the WSL backend?`
                          : gt`Re-enable the Windows backend?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {pendingWslChange?.kind === "disable"
                    ? pendingWslChange.wasWslOnly
                      ? gt`maevis will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.`
                      : gt`The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in maevis until you re-enable WSL.`
                    : pendingWslChange?.kind === "distro"
                      ? gt`maevis will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.`
                      : pendingWslChange?.kind === "enable"
                        ? gt`Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.`
                        : pendingWslChange?.nextValue
                          ? gt`maevis will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.`
                          : gt`maevis will restart and bring the Windows backend back up alongside WSL.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  disabled={isUpdatingWslBackend}
                  render={<Button variant="outline" disabled={isUpdatingWslBackend} />}
                >
                  <T>Cancel</T>
                </AlertDialogClose>
                {pendingWslChange?.kind === "enable" ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => handleConfirmEnableWsl("wsl-only")}
                      disabled={isUpdatingWslBackend || !canManageLocalBackend}
                    >
                      {isUpdatingWslBackend ? (
                        <>
                          <Spinner size="sm" />
                          <T>Applying…</T>
                        </>
                      ) : (
                        gt`Use only WSL`
                      )}
                    </Button>
                    <Button
                      variant="default"
                      onClick={() => handleConfirmEnableWsl("both")}
                      disabled={isUpdatingWslBackend || !canManageLocalBackend}
                    >
                      {isUpdatingWslBackend ? (
                        <>
                          <Spinner size="sm" />
                          <T>Applying…</T>
                        </>
                      ) : (
                        gt`Run both backends`
                      )}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant={
                      pendingWslChange?.kind === "disable" ||
                      (pendingWslChange?.kind === "wsl-only" && pendingWslChange.nextValue)
                        ? "destructive"
                        : "default"
                    }
                    onClick={handleConfirmWslChange}
                    disabled={isUpdatingWslBackend || !canManageLocalBackend}
                  >
                    {isUpdatingWslBackend ? (
                      <>
                        <Spinner size="sm" />
                        <T>Applying…</T>
                      </>
                    ) : pendingWslChange?.kind === "disable" ? (
                      pendingWslChange.wasWslOnly ? (
                        gt`Switch to Windows`
                      ) : (
                        gt`Disable WSL`
                      )
                    ) : pendingWslChange?.kind === "distro" ? (
                      gt`Switch distro`
                    ) : pendingWslChange?.nextValue ? (
                      gt`Restart and enable`
                    ) : (
                      gt`Restart and disable`
                    )}
                  </Button>
                )}
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </>
      ) : (
        <SettingsSection {...searchableSetting("connections-environment")}>
          <SettingsRow
            title={gt`No environment selected`}
            description={gt`Connect an environment to view its settings and access.`}
          />
        </SettingsSection>
      )}
    </>
  );

  return primarySettings;
}
