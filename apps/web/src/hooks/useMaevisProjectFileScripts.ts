import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import {
  MAEVIS_PROJECT_FILE_NAME,
  type MaevisProjectFile,
  type MaevisProjectFileScript,
} from "@maevis/contracts/maevisProjectFile";
import { parseMaevisProjectFile } from "@maevis/shared/maevisProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<MaevisProjectFileScript> = [];

export interface MaevisProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: MaevisProjectFile | null;
  scripts: ReadonlyArray<MaevisProjectFileScript>;
  refresh: () => void;
}

export function useMaevisProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): MaevisProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    MAEVIS_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseMaevisProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
