import { FORMATTING_LOCALE } from "@maevis/shared/formattingLocale";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { speechLanguageLabel } from "@maevis/client-runtime/speech-model-search";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  cancelSpeechSynthesisModelDownload,
  downloadSpeechSynthesisModel,
  getCloudSpeechKeys,
  getSpeechSynthesisModels,
  isSpeechModelBusyError,
  linkSpeechSynthesisModels,
  removeSpeechSynthesisModel,
  speechModelDownloadErrorDetail,
} from "@maevis/client-runtime/voice-input";
import type { PreparedConnection } from "@maevis/client-runtime/connection";
import { AuthFilesystemReadScope, AuthSettingsWriteScope } from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import {
  CloudSpeechSynthesisProvider,
  READ_ALOUD_LABELS,
  READ_ALOUD_SPEEDS,
  EMPTY_SPEECH_SYNTHESIS_CATALOG,
  WORD_TIMING_MODEL_ID,
  type ReadAloudSettings,
  type SpeechSynthesisCatalog,
  type SpeechSynthesisModelInstall,
  type SpeechSynthesisProvider,
} from "@maevis/contracts/readAloud";
import { CLOUD_SPEECH_PROVIDER_NAMES } from "@maevis/contracts/speech";
import { foldSearchText } from "@maevis/shared/path";
import {
  getClientSettings,
  useClientSettings,
  updateClientSettings,
} from "../../hooks/useSettings";

import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { readAloudController } from "../../speech/readAloud";
import {
  CheckIcon,
  DownloadIcon,
  KeyRoundIcon,
  StarIcon,
  Trash2Icon,
  UnplugIcon,
  XIcon,
} from "lucide-react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  SelectGroupLabel,
} from "../ui/select";
import {
  SettingsInertControl,
  SettingsRow,
  SettingsSearchTarget,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useCloudRead } from "./CloudVoiceConfiguration";
import { CatalogCombobox } from "./CatalogCombobox";
import { ModelCatalogToolbar } from "./ModelCatalogToolbar";
import { orderSpeechLanguages, formatSpeechModelSize } from "./SpeechModelComparison";
import { preferredSpeechLanguages } from "../../speech/preferredSpeechLanguages";
import { ReadAloudKeyDialog } from "./ReadAloudKeyDialog";
import { SpeechProviderIcon } from "./SpeechProviderIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function LocalSpeechModel({
  prepared,
  model,
  selected,
  recommended,
  refreshing,
  onSelect,
  selectLock,
  onDownloaded,
  onChanged,
}: {
  prepared: PreparedConnection;
  model: SpeechSynthesisCatalog["models"][number];
  selected: boolean;
  recommended: boolean;
  /** A catalog request is in flight; polling waits for it rather than aborting it. */
  refreshing: boolean;
  onSelect: () => void;
  /** Why this device's model choice can't change in the current settings scope. */
  selectLock: string | undefined;
  onDownloaded: () => void;
  onChanged: () => void;
}) {
  const languages = model.languages ?? [];
  const canManage = useEnvironmentScope(prepared.environmentId, AuthSettingsWriteScope);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState("");
  const install = model.install;
  const downloading = install?.state === "downloading" || install?.state === "verifying";
  const removeLabel = install?.linkedFrom
    ? `Stop using your ${model.name} file; the file stays on disk`
    : `Delete ${model.name}`;
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- Poll the environment's download progress while it runs.
  useEffect(() => {
    if ((!downloading && !requesting) || refreshing) return;
    const timer = window.setTimeout(onChanged, 1_000);
    return () => window.clearTimeout(timer);
  }, [downloading, requesting, refreshing, onChanged]);
  if (!install) return null;
  const run = async (action: "download" | "cancel" | "remove") => {
    setRequesting(true);
    setError("");
    try {
      const catalog = await runEnvironmentSpeech(
        action === "download"
          ? downloadSpeechSynthesisModel(prepared, model.id)
          : action === "cancel"
            ? cancelSpeechSynthesisModelDownload(prepared, model.id)
            : removeSpeechSynthesisModel(prepared, model.id),
      );
      // A cancelled download also resolves, with the model still downloadable.
      const installed = catalog.models.find((entry) => entry.id === model.id)?.install?.state;
      if (action === "download" && installed === "installed") onDownloaded();
    } catch (cause) {
      setError(
        isSpeechModelBusyError(cause)
          ? "Only one model can be downloaded or changed at a time. Wait for the current one to finish, then try again."
          : action === "download"
            ? (speechModelDownloadErrorDetail(cause) ??
              "Could not download the model. Check the environment’s connection and disk space.")
            : "Could not change the model. Try again.",
      );
    }
    setRequesting(false);
    onChanged();
  };
  const progress =
    install.downloaded === undefined || install.size === 0
      ? 0
      : Math.min(100, (install.downloaded / install.size) * 100);
  return (
    <div className="px-3 py-3">
      <div className="flex flex-col gap-2.5 @min-[28rem]/voice-models:flex-row @min-[28rem]/voice-models:items-start @min-[28rem]/voice-models:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium leading-5">{model.name}</span>
            {recommended && (
              <Badge variant="outline">
                <StarIcon className="mr-1 size-3" />
                Recommended
              </Badge>
            )}
          </div>
          {model.description ? (
            <p className="mt-0.5 text-xs leading-normal text-muted-foreground">
              {model.description}
            </p>
          ) : null}
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
            {languages.length > 1 ? (
              <span>
                {`${languages.length} ${languages.length === 1 ? "language" : "languages"}`}
              </span>
            ) : languages[0] ? (
              <span>{speechLanguageLabel(languages[0])}</span>
            ) : null}
            <span>{formatSpeechModelSize(install.size)}</span>
          </div>
          {install.linkedFrom && (
            <p className="mt-0.5 break-all text-2xs text-muted-foreground">
              Using your file at {install.linkedFrom}
            </p>
          )}
          {downloading && (
            <div className="mt-2">
              <div
                role="progressbar"
                aria-label={`${model.name} download progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress)}
                className="h-1 overflow-hidden rounded-full bg-muted forced-colors:border"
              >
                <div
                  className="h-full bg-primary transition-[width] duration-200 forced-colors:bg-[Highlight]"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="mt-1 text-2xs text-muted-foreground">
                {install.state === "verifying"
                  ? "Verifying download…"
                  : `${Math.round(progress)}% downloaded`}
              </p>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
          {downloading ? (
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={`Cancel ${model.name} download`}
              disabled={!canManage}
              onClick={() => void run("cancel")}
            >
              <XIcon className="size-3.5" />
            </Button>
          ) : install.state === "downloadable" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canManage || requesting}
              onClick={() => void run("download")}
            >
              <DownloadIcon />
              Download
            </Button>
          ) : selected ? (
            <Button size="sm" variant="secondary" disabled>
              <CheckIcon />
              Selected
            </Button>
          ) : selectLock === undefined ? (
            <Button size="sm" variant="outline" onClick={onSelect}>
              Use model
            </Button>
          ) : (
            <SettingsInertControl reason={selectLock}>
              <Button size="sm" variant="outline">
                Use model
              </Button>
            </SettingsInertControl>
          )}
          {install.state === "installed" && (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="outline"
                  disabled={!canManage || requesting}
                  aria-label={removeLabel}
                  onClick={() => void run("remove")}
                />
              }
              label={removeLabel}
            >
              {install.linkedFrom ? <UnplugIcon /> : <Trash2Icon />}
            </SharedTooltipTrigger>
          )}
        </div>
      </div>
    </div>
  );
}

/** The environment's model that times spoken words for providers that report none. */
function WordTimingRow({
  prepared,
  install,
  refreshing,
  onChanged,
}: {
  prepared: PreparedConnection;
  install: SpeechSynthesisModelInstall;
  /** A catalog request is in flight; polling waits for it rather than aborting it. */
  refreshing: boolean;
  onChanged: () => void;
}) {
  const canManage = useEnvironmentScope(prepared.environmentId, AuthSettingsWriteScope);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState("");
  const downloading = install.state === "downloading" || install.state === "verifying";
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- Poll the environment's download progress while it runs.
  useEffect(() => {
    if ((!downloading && !requesting) || refreshing) return;
    const timer = window.setTimeout(onChanged, 1_000);
    return () => window.clearTimeout(timer);
  }, [downloading, requesting, refreshing, onChanged]);
  const run = async (action: "download" | "cancel" | "remove") => {
    setRequesting(true);
    setError("");
    try {
      await runEnvironmentSpeech(
        action === "download"
          ? downloadSpeechSynthesisModel(prepared, WORD_TIMING_MODEL_ID)
          : action === "cancel"
            ? cancelSpeechSynthesisModelDownload(prepared, WORD_TIMING_MODEL_ID)
            : removeSpeechSynthesisModel(prepared, WORD_TIMING_MODEL_ID),
      );
    } catch (cause) {
      setError(
        isSpeechModelBusyError(cause)
          ? "Only one model can be downloaded or changed at a time. Wait for the current one to finish, then try again."
          : action === "download"
            ? (speechModelDownloadErrorDetail(cause) ??
              "Could not download the model. Check the environment’s connection and disk space.")
            : "Could not change the model. Try again.",
      );
    }
    setRequesting(false);
    onChanged();
  };
  const progress =
    install.downloaded === undefined || install.size === 0
      ? 0
      : Math.min(100, (install.downloaded / install.size) * 100);
  return (
    <SettingsRow
      title="Word timing"
      description={
        error ? (
          <span role="alert" className="text-destructive">
            {error}
          </span>
        ) : downloading ? (
          install.state === "verifying" ? (
            "Verifying download…"
          ) : (
            `${Math.round(progress)}% downloaded`
          )
        ) : (
          "Follows each spoken word exactly and starts reading right at the word you pick. Without it, the highlight is estimated. The model is for non-commercial use only."
        )
      }
      control={
        downloading ? (
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="Cancel word timing download"
            disabled={!canManage}
            onClick={() => void run("cancel")}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : install.state === "installed" ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="outline"
                disabled={!canManage || requesting}
                aria-label="Delete the word timing model"
                onClick={() => void run("remove")}
              />
            }
            label="Delete the word timing model"
          >
            <Trash2Icon />
          </SharedTooltipTrigger>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={!canManage || requesting}
            onClick={() => void run("download")}
          >
            <DownloadIcon />
            {`Download ${formatSpeechModelSize(install.size)}`}
          </Button>
        )
      }
    />
  );
}

/** Links model files already on the environment instead of downloading them. */
function LocalSpeechModelLink({
  prepared,
  onChanged,
}: {
  prepared: PreparedConnection;
  onChanged: () => void;
}) {
  const canManage = useEnvironmentScope(prepared.environmentId, AuthSettingsWriteScope);
  const canReadFiles = useEnvironmentScope(prepared.environmentId, AuthFilesystemReadScope);
  const [path, setPath] = useState("");
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState("");
  if (!canManage || !canReadFiles) return null;
  return (
    <form
      className="mb-2 flex flex-col items-start gap-2 @min-[28rem]/voice-models:flex-row @min-[28rem]/voice-models:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        setLinking(true);
        setError("");
        void runEnvironmentSpeech(linkSpeechSynthesisModels(prepared, path))
          .then(
            () => setPath(""),
            (cause) =>
              setError(
                isSpeechModelBusyError(cause)
                  ? "Only one model can be downloaded or changed at a time. Wait for the current one to finish, then try again."
                  : (speechModelDownloadErrorDetail(cause) ??
                      "No speech model file was found at that path."),
              ),
          )
          .finally(() => {
            setLinking(false);
            onChanged();
          });
      }}
    >
      <div className="w-full min-w-0 flex-1">
        <Input
          size="compact"
          aria-label="Path to a model file or folder already on this environment"
          placeholder="Already downloaded elsewhere? Paste the model file or folder path"
          dir="ltr"
          value={path}
          onChange={(event) => setPath(event.target.value)}
        />
        {error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={linking || !path.trim()}>
        Use existing
      </Button>
    </form>
  );
}

type LocalModelSort = "recommended" | "size";
type LocalModelEntry = SpeechSynthesisCatalog["models"][number];

/** Read aloud's local models, browsed like transcription models: by name, language, and size. */
function LocalSpeechModelBrowser({
  prepared,
  models,
  selectedModel,
  refreshing,
  onSelect,
  onChanged,
}: {
  prepared: PreparedConnection;
  models: ReadonlyArray<LocalModelEntry>;
  selectedModel: string;
  refreshing: boolean;
  onSelect: (id: string) => void;
  onChanged: () => void;
}) {
  const { reason: selectLock } = useSettingsControlLock({ devicePreference: true });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<LocalModelSort>("recommended");
  const [downloadedOnly, setDownloadedOnly] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [preferred] = useState(preferredSpeechLanguages);
  const spoken = [...new Set(models.flatMap((entry) => entry.languages ?? []))];
  const defaultLanguage = preferred.find((code) => spoken.includes(code));
  const selectedLanguages = selection ?? (defaultLanguage ? [defaultLanguage] : []);
  const query = foldSearchText(search.trim());
  const order = (entry: LocalModelEntry) =>
    entry.id === selectedModel
      ? 0
      : entry.install?.state === "installed"
        ? 1
        : entry.install?.state === "downloading" || entry.install?.state === "verifying"
          ? 2
          : 3;
  const shown = models
    .filter(
      (entry) =>
        selectedLanguages.every((code) => entry.languages?.includes(code) ?? true) &&
        (!downloadedOnly || entry.install?.state === "installed") &&
        (!query || foldSearchText(`${entry.name} ${entry.description ?? ""}`).includes(query)),
    )
    .toSorted((left, right) =>
      sort === "size"
        ? (left.install?.size ?? 0) - (right.install?.size ?? 0)
        : order(left) - order(right) ||
          Number(right.recommended === true) - Number(left.recommended === true),
    );
  const selected = models.find((entry) => entry.id === selectedModel);
  const rendered = selected && !shown.includes(selected) ? [selected, ...shown] : shown;
  const sortLabels: Record<LocalModelSort, string> = {
    recommended: "Recommended",
    size: "Smallest",
  };
  return (
    <SettingsRow
      title="Models"
      description="Downloaded once to the selected environment, which reads replies without the text leaving it."
      className="@container/voice-models"
    >
      <ModelCatalogToolbar
        searchLabel="Search speech models"
        search={search}
        onSearch={setSearch}
        languages={orderSpeechLanguages(spoken, preferred)}
        selectedLanguages={selectedLanguages}
        onSelectLanguages={setSelection}
        sort={sort}
        sortLabels={sortLabels}
        onSort={setSort}
        downloadedOnly={downloadedOnly}
        onDownloadedOnly={setDownloadedOnly}
      />
      <div
        className="mt-2 mb-2 max-h-96 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/60"
        role="region"
        aria-label="Read-aloud models"
        tabIndex={0}
      >
        {shown.length === 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground">No models match.</p>
        )}
        {rendered.map((entry) => (
          <LocalSpeechModel
            key={`${prepared.environmentId}:${entry.id}`}
            prepared={prepared}
            model={entry}
            selected={entry.id === selectedModel}
            recommended={entry.recommended === true}
            refreshing={refreshing}
            onSelect={() => onSelect(entry.id)}
            selectLock={selectLock}
            onDownloaded={() => {
              // Settings may have moved on while the model downloaded.
              const current = getClientSettings().readAloud;
              if (
                selectLock === undefined &&
                current.provider === "local" &&
                current.environmentId === prepared.environmentId
              )
                void updateClientSettings({
                  readAloud: { ...current, model: entry.id, voice: "" },
                });
            }}
            onChanged={onChanged}
          />
        ))}
      </div>
      <LocalSpeechModelLink prepared={prepared} onChanged={onChanged} />
    </SettingsRow>
  );
}

/** The device's read-aloud choice, which a project or checkout scope can't change. */
function DeviceSelectionLock({ children }: { children: ReactNode }) {
  const { reason } = useSettingsControlLock({ devicePreference: true });
  if (reason === undefined) return children;
  return <SettingsInertControl reason={reason}>{children}</SettingsInertControl>;
}

export function ReadAloudSettingsSection() {
  const speedFormat = new Intl.NumberFormat(FORMATTING_LOCALE);
  const settings = useClientSettings((value) => value.readAloud);
  const { environments } = useEnvironments();

  const prepared = Option.getOrNull(usePreparedConnection(settings.environmentId));
  const [catalogVersion, setCatalogVersion] = useState(0);
  // A hosted provider is confirmed in its key dialog before read aloud switches to it.
  const [pendingCloud, setPendingCloud] = useState<{
    readonly provider: CloudSpeechSynthesisProvider;
    readonly environmentId: EnvironmentId;
  } | null>(null);
  const catalogKey = JSON.stringify([settings.environmentId, settings.provider]);
  const [catalogState, setCatalogState] = useState<{
    key: string;
    version: number;
    catalog: SpeechSynthesisCatalog;
    failed: boolean;
  }>({ key: "", version: -1, catalog: EMPTY_SPEECH_SYNTHESIS_CATALOG, failed: false });
  const catalog =
    catalogState.key === catalogKey ? catalogState.catalog : EMPTY_SPEECH_SYNTHESIS_CATALOG;
  const error =
    catalogState.key === catalogKey && catalogState.version === catalogVersion
      ? catalogState.failed
        ? "Could not load speech models. Check the selected environment and provider configuration."
        : catalog.error || ""
      : "";
  const model = settings.model || catalog.defaultModel;
  const localModels =
    settings.provider === "local" ? catalog.models.filter((entry) => entry.install) : [];
  const refreshCatalog = () => setCatalogVersion((value) => value + 1);
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- The preview belongs to this page, so closing settings stops it.
  useEffect(
    () => () => {
      if (readAloudController.getSnapshot().id === "read-aloud-preview") readAloudController.stop();
    },
    [],
  );
  const state = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const remote = settings.provider !== "off" && settings.provider !== "system";
  const change = (patch: Partial<ReadAloudSettings>) => {
    readAloudController.stop();
    void updateClientSettings({ readAloud: { ...settings, ...patch } });
  };
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- The browser loads its installed voices asynchronously.
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const refresh = () => setSystemVoices(speechSynthesis.getVoices());
    refresh();
    speechSynthesis.addEventListener("voiceschanged", refresh);
    return () => speechSynthesis.removeEventListener("voiceschanged", refresh);
  }, []);
  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- Fetch speech model and voice choices from the selected environment.
  useEffect(() => {
    if (!remote || !prepared) return;
    const abort = new AbortController();
    void runEnvironmentSpeech(
      getSpeechSynthesisModels(prepared, settings.provider as SpeechSynthesisProvider),
      { signal: abort.signal },
    ).then(
      (result) => {
        if (!abort.signal.aborted)
          setCatalogState({
            key: catalogKey,
            version: catalogVersion,
            catalog: result,
            failed: false,
          });
      },
      () => {
        if (!abort.signal.aborted)
          setCatalogState({
            key: catalogKey,
            version: catalogVersion,
            catalog: EMPTY_SPEECH_SYNTHESIS_CATALOG,
            failed: true,
          });
      },
    );
    return () => abort.abort();
  }, [prepared, remote, settings.provider, catalogKey, catalogVersion]);
  const modelEntry = catalog.models.find((entry) => entry.id === model);
  const voices =
    settings.provider === "system"
      ? systemVoices.map((voice) => ({ id: voice.voiceURI, name: voice.name }))
      : (modelEntry?.voices ?? []).map((voice) => ({
          id: voice,
          name: modelEntry?.voiceNames?.[voice] ?? voice,
        }));
  const source = remote ? `${settings.provider}:${settings.environmentId}` : settings.provider;
  const cloudProvider =
    remote && settings.provider !== "local"
      ? (settings.provider as CloudSpeechSynthesisProvider)
      : null;
  const [keys, refreshKeys] = useCloudRead(cloudProvider ? prepared : null, getCloudSpeechKeys);
  const keyMissing =
    cloudProvider !== null &&
    AsyncResult.isSuccess(keys) &&
    !keys.waiting &&
    keys.value?.[cloudProvider] === false;
  const pendingEnvironment = environments.find(
    (entry) => entry.environmentId === pendingCloud?.environmentId,
  );
  const selectedEnvironment = environments.find(
    (entry) => entry.environmentId === settings.environmentId,
  );
  return (
    <SettingsSection id="read-aloud-section" title="Read aloud">
      <SettingsSearchTarget id="read-aloud">
        <SettingsRow
          title="Speech provider"
          description={
            keyMissing && cloudProvider ? (
              <span className="text-destructive">
                {selectedEnvironment
                  ? `${selectedEnvironment.label} has no ${CLOUD_SPEECH_PROVIDER_NAMES[cloudProvider]} API key. Add one with the key button.`
                  : `This environment has no ${CLOUD_SPEECH_PROVIDER_NAMES[cloudProvider]} API key. Add one with the key button.`}
              </span>
            ) : remote && error ? (
              <span className="text-destructive">{error}</span>
            ) : (
              "Read completed replies with the play button beside Copy. Hosted providers receive the response text through the selected environment; a local model runs on it."
            )
          }
          control={
            <div className="flex min-w-0 items-center gap-1.5">
              <DeviceSelectionLock>
                <Select
                  value={source}
                  onValueChange={(value) => {
                    if (!value) return;
                    if (value === "off" || value === "system")
                      change({ provider: value, environmentId: null, model: "", voice: "" });
                    else {
                      const [provider, ...rest] = value.split(":");
                      const environment = environments.find(
                        (entry) => entry.environmentId === rest.join(":"),
                      );
                      if (!environment) return;
                      if (provider === "local")
                        change({
                          provider: "local",
                          environmentId: environment.environmentId,
                          model: "",
                          voice: "",
                        });
                      else
                        setPendingCloud({
                          provider: provider as CloudSpeechSynthesisProvider,
                          environmentId: environment.environmentId,
                        });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label="Read-aloud provider"
                    className="w-auto min-w-0 max-w-72"
                  >
                    <SelectValue>
                      <span className="flex min-w-0 items-center gap-2">
                        {settings.provider === "local" ? (
                          <EnvironmentMachineIcon
                            aria-hidden
                            kind={resolveEnvironmentMachineKind(
                              selectedEnvironment?.serverConfig ?? null,
                            )}
                            className="size-4"
                          />
                        ) : (
                          <SpeechProviderIcon provider={settings.provider} />
                        )}
                        <span className="truncate">
                          {settings.provider === "local" ? (
                            (selectedEnvironment?.label ?? "Chosen environment (unavailable)")
                          ) : remote ? (
                            // The environment is muted, as in the transcription picker.
                            <>
                              {READ_ALOUD_LABELS[settings.provider]}{" "}
                              <span className="text-muted-foreground">
                                via {selectedEnvironment?.label ?? "unavailable environment"}
                              </span>
                            </>
                          ) : settings.provider === "system" ? (
                            "System voices"
                          ) : (
                            "Off"
                          )}
                        </span>
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem value="off">
                      <span className="flex items-center gap-2">
                        <SpeechProviderIcon provider="off" />
                        Off
                      </span>
                    </SelectItem>
                    <SelectGroup>
                      <SelectGroupLabel>On this device</SelectGroupLabel>
                      <SelectItem value="system">
                        <span className="flex items-center gap-2">
                          <SpeechProviderIcon provider="system" />
                          System voices
                        </span>
                      </SelectItem>
                    </SelectGroup>
                    {environments.length > 0 && (
                      <SelectGroup>
                        <SelectGroupLabel>On an environment</SelectGroupLabel>
                        {environments.map((environment) => (
                          <SelectItem
                            key={environment.environmentId}
                            value={`local:${environment.environmentId}`}
                          >
                            <span className="flex items-center gap-2">
                              <EnvironmentMachineIcon
                                aria-hidden
                                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                                className="size-4"
                              />
                              {environment.label}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {environments.map((environment) => (
                      <SelectGroup key={environment.environmentId}>
                        <SelectGroupLabel>Cloud via {environment.label}</SelectGroupLabel>
                        {CloudSpeechSynthesisProvider.literals.map((provider) => (
                          <SelectItem
                            key={provider}
                            value={`${provider}:${environment.environmentId}`}
                            aria-label={`${READ_ALOUD_LABELS[provider]} via ${environment.label}`}
                          >
                            <span className="flex items-center gap-2">
                              <SpeechProviderIcon provider={provider} />
                              {READ_ALOUD_LABELS[provider]}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                    {remote && !selectedEnvironment && (
                      <SelectItem value={source}>Chosen environment (unavailable)</SelectItem>
                    )}
                  </SelectPopup>
                </Select>
              </DeviceSelectionLock>
              {cloudProvider && selectedEnvironment && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                        aria-label="Manage read-aloud key"
                        onClick={() =>
                          setPendingCloud({
                            provider: cloudProvider,
                            environmentId: selectedEnvironment.environmentId,
                          })
                        }
                      >
                        <KeyRoundIcon aria-hidden className="size-4" />
                      </Button>
                    }
                  />
                  <TooltipPopup>Manage key</TooltipPopup>
                </Tooltip>
              )}
            </div>
          }
        />
      </SettingsSearchTarget>
      {pendingCloud && pendingEnvironment && (
        <ReadAloudKeyDialog
          key={`${pendingCloud.environmentId}:${pendingCloud.provider}`}
          environment={pendingEnvironment}
          provider={pendingCloud.provider}
          active={
            settings.provider === pendingCloud.provider &&
            settings.environmentId === pendingCloud.environmentId
          }
          onEnable={() =>
            change({
              provider: pendingCloud.provider,
              environmentId: pendingCloud.environmentId,
              model: "",
              voice: "",
            })
          }
          close={() => {
            setPendingCloud(null);
            refreshCatalog();
            refreshKeys();
          }}
        />
      )}
      {settings.provider === "off" ? null : (
        <>
          {prepared && localModels.length > 0 && (
            <LocalSpeechModelBrowser
              prepared={prepared}
              models={localModels}
              selectedModel={model}
              refreshing={catalogState.version !== catalogVersion}
              onSelect={(id) => change({ model: id, voice: "" })}
              onChanged={refreshCatalog}
            />
          )}
          {cloudProvider && catalog.supportsModelSelection && catalog.models.length > 0 && (
            <SettingsRow
              title="Model"
              devicePreference
              description={`The ${CLOUD_SPEECH_PROVIDER_NAMES[cloudProvider]} model that reads replies aloud.`}
              control={
                <div className="w-64 max-w-full">
                  <CatalogCombobox
                    items={catalog.models}
                    value={model}
                    onChange={(next) => {
                      if (next && next !== model) change({ model: next, voice: "" });
                    }}
                    label="Read-aloud model"
                    placeholder="Search speech models"
                    empty="No speech model matches."
                  />
                </div>
              }
            />
          )}
          {(settings.provider === "system" ||
            (catalog.supportsVoiceSelection && catalog.models.length > 0)) && (
            <SettingsRow
              title="Voice"
              devicePreference
              description="An empty value uses the provider’s default voice."
              control={
                <div className="w-64 max-w-full">
                  {voices.length ? (
                    <CatalogCombobox
                      items={[{ id: "", name: "Default" }, ...voices]}
                      value={settings.voice}
                      onChange={(voice) => {
                        if (voice !== settings.voice) change({ voice });
                      }}
                      label="Read-aloud voice"
                      placeholder="Search voices"
                      empty="No voice matches."
                      showIds={false}
                    />
                  ) : (
                    <Input
                      aria-label="Read-aloud voice"
                      placeholder="Default voice"
                      value={settings.voice}
                      onChange={(event) => change({ voice: event.target.value })}
                    />
                  )}
                </div>
              }
            />
          )}
          <SettingsRow
            title="Speed"
            devicePreference
            description="Playback speed."
            control={
              <Select
                value={String(settings.speed)}
                onValueChange={(value) => {
                  if (value) change({ speed: Number(value) });
                }}
              >
                <SelectTrigger size="sm" aria-label="Read-aloud speed">
                  <SelectValue>{speedFormat.format(settings.speed)}×</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {READ_ALOUD_SPEEDS.map((speed) => (
                    <SelectItem key={speed} value={String(speed)}>
                      {speedFormat.format(speed)}×
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          {prepared && catalog.wordTimingModel && (
            <WordTimingRow
              prepared={prepared}
              install={catalog.wordTimingModel}
              refreshing={catalogState.version !== catalogVersion}
              onChanged={refreshCatalog}
            />
          )}
          <SettingsRow
            title="Skip code blocks"
            devicePreference
            description="Read the prose and inline identifiers without narrating fenced code blocks."
            control={
              <Switch
                aria-label="Skip code blocks when reading"
                checked={settings.skipCodeBlocks}
                onCheckedChange={(skipCodeBlocks) => change({ skipCodeBlocks })}
              />
            }
          />
          <SettingsRow
            title="Preview"
            description={
              state.id === "read-aloud-preview" && state.error
                ? state.error
                : "Play a short sample using the selected speech provider."
            }
            control={
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  state.id === "read-aloud-preview" && state.status !== "error"
                    ? readAloudController.stop()
                    : void readAloudController.start(
                        "read-aloud-preview",
                        "This is maevis. Your agent’s response is ready to read aloud.",
                        settings,
                      )
                }
              >
                {state.id === "read-aloud-preview" && state.status !== "error"
                  ? "Stop preview"
                  : "Play preview"}
              </Button>
            }
          />
        </>
      )}
    </SettingsSection>
  );
}
