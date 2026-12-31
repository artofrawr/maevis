import { resolveEnvironmentMachineKind } from "@maevis/contracts/server";

import type { AppBarMenu } from "../../../components/ui/AppBar.types";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../components/EnvironmentMachineSymbol";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";

/**
 * The settings scope filter, as an `AppBar` menu. A page without project settings passes
 * `projects: false`, which leaves a picked project alone and doesn't show it.
 */
export function useSettingsEnvironmentMenu({
  projects = true,
}: { readonly projects?: boolean } = {}): AppBarMenu {
  const {
    availableTargets,
    selectedTargets,
    selectedIds,
    selectAll,
    toggleEnvironment,
    selectableProjectGroups,
    selectedProjectKey,
    selectProject,
  } = useSettingsEnvironmentFilter();
  const environments = [
    {
      id: "all",
      title: "All connected environments",
      selected: selectedIds === null,
      onPress: selectAll,
    },
    ...availableTargets.map((entry) => ({
      id: `environment:${entry.environmentId}`,
      title: entry.label,
      icon: ENVIRONMENT_MACHINE_SYMBOLS[resolveEnvironmentMachineKind(entry.serverConfig)],
      selected: selectedIds === null || selectedIds.has(entry.environmentId),
      onPress: () => toggleEnvironment(entry.environmentId),
    })),
  ];
  return {
    title: projects ? "Filter settings environments and projects" : "Filter settings environments",
    icon:
      selectedIds === null && (!projects || selectedProjectKey === null)
        ? "line.3.horizontal.decrease"
        : "line.3.horizontal.decrease.circle.fill",
    items: !projects
      ? environments
      : [
          {
            id: "environments",
            title:
              selectedIds === null
                ? "All environments"
                : `${selectedTargets.length} ${selectedTargets.length === 1 ? "environment" : "environments"}`,
            items: environments,
          },
          {
            id: "projects",
            title:
              selectableProjectGroups.find((group) => group.key === selectedProjectKey)?.label ??
              (selectedProjectKey === null ? "All projects" : "Unavailable project"),
            items: [
              {
                id: "project:all",
                title: "All projects",
                selected: selectedProjectKey === null,
                onPress: () => selectProject(null),
              },
              ...selectableProjectGroups.map((group) => ({
                id: `project:${group.key}`,
                title: group.archived ? `${group.label} · Archived` : group.label,
                selected: selectedProjectKey === group.key,
                onPress: () => selectProject(group.key),
              })),
            ],
          },
        ],
  };
}
