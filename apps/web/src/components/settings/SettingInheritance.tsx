import { idleCompactionModeLabel } from "@maevis/client-runtime/contract-labels";
import type { WorktreeSubmodules } from "@maevis/contracts/environment";
import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";
import {
  DEFAULT_SERVER_SETTINGS,
  globalIdleCompaction,
  IdleCompactionMode,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@maevis/contracts/settings";
import {
  PROJECT_FILE_BACKED_SETTINGS,
  type ProjectFileBackedSettingKey,
} from "@maevis/contracts/maevisProjectFile";
import { CheckIcon, ChevronRightIcon, LayersIcon } from "lucide-react";
import * as Equal from "effect/Equal";
import { cn } from "../../lib/utils";
import type { EnvironmentPresentation } from "../../state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { resolveEnvModeLabel, WORKTREE_SUBMODULES_LABELS } from "../BranchToolbar.logic";
import { PULL_REQUEST_MERGE_METHOD_LABELS } from "../pullRequest/pullRequestDetail.logic";
import { Button, InlineButton } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import type { ProjectOverrideEntry, ScopedSettingsTarget, SettingField } from "./scopedSettings";
import {
  isProjectScopedSettingKey,
  overrideChangesField,
  pickSettingField,
} from "./scopedSettings";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { useUpdateScopedSettings } from "./useScopedSettings";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "../../textDirection";

interface InheritanceLayer {
  readonly key: "project" | "environment" | "maevis.json" | "built-in";
  readonly label: string;
  readonly value: string;
  readonly effective: boolean;
  readonly set: boolean;
}

const WRITING_STYLE_LABELS: Record<string, string> = {
  repo_conventions: "Repository conventions",
  conventional_commits: "Conventional Commits",
  custom: "Custom instructions",
};

const AGENT_FEEDBACK_MODE_LABELS: Record<string, string> = {
  off: "Off",
  "on-request": "When I ask",
  auto: "Automatic",
};

const BACKGROUND_ACTIVITY_PROFILE_LABELS: Record<string, string> = {
  balanced: "Balanced",
  performance: "Performance",
  "battery-saver": "Battery saver",
  custom: "Advanced",
};

function formatValue(key: keyof ServerSettings, value: unknown): string {
  if (value === null || value === undefined) {
    return key === "pullRequestMergeMethod"
      ? "Last selected"
      : key === "sidebarAutoSettleAfterDays"
        ? "Never"
        : key === "defaultModelSelection"
          ? "Automatic"
          : key === "sourceControlWriterModelSelection"
            ? "Text generation model"
            : key === "reviewGuideModelSelection"
              ? "Source control writer model"
              : key === "defaultThreadEnvMode" || key === "worktreeSubmodules"
                ? "Inherit"
                : "Not set";
  }
  if (typeof value === "boolean") {
    return value ? "On" : "Off";
  }
  if (typeof value === "number") {
    return key === "sidebarAutoSettleAfterDays"
      ? `${value} ${value === 1 ? "day" : "days"}`
      : String(value);
  }
  if (typeof value === "string") {
    if (key === "defaultThreadEnvMode" && (value === "local" || value === "worktree")) {
      return resolveEnvModeLabel(value);
    }
    if (key === "worktreeSubmodules" && value in WORKTREE_SUBMODULES_LABELS) {
      return WORKTREE_SUBMODULES_LABELS[value as WorktreeSubmodules];
    }
    if (key === "pullRequestMergeMethod" && value in PULL_REQUEST_MERGE_METHOD_LABELS) {
      return PULL_REQUEST_MERGE_METHOD_LABELS[
        value as keyof typeof PULL_REQUEST_MERGE_METHOD_LABELS
      ];
    }
    if (key === "idleCompaction" || key === "compactIdleThreads") {
      const mode = IdleCompactionMode.literals.find((candidate) => candidate === value);
      if (mode) return idleCompactionModeLabel(mode);
    }
    return value === "" ? "Empty" : value;
  }
  if (Array.isArray(value)) {
    return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  }
  if (typeof value === "object") {
    if (key === "backgroundActivity" && "profile" in value && typeof value.profile === "string") {
      const label = BACKGROUND_ACTIVITY_PROFILE_LABELS[value.profile];
      return label ? label : value.profile;
    }
    if ("model" in value && typeof value.model === "string") return value.model;
    if ("mode" in value && typeof value.mode === "string") {
      if (key === "worktreeCleanup") {
        return value.mode === "off" ? "Off" : "Custom";
      }
      if (key === "agentFeedback") {
        const label = AGENT_FEEDBACK_MODE_LABELS[value.mode];
        return label ? label : value.mode;
      }
      return key === "sourceControlWritingStyle"
        ? (() => {
            const label = WRITING_STYLE_LABELS[value.mode];
            return label ? label : value.mode;
          })()
        : value.mode;
    }
  }
  return "Custom";
}

function settingValueForLayer(settings: ServerSettings, key: keyof ServerSettings): unknown {
  return key === "idleCompaction" || key === "compactIdleThreads"
    ? globalIdleCompaction(settings)
    : settings[key];
}

export function isEnvironmentSettingCustomized(
  settings: ServerSettings,
  key: keyof ServerSettings,
  field?: SettingField,
): boolean {
  return !Equal.equals(
    pickSettingField(settingValueForLayer(settings, key), field),
    pickSettingField(settingValueForLayer(DEFAULT_SERVER_SETTINGS, key), field),
  );
}

/** Matches resolveProjectSettings order. */
export function settingInheritanceLayers(
  target: ScopedSettingsTarget,
  environmentSettings: ServerSettings,
  key: keyof ServerSettings,
  field?: SettingField,
): readonly InheritanceLayer[] {
  const pick = (value: unknown): unknown => pickSettingField(value, field);
  const environmentValue = pick(settingValueForLayer(environmentSettings, key));
  const defaultValue = pick(settingValueForLayer(DEFAULT_SERVER_SETTINGS, key));
  const keySource = isProjectScopedSettingKey(key) ? target.sources[key] : "environment";
  const source =
    keySource === "project" &&
    !overrideChangesField(
      target.settings[key],
      settingValueForLayer(environmentSettings, key),
      field,
    )
      ? "environment"
      : keySource;
  const environmentSet = !Equal.equals(environmentValue, defaultValue);
  const fileBacked = isProjectFileBackedSettingKey(key);
  const layers: InheritanceLayer[] = [];
  if (target.projectId !== null && isProjectScopedSettingKey(key)) {
    layers.push({
      key: "project",
      label: "Project",
      value: source === "project" ? formatValue(key, pick(target.settings[key])) : "Inherits",
      effective: source === "project",
      set: source === "project",
    });
  }
  layers.push({
    key: "environment",
    label: target.label,
    value: environmentSet ? formatValue(key, environmentValue) : "Inherits",
    effective: source === "environment" && environmentSet,
    set: environmentSet,
  });
  if (fileBacked && target.projectId !== null) {
    layers.push({
      key: "maevis.json",
      label: "maevis.json",
      value: source === "maevis.json" ? formatValue(key, pick(target.settings[key])) : "Inherits",
      effective: source === "maevis.json",
      set: source === "maevis.json",
    });
  }
  // File-backed defaults come from the resolver, not the schema's decoded null.
  const builtIn = fileBacked ? pick(PROJECT_FILE_BACKED_SETTINGS[key].builtIn) : defaultValue;
  layers.push({
    key: "built-in",
    label: "Default",
    value: formatValue(key, builtIn),
    effective: source === "environment" && !environmentSet,
    set: true,
  });
  return layers;
}

function isProjectFileBackedSettingKey(
  key: keyof ServerSettings,
): key is ProjectFileBackedSettingKey {
  return Object.hasOwn(PROJECT_FILE_BACKED_SETTINGS, key);
}

export type SettingInheritanceState =
  | "default"
  | "environment"
  | "inherited"
  | "overridden"
  | "mixed";

export interface SettingOverridingProject extends ProjectOverrideEntry {
  readonly label: string;
  readonly open: () => void;
}

function ApplyToAll({
  settingKey,
  field,
  source,
}: {
  settingKey: keyof ServerSettings;
  field: SettingField | undefined;
  source: ScopedSettingsTarget;
}) {
  const updateSettings = useUpdateScopedSettings();
  const value = settingValueForLayer(source.settings, settingKey);
  const patch: ServerSettingsPatch = {
    [settingKey]: pickSettingField(value, typeof field === "string" ? [field] : field),
  };
  return (
    <Button size="xs" variant="outline" onClick={() => updateSettings(patch, { source })}>
      Apply to all
    </Button>
  );
}

export function SettingInheritance({
  state,
  summary,
  targets,
  environments,
  keys,
  field,
  canApplyToAll,
  overridingProjects = [],
  onClearOverrides,
}: {
  state: SettingInheritanceState;
  summary: string;
  targets: readonly ScopedSettingsTarget[];
  environments: readonly Pick<
    EnvironmentPresentation,
    "environmentId" | "label" | "displayUrl" | "serverConfig"
  >[];
  keys: readonly (keyof ServerSettings)[];
  field?: SettingField | undefined;
  canApplyToAll: boolean;
  overridingProjects?: readonly SettingOverridingProject[];
  onClearOverrides?: (entries: readonly ProjectOverrideEntry[]) => void;
}) {
  const scopeContext = useOptionalSettingsScope();
  const key = keys[0];
  if (!key || targets.length === 0) return null;
  const hasMultipleEnvironments = new Set(targets.map((target) => target.environmentId)).size > 1;
  const overrideSummary =
    overridingProjects.length > 0
      ? `${summary} · ${overridingProjects.length} project ${overridingProjects.length === 1 ? "override" : "overrides"}`
      : summary;
  const chains = targets.flatMap((target) => {
    const environment = environments.find(
      (candidate) => candidate.environmentId === target.environmentId,
    );
    if (!environment?.serverConfig) return [];
    const labels = settingsScopeEnvironmentLabels(environment, environments);
    const path = scopeContext?.scope.members.find(
      (member) => member.environmentId === target.environmentId && member.id === target.projectId,
    )?.workspaceRoot;
    const secondary = [labels.secondary, path?.split(/[\\/]/).filter(Boolean).slice(-2).join("/")]
      .filter(Boolean)
      .join(" · ");
    const layers = settingInheritanceLayers(target, environment.serverConfig.settings, key, field);
    const winningLayer = layers.find((layer) => layer.effective);
    return [
      {
        id: `${target.environmentId}:${target.projectId ?? ""}`,
        target,
        label: [labels.primary, secondary].filter(Boolean).join(" · "),
        machineLabel: [labels.primary, labels.secondary].filter(Boolean).join(" · "),
        overrides: environment.serverConfig.settings.projectSettingsOverrides,
        machine: resolveEnvironmentMachineKind(environment.serverConfig),
        layers,
        winningLayer,
        source: isProjectScopedSettingKey(key) ? target.sources[key] : "environment",
        resolution: {
          winner: winningLayer?.key,
          layers: layers.map(({ key, value }) => [key, value]),
          settings: keys.map((settingKey) =>
            pickSettingField(settingValueForLayer(target.settings, settingKey), field),
          ),
        },
      },
    ];
  });
  const primary =
    chains.find(
      ({ target }) =>
        target.environmentId === scopeContext?.target?.environmentId &&
        target.projectId === scopeContext?.target?.projectId,
    ) ?? chains[0];
  const machineLabelFor = (environmentId: string) =>
    chains.find((entry) => entry.target.environmentId === environmentId)?.machineLabel ?? "";
  const groups: (typeof chains)[] = [];
  for (const chain of hasMultipleEnvironments && primary
    ? [primary, ...chains.filter((entry) => entry !== primary)]
    : chains) {
    const group =
      hasMultipleEnvironments &&
      groups.find(([first]) => first && Equal.equals(first.resolution, chain.resolution));
    if (group) group.push(chain);
    else groups.push([chain]);
  }
  return (
    <Popover>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={`${overrideSummary}. Show where this value comes from`}
              />
            }
          />
        }
        label={overrideSummary}
      >
        <LayersIcon
          className={cn(
            "size-3",
            state === "overridden" && "text-primary",
            state === "mixed" && "text-warning",
          )}
        />
      </SharedTooltipTrigger>
      <PopoverPopup align="start" width="md" padding="none">
        <div className="divide-y divide-border/60">
          {groups.map((members) => {
            const first = members[0];
            if (!first) return null;
            const { id, target, machine, layers, winningLayer } = first;
            const chain = (
              <ol role="list" className="text-sm">
                {layers.map((layer) => (
                  <li
                    key={layer.key}
                    className={cn(
                      "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-1",
                      layer.effective && "bg-foreground/[0.06]",
                    )}
                  >
                    <span
                      className={cn(
                        "min-w-0 truncate",
                        layer.effective ? "font-medium text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {layer.key === "environment" ? "Environment" : layer.label}
                    </span>
                    <span
                      className={cn(
                        "flex items-center gap-1.5 tabular-nums",
                        layer.effective
                          ? "text-foreground"
                          : layer.set
                            ? "text-muted-foreground"
                            : "text-muted-foreground/60",
                      )}
                    >
                      <span dir="ltr" className="max-w-32 truncate">
                        {layer.value}
                      </span>
                      {layer.effective ? (
                        <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                      ) : (
                        <span aria-hidden className="size-3.5 shrink-0" />
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            );
            return (
              <section key={id} className="px-3 py-2.5">
                {!hasMultipleEnvironments ? (
                  <h4 className="flex items-center gap-1.5 pb-1.5 text-xs font-medium text-muted-foreground">
                    <EnvironmentMachineIcon
                      aria-hidden
                      kind={machine}
                      className="size-3.5 shrink-0"
                    />
                    <span dir="auto" className="min-w-0 truncate">
                      {target.label}
                    </span>
                  </h4>
                ) : null}
                {hasMultipleEnvironments && groups.length > 1 ? (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="sm-multiline"
                          className="w-full justify-start text-left"
                        />
                      }
                    >
                      <span className="flex w-full min-w-0 flex-col">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            dir="ltr"
                            className="min-w-0 flex-1 truncate text-sm text-foreground tabular-nums"
                          >
                            {winningLayer?.value}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {winningLayer?.key === "environment"
                              ? "Environment"
                              : winningLayer?.label}
                          </span>
                          <ChevronRightIcon
                            aria-hidden
                            className="size-3 shrink-0 text-muted-foreground [[data-panel-open]_&]:rotate-90"
                          />
                        </span>
                        <span className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
                          {members.map((member) => (
                            <span
                              key={member.id}
                              className="flex min-w-0 max-w-full items-center gap-1"
                            >
                              <EnvironmentMachineIcon
                                aria-hidden
                                kind={member.machine}
                                className="size-3 shrink-0"
                              />
                              <span dir="auto" className="truncate">
                                {member.label}
                              </span>
                            </span>
                          ))}
                        </span>
                      </span>
                    </CollapsibleTrigger>
                    <CollapsiblePanel>
                      <div className="pt-1.5">{chain}</div>
                    </CollapsiblePanel>
                  </Collapsible>
                ) : (
                  <>
                    {chain}
                    {hasMultipleEnvironments ? (
                      <p className="px-2 pt-1.5 text-xs text-muted-foreground">
                        Same on all machines
                      </p>
                    ) : null}
                  </>
                )}
                {canApplyToAll &&
                chains.some(
                  (other) =>
                    other.source !== first.source ||
                    !Equal.equals(other.resolution.settings, first.resolution.settings),
                ) &&
                winningLayer?.key === (target.projectId === null ? "environment" : "project") ? (
                  <div className="px-2.5 pt-1.5">
                    <ApplyToAll settingKey={key} field={field} source={target} />
                  </div>
                ) : null}
                {(() => {
                  const overriding = overridingProjects.filter((project) =>
                    members.some((member) => member.target.environmentId === project.environmentId),
                  );
                  if (overriding.length === 0) return null;
                  const foldOverrides = hasMultipleEnvironments && overriding.length > 3;
                  const header = (
                    <div className="flex items-center justify-between gap-3 px-2 text-xs text-muted-foreground">
                      {foldOverrides ? (
                        <CollapsibleTrigger render={<InlineButton tone="muted" />}>
                          <ChevronRightIcon
                            aria-hidden
                            className="size-3 [[data-panel-open]_&]:rotate-90"
                          />
                          Overridden by
                        </CollapsibleTrigger>
                      ) : (
                        <span>Overridden by</span>
                      )}
                      {onClearOverrides ? (
                        <InlineButton onClick={() => onClearOverrides(overriding)}>
                          {overriding.length === 1 ? "Reset it" : "Reset all"}
                        </InlineButton>
                      ) : null}
                    </div>
                  );
                  const projects = (
                    <ul
                      role="list"
                      className={cn("mt-0.5 text-sm", foldOverrides && "max-h-48 overflow-y-auto")}
                    >
                      {overriding.map((project) => (
                        <li
                          key={`${project.environmentId}:${project.projectId}`}
                          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-2 py-1"
                        >
                          <span className="flex min-w-0 flex-col items-start">
                            <InlineButton
                              className="min-w-0 max-w-full justify-start"
                              onClick={project.open}
                            >
                              <span className="truncate" dir={textDirection(project.label)}>
                                {project.label}
                              </span>
                            </InlineButton>
                            {hasMultipleEnvironments ? (
                              <span
                                dir="auto"
                                className="max-w-full truncate text-xs text-muted-foreground"
                              >
                                {machineLabelFor(project.environmentId)}
                              </span>
                            ) : null}
                          </span>
                          <span
                            dir="ltr"
                            className="max-w-32 truncate text-muted-foreground tabular-nums"
                          >
                            {isProjectScopedSettingKey(key)
                              ? formatValue(
                                  key,
                                  pickSettingField(
                                    members.find(
                                      (member) =>
                                        member.target.environmentId === project.environmentId,
                                    )?.overrides[project.projectId]?.[key],
                                    field,
                                  ),
                                )
                              : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  );
                  return (
                    <div className="mt-2 border-t border-border/60 pt-2">
                      {foldOverrides ? (
                        <Collapsible>
                          {header}
                          <CollapsiblePanel>{projects}</CollapsiblePanel>
                        </Collapsible>
                      ) : (
                        <>
                          {header}
                          {projects}
                        </>
                      )}
                    </div>
                  );
                })()}
              </section>
            );
          })}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
