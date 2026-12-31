import type { EnvironmentProject } from "./models.ts";

/** The English title the server gives a new scratch project. */
export const SCRATCH_PROJECT_TITLE = "No project";

/**
 * A scratch project still named by the server shows "No project".
 * Null for other projects and for a scratch project the user renamed, which keeps its name.
 */
export function scratchProjectDefaultLabel(
  project: Pick<EnvironmentProject, "isScratch" | "hasCustomTitle" | "title">,
): string | null {
  if (project.isScratch !== true) return null;
  return project.hasCustomTitle !== true || project.title === SCRATCH_PROJECT_TITLE
    ? "No project"
    : null;
}
