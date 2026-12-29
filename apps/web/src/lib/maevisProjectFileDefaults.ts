import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@maevis/contracts/project";
import {
  MAEVIS_PROJECT_FILE_NAME,
  type MaevisProjectFile,
} from "@maevis/contracts/maevisProjectFile";
import { parseMaevisProjectFile } from "@maevis/shared/maevisProjectFile";
import { executeAtomQuery } from "@maevis/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

function toMaevisProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  result: ProjectReadFileResult | null,
): MaevisProjectFile | null {
  const data = resolveProjectFileQueryData(
    environmentId,
    workspaceRoot,
    MAEVIS_PROJECT_FILE_NAME,
    result,
  );
  if (data === null || data.exists === false || data.truncated) return null;
  return parseMaevisProjectFile(data.contents);
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

export async function readMaevisProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<MaevisProjectFile | null> {
  const query = getProjectFileQueryAtom(environmentId, workspaceRoot, MAEVIS_PROJECT_FILE_NAME);
  const current = appAtomRegistry.get(query);
  // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
  const lastRead = Option.getOrNull(AsyncResult.value(current));
  const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
  const result = await executeAtomQuery(appAtomRegistry, query, {
    // This read settles on a cached failure and unmounts before revalidate-on-mount can retry it.
    refresh: AsyncResult.isFailure(current) && !current.waiting,
    reportDefect: false,
    reportFailure: false,
    signal:
      lastRead === null ? signal : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
  });
  return toMaevisProjectFile(
    environmentId,
    workspaceRoot,
    result._tag === "Success" ? result.value : lastRead,
  );
}

/** The project's settled maevis.json, or `undefined` while none has loaded or a refresh is in flight. */
export function peekMaevisProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): MaevisProjectFile | null | undefined {
  const result = appAtomRegistry.get(
    getProjectFileQueryAtom(environmentId, workspaceRoot, MAEVIS_PROJECT_FILE_NAME),
  );
  return AsyncResult.isSuccess(result) && !result.waiting
    ? toMaevisProjectFile(environmentId, workspaceRoot, result.value)
    : undefined;
}
