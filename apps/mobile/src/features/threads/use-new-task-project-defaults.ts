import { resolveFilesystemReadAccess } from "@maevis/client-runtime/state/filesystem";
import { isScratchProject } from "@maevis/client-runtime/state/projects";
import type { EnvironmentProject } from "@maevis/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@maevis/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@maevis/contracts/settings";
import { MAEVIS_PROJECT_FILE_NAME } from "@maevis/contracts/maevisProjectFile";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@maevis/shared/projectSettings";
import { parseMaevisProjectFile } from "@maevis/shared/maevisProjectFile";

import { useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";

/**
 * A project's new-task defaults: server settings merged with its maevis.json. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const fileAccessSession = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const fileEnvironment = useEnvironmentConnection(project?.environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    m,
  );
  const fileAccessPending = hasWorkspace && fileAccess.isPending;
  const maevisProjectFileQuery = useEnvironmentQuery(
    fileAccess.canReadFiles && hasWorkspace
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: MAEVIS_PROJECT_FILE_NAME,
            allowMissing: true,
          },
        })
      : null,
  );
  const maevisProjectFileData = maevisProjectFileQuery.data as ProjectReadFileResult | null;
  const maevisProjectFile =
    maevisProjectFileData === null ||
    maevisProjectFileData.exists === false ||
    maevisProjectFileData.truncated
      ? null
      : parseMaevisProjectFile(maevisProjectFileData.contents);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    maevisProjectFile,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While maevis.json loads, the environment default is provisional; maevis.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (!maevisProjectFileQuery.isPending && !fileAccessPending);
  const retryFailedProjectFile = () => {
    if (maevisProjectFileQuery.error !== null && !maevisProjectFileQuery.isPending) {
      maevisProjectFileQuery.refresh();
    }
  };
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
    retryFailedProjectFile,
  };
}
