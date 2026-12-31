import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@maevis/client-runtime/errors";
import { squashAtomCommandFailure } from "@maevis/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@maevis/contracts/environment";
import { FolderXIcon } from "lucide-react";
import { useState } from "react";

import { projectEnvironment } from "../../state/projects";
import {
  closeThreadWorkspaceDialog,
  openThreadWorkspaceDialog,
  threadWorkspaceDialogAtom,
} from "../../state/threadWorkspace";
import { useAtomCommand } from "../../state/use-atom-command";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { ThreadProjectPicker } from "./ThreadProjectPicker";

export function MissingWorkspaceWarning({
  thread,
  path,
  changeProject,
  canMove,
  canLeaveProject,
  checking,
  onCheck,
}: {
  readonly thread: ScopedThreadRef;
  readonly path: string;
  readonly changeProject: boolean;
  readonly canMove: boolean;
  readonly canLeaveProject: boolean;
  readonly checking: boolean;
  readonly onCheck: () => void;
}) {
  return (
    <div className="chat-content-lane py-3">
      <Alert variant="warning" size="compact" controlAlignment="first-line">
        <FolderXIcon />
        <AlertTitle>Workspace folder missing</AlertTitle>
        <AlertDescription>
          <code className="break-all">{path}</code>
          <div className="flex flex-wrap gap-1.5">
            {canMove ? (
              <>
                <Button
                  size="xs"
                  onClick={() =>
                    openThreadWorkspaceDialog(
                      thread,
                      changeProject ? "project-directory" : "directory",
                    )
                  }
                >
                  {changeProject ? "Change project folder" : "Choose folder"}
                </Button>
                {canLeaveProject ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => openThreadWorkspaceDialog(thread, "scratch")}
                  >
                    Continue without project
                  </Button>
                ) : null}
              </>
            ) : null}
            <Button size="xs" variant="ghost" disabled={checking} onClick={onCheck}>
              {checking ? "Checking…" : "Check again"}
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

export function ThreadWorkspaceDialogHost() {
  const request = useAtomValue(threadWorkspaceDialogAtom);
  if (request === null) return null;
  const close = () => closeThreadWorkspaceDialog(request);
  return (
    // The key is on the window wrapper: a request that replaces another opens in its own window.
    <DialogWindow key={request.id} onWindowClosed={close}>
      {request.mode === "project" ? (
        <ThreadProjectPicker request={request} onClose={close} />
      ) : (
        <ContinueWithoutProjectDialog thread={request.thread} onClose={close} />
      )}
    </DialogWindow>
  );
}

function ContinueWithoutProjectDialog(props: {
  readonly thread: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const { thread, onClose } = props;
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await move({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, target: { type: "scratch" } },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result)) ?? "Could not change the workspace.",
      );
      return;
    }
    toastManager.add({
      type: "success",
      title: "Thread workspace updated",
    });
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogPopup showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>Continue without project</DialogTitle>
          <DialogDescription>
            This thread will continue in an empty folder. Its conversation stays here.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <DialogPanel>
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          </DialogPanel>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? "Saving…" : "Continue"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
