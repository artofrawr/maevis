import { useAtomValue } from "@effect/atom-react";
import type { ConnectionTarget } from "@maevis/client-runtime/connection";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { isLoopbackHostname } from "~/environments/primary/target";
import { environmentPresentations } from "~/state/presentation";
import { hostEnvironmentIdAtom } from "~/state/primaryEnvironment";

function parseHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** Whether `target` runs on the computer in front of the user, where its editors and folders open. */
export function runsOnThisComputer(input: {
  readonly target: ConnectionTarget;
  readonly isDesktopRenderer: boolean;
  readonly hostEnvironmentId: string | null;
}): boolean {
  const { target } = input;
  if (target.environmentId === input.hostEnvironmentId) return true;
  if (target._tag !== "PrimaryConnectionTarget") return isDesktopLocalConnectionTarget(target);
  // Desktop owns its primary even at a non-loopback WSL2 NAT address.
  if (input.isDesktopRenderer) return true;
  const hostname = parseHostname(target.httpBaseUrl);
  return hostname !== null && isLoopbackHostname(hostname);
}

const runsOnThisComputerAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get): boolean => {
    if (environmentId === null) return false;
    const target = get(environmentPresentations.presentationAtom(environmentId))?.entry.target;
    return (
      target !== undefined &&
      runsOnThisComputer({
        target,
        isDesktopRenderer: window.desktopBridge !== undefined,
        hostEnvironmentId: get(hostEnvironmentIdAtom),
      })
    );
  }).pipe(Atom.withLabel(`runs-on-this-computer:${environmentId}`)),
);

/** False until the environment is known. */
export function useRunsOnThisComputer(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(runsOnThisComputerAtom(environmentId));
}
