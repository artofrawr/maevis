import { thrownErrorMessage } from "@maevis/client-runtime/errors";

import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import { promptLinkAppPath } from "@maevis/shared/promptLinks";
import { readPairingLink } from "@maevis/relay-link";
import { readPairingAppLink, resolveRemotePairingTarget } from "@maevis/shared/remote";
import { useRouter } from "@tanstack/react-router";
import { useMessages, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { connectPairing } from "../../connection/onboarding";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironment } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function DesktopWebLinkCoordinator() {
  const m = useMessages();
  const router = useRouter();
  const gt = useGT();
  const primaryEnvironment = usePrimaryEnvironment();
  const connectPairingEnvironment = useAtomCommand(connectPairing, { reportFailure: false });
  const queueRef = useRef(Promise.resolve());
  const pairedUrlsRef = useRef(new Set<string>());
  const webLinks = window.desktopBridge?.webLinks;
  // A sync IPC read; the setting only changes across a relaunch.
  const [localEnvironmentDisabled] = useState(isLocalEnvironmentDisabled);
  // With Local environment disabled there is no primary to wait for, so links run against the
  // saved computers instead of waiting forever.
  const ready =
    webLinks !== undefined &&
    (localEnvironmentDisabled ||
      (primaryEnvironment?.connection.phase === "connected" &&
        primaryEnvironment.serverConfig !== null));

  const reportPairingFailure = (error: unknown) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not connect`,
        description: thrownErrorMessage(error, m) ?? gt`Make a new link and try again.`,
      }),
    );

  // Any page can open a pairing link, so the user confirms the computer before its one-time token is spent.
  const pairFromLink = async (pairingUrl: string) => {
    // A repeated click would only ask again and then fail on the spent one-time token.
    if (pairedUrlsRef.current.has(pairingUrl)) return;
    const relayLink = readPairingLink(pairingUrl);
    let computer: string;
    if (relayLink !== null) {
      computer = relayLink.machineName;
    } else {
      try {
        computer = new URL(resolveRemotePairingTarget({ pairingUrl }).httpBaseUrl).origin;
      } catch (error) {
        reportPairingFailure(error);
        return;
      }
    }
    const confirmed =
      (await requestConfirmDialog(
        relayLink === null
          ? gt`Connect to ${{ computer }}?`
          : gt`Connect to ${{ computer }} through ${{ relay: new URL(relayLink.relayUrl).host }}?`,
      )) ?? false;
    if (!confirmed) return;
    const result = await connectPairingEnvironment({ pairingUrl });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) reportPairingFailure(squashAtomCommandFailure(result));
      return;
    }
    pairedUrlsRef.current.add(pairingUrl);
    toastManager.add({
      type: "success",
      title: gt`Connected`,
      description: gt`Maevis will reconnect on its own from now on.`,
    });
  };

  const openLink = useEffectEvent(async (url: string) => {
    const pairingUrl = readPairingAppLink(url);
    if (pairingUrl !== null) {
      await pairFromLink(pairingUrl);
      return;
    }
    const appPath = promptLinkAppPath(url);
    // router.navigate would reserialize the prompt query before history keeps it.
    if (appPath !== null) router.history.push(appPath);
  });

  const receiveLink = useEffectEvent((url: string) => {
    queueRef.current = queueRef.current.then(() => openLink(url)).catch(() => undefined);
  });

  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- subscribes to desktop link opens over the bridge and marks the renderer ready
  useEffect(() => {
    if (!ready || webLinks === undefined) return;
    let subscribed = true;
    const unsubscribe = webLinks.onOpen(receiveLink);
    queueMicrotask(() => {
      if (subscribed) void webLinks.setReady(true).catch(() => undefined);
    });
    return () => {
      subscribed = false;
      void webLinks.setReady(false).catch(() => undefined);
      unsubscribe();
    };
  }, [ready, webLinks]);

  return null;
}
