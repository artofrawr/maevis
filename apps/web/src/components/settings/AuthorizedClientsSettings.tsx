import {
  type AccessPairingLink,
  accessScopeCountLabel,
  pairingScopePreset,
  pairingScopeWarning,
  resolveDirectPairingUrl,
  selectedPairingScopes,
  togglePairingScopeSelection,
} from "@maevis/client-runtime/environment-access";
import { toServerClock } from "@maevis/client-runtime/clock";
import { thrownErrorMessage } from "@maevis/client-runtime/errors";
import { formatExpiresInLabel } from "@maevis/client-runtime/relative-time";

import { managedCapabilityDenial } from "@maevis/client-runtime/contract-labels";
import { AUTH_SCOPE_OPTIONS as PAIRING_SCOPE_OPTIONS } from "@maevis/shared/authScopeOptions";
import { CheckIcon, PlusIcon } from "lucide-react";
import { memo, useRef, useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  type AuthGrantScope,
  type AuthPairingCredentialResult,
} from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { useNowSecond } from "../../hooks/useNowSecond";
import { Input } from "../ui/input";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { authEnvironment } from "~/state/auth";
import { readEnvironmentScope } from "~/state/session";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useAtomCommand } from "~/state/use-atom-command";
import { ManagedControl } from "../ManagedPolicy";
import { ConnectionStatusDot } from "../ConnectionStatusDot";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { formatAccessTimestamp } from "./ConnectionsSettings.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The server stamps expiry and connection times, so they are read against its clock. */
function useServerNowSecond(environmentId: EnvironmentId | null): number {
  const nowMs = useNowSecond();
  return environmentId === null ? nowMs : toServerClock(environmentId, nowMs);
}

export function AccessScopeSummary({
  scopes,
  label,
}: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const scopeCountLabel = accessScopeCountLabel(scopes, m);

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={250}
        closeDelay={100}
        render={
          <button
            type="button"
            aria-label={gt`${{ label }}: show ${{ scopes: scopeCountLabel }}`}
            className="cursor-help underline decoration-border underline-offset-2 focus-visible:outline-hidden hover:text-foreground focus-visible:text-foreground"
          />
        }
      >
        {scopeCountLabel}
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        tooltipStyle
        className="w-max max-w-80 whitespace-normal"
      >
        <p className="mb-1 font-medium">
          <T>Granted scopes</T>
        </p>
        <div className="flex flex-col gap-0.5">
          {scopes.map((scope) => (
            <code key={scope} className="font-mono text-foreground/85">
              {scope}
            </code>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

type PairingLinkListRowProps = {
  environmentId: EnvironmentId | null;
  pairingLink: AccessPairingLink;
  /** The environment isn't answering, so the code may have ended since it was listed. */
  mayBeUsed?: boolean;
  credential: string | undefined;
  /** Where a browser on this computer can open the code. Null for every other computer. */
  localUrl: string | null;
  revokingPairingLinkId: string | null;
  onRevoke: (id: string) => void;
  canRevoke: boolean;
};

export const PairingLinkListRow = memo(function PairingLinkListRow({
  environmentId,
  pairingLink,
  mayBeUsed = false,
  credential,
  localUrl,
  revokingPairingLinkId,
  onRevoke,
  canRevoke,
}: PairingLinkListRowProps) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useServerNowSecond(environmentId);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const expiresAtMs = new Date(pairingLink.expiresAt).getTime();
  // The value a copy failed on, shown in full to copy by hand.
  const [revealed, setRevealed] = useState<string | null>(null);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<{ value: string }>({
    onCopy: ({ value }) => setCopiedValue(value),
    onError: (_error, { value }) => setRevealed(value),
  });
  const pairingUrl =
    credential === undefined || localUrl === null
      ? null
      : resolveDirectPairingUrl(localUrl, credential);
  const copyButton = (value: string, label: string) => (
    <Button size="xs" variant="outline" onClick={() => copyToClipboard(value, { value })}>
      {isCopied && copiedValue === value ? (
        <>
          <CheckIcon aria-hidden />
          {gt`Copied`}
        </>
      ) : (
        label
      )}
    </Button>
  );
  if (expiresAtMs <= nowMs) {
    return null;
  }

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <ConnectionStatusDot
              tooltipText={gt`Created at ${{ time: formatAccessTimestamp(pairingLink.createdAt, timestampFormat) }}`}
              dotClassName="bg-warning"
            />
            <h3 data-broadcast-private className="text-sm font-medium text-foreground">
              {pairingLink.label ?? gt`Pairing code`}
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">
            <SharedTooltipTrigger
              render={<span />}
              label={formatAccessTimestamp(pairingLink.expiresAt, timestampFormat)}
            >
              {formatExpiresInLabel(pairingLink.expiresAt, nowMs, m)}
            </SharedTooltipTrigger>
            <span aria-hidden> · </span>
            <AccessScopeSummary scopes={pairingLink.scopes} label={gt`Pairing code scopes`} />
          </p>
          {mayBeUsed ? (
            <p className="text-xs text-muted-foreground">
              {gt`It may have been used already. This connection can't tell.`}
            </p>
          ) : null}
          {credential === undefined ? (
            <p className="text-2xs text-muted-foreground">
              <T>A code is shown only where it was created. Create a new one to use it here.</T>
            </p>
          ) : null}
        </div>
        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          {credential === undefined ? null : copyButton(credential, gt`Copy code`)}
          {pairingUrl === null ? null : copyButton(pairingUrl, gt`Copy link`)}
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={!canRevoke || revokingPairingLinkId === pairingLink.id}
            onClick={() => void onRevoke(pairingLink.id)}
          >
            {revokingPairingLinkId === pairingLink.id ? gt`Revoking…` : gt`Revoke`}
          </Button>
        </div>
      </div>
      <Dialog open={revealed !== null} onOpenChange={(open) => open || setRevealed(null)}>
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Copy it by hand</T>
            </DialogTitle>
            <DialogDescription>
              <T>This browser didn’t allow copying to the clipboard.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Textarea
              data-broadcast-field
              readOnly
              aria-label={gt`Pairing code`}
              value={revealed ?? ""}
              rows={3}
              onFocus={(event) => event.currentTarget.select()}
            />
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button variant="outline" onClick={() => setRevealed(null)}>
              <T>Done</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
});

type CreatePairingLinkProps = {
  /** Opens the dialog for a new pairing link right away. */
  readonly initiallyOpen?: boolean;
  environmentId: EnvironmentId;
  /** `watched`: the dialog that made it stayed open, so nothing else is on screen by now. */
  onPairingLinkCreated: (result: AuthPairingCredentialResult, watched: boolean) => void;
  delegatableScopes: ReadonlyArray<AuthEnvironmentScope>;
};

export const CreatePairingLink = memo(function CreatePairingLink({
  environmentId,
  onPairingLinkCreated,
  delegatableScopes,
  initiallyOpen = false,
}: CreatePairingLinkProps) {
  const gt = useGT();
  const m = useMessages();
  const pairingDenial = managedCapabilityDenial(
    useManagedPolicy(environmentId),
    "remoteClients",
    m,
  );
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const [dialogOpen, setDialogOpen] = useState(initiallyOpen);
  const pairingDialogSessionRef = useRef(0);
  const [pairingLabel, setPairingLabel] = useState("");
  const [pairingScopes, setPairingScopes] = useState<ReadonlyArray<AuthGrantScope>>([
    ...AuthStandardClientScopes,
  ]);
  const selectedScopes = selectedPairingScopes(pairingScopes, delegatableScopes);
  const [isCreatingPairingLink, setIsCreatingPairingLink] = useState(false);

  const handlePairingDialogOpenChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      pairingDialogSessionRef.current += 1;
      setPairingLabel("");
      setPairingScopes(pairingScopePreset("standard", delegatableScopes));
    }
  };

  const handleCreatePairingLink = async () => {
    if (
      selectedScopes.length === 0 ||
      !readEnvironmentScope(environmentId, AuthAccessWriteScope) ||
      !selectedScopes.every((scope) => readEnvironmentScope(environmentId, scope))
    )
      return;
    const dialogSession = pairingDialogSessionRef.current;
    setIsCreatingPairingLink(true);
    const trimmedLabel = pairingLabel.trim();
    const result = await createPairingCredential({
      environmentId,
      input: { ...(trimmedLabel ? { label: trimmedLabel } : {}), scopes: selectedScopes },
    });
    if (result._tag === "Success") {
      const watched = dialogSession === pairingDialogSessionRef.current;
      onPairingLinkCreated(result.value, watched);
      if (watched) handlePairingDialogOpenChange(false);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to create pairing code.`;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not create pairing code`,
          description: message,
        }),
      );
    }
    setIsCreatingPairingLink(false);
  };

  const togglePairingScope = (scope: AuthGrantScope, checked: boolean) => {
    setPairingScopes((current) => togglePairingScopeSelection(current, scope, checked));
  };

  return (
    <>
      {pairingDenial !== undefined ? (
        <ManagedControl reason={pairingDenial}>
          <Button size="xs-multiline" className="max-w-full" variant="default" disabled>
            <PlusIcon className="size-3" />
            <T>Create code</T>
          </Button>
        </ManagedControl>
      ) : null}
      <Dialog
        open={dialogOpen && pairingDenial === undefined}
        onOpenChange={handlePairingDialogOpenChange}
      >
        {pairingDenial === undefined ? (
          <DialogTrigger
            render={
              <Button size="xs-multiline" className="max-w-full" variant="default">
                <PlusIcon className="size-3" />
                <T>Create code</T>
              </Button>
            }
          />
        ) : null}
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Create a pairing code</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                A one-time code that lets an agent on this computer in, or lets another of your
                computers link to it.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-foreground">
                <T>Name (optional)</T>
              </span>
              <Input
                data-broadcast-field
                value={pairingLabel}
                onChange={(event) => setPairingLabel(event.target.value)}
                placeholder={gt`e.g. Release agent`}
                disabled={isCreatingPairingLink}
                autoFocus
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  if (event.keyCode === 229) return;
                  event.preventDefault();
                  if (selectedScopes.length > 0) void handleCreatePairingLink();
                }}
              />
            </label>
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-medium text-foreground">
                    <T>Permissions</T>
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    <T>Limit what the code allows.</T>
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={isCreatingPairingLink}
                    onClick={() =>
                      setPairingScopes(pairingScopePreset("read-only", delegatableScopes))
                    }
                  >
                    <T>Read only</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={isCreatingPairingLink}
                    onClick={() =>
                      setPairingScopes(pairingScopePreset("standard", delegatableScopes))
                    }
                  >
                    {gt({ context: "standard permission preset" })`Standard`}
                  </Button>
                </div>
              </div>
              <div className="divide-y divide-border/60 rounded-lg border border-input bg-muted/25">
                {PAIRING_SCOPE_OPTIONS.filter(({ scope }) => delegatableScopes.includes(scope)).map(
                  ({ scope, title, description }) => (
                    <label
                      key={scope}
                      className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40"
                    >
                      <Checkbox
                        className="mt-0.5"
                        checked={pairingScopes.includes(scope)}
                        disabled={isCreatingPairingLink}
                        onCheckedChange={(checked) => togglePairingScope(scope, checked === true)}
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-foreground">
                          {m(title)}
                        </span>
                        <span className="block text-xs leading-snug text-muted-foreground">
                          {m(description)}
                        </span>
                        {/* Access management is warned about once, under the list. */}
                        {scope !== AuthAccessWriteScope && selectedScopes.includes(scope) ? (
                          <span className="block text-xs text-warning">
                            {pairingScopeWarning(scope, m)}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ),
                )}
              </div>
              {selectedScopes.length === 0 ? (
                <p className="text-xs text-destructive">
                  <T>Select at least one permission.</T>
                </p>
              ) : selectedScopes.includes(AuthAccessWriteScope) ? (
                <p className="text-xs text-warning">
                  {pairingScopeWarning(AuthAccessWriteScope, m)}
                </p>
              ) : null}
            </section>
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button
              variant="outline"
              disabled={isCreatingPairingLink}
              onClick={() => setDialogOpen(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              disabled={isCreatingPairingLink || selectedScopes.length === 0}
              onClick={() => void handleCreatePairingLink()}
            >
              {isCreatingPairingLink ? gt`Creating…` : gt`Create code`}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
});
