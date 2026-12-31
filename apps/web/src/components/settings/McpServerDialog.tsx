import {
  environmentFormChoice,
  environmentFormFixedNote,
  environmentFormProblem,
  settleFormSave,
  startFormSave,
  toggleFormEnvironment,
} from "@maevis/client-runtime/environment-form";
import {
  draftConfig,
  draftProblem,
  draftProblemCopy,
  EVERY_AGENT_NOTE,
  keepsSavedValue,
  newVariableDraft,
  PROJECT_AGENTS_NOTE,
  STARTUP_HINT,
  STARTUP_LABEL,
  takenServerNames,
  transportHasStoredSecrets,
  type McpServerDraft,
  type McpServerDraftProblem,
  type McpServerFormMode,
  type McpVariableDraft,
} from "@maevis/client-runtime/mcp-server-form";
import {
  sameServerDraft,
  saveServerDraftTo,
  toolFormDraft,
  toolFormTargets,
  toolNames,
  type ToolFormChoice,
} from "@maevis/client-runtime/tools-matrix";
import type { AgentMcpServer, McpServerConfig } from "@maevis/contracts/agentTools";
import type { EnvironmentId, ProjectId } from "@maevis/contracts/baseSchemas";
import { PlusIcon, XIcon } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { toolCommands, useToolsEnvironments } from "../../state/toolsEnvironments";
import { cn } from "~/lib/utils";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import { ArgumentRows } from "./ArgumentRows";

interface McpServerSession {
  readonly mode: McpServerFormMode;
  /** The environments it saves to until the user picks others. An edit stays within them. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}

/** Adding, editing, importing and copying MCP servers, which every agent on an environment gets. */
export function useMcpServerDialog(options: {
  readonly environmentId: EnvironmentId;
  /** After a server is added, by hand, from an agent's config or from another environment. */
  readonly onAdded?: (
    name: string,
    config: McpServerConfig,
    environmentIds: ReadonlySet<EnvironmentId>,
  ) => void;
}) {
  const [session, setSession] = useState<(McpServerSession & { readonly id: number }) | null>(null);
  const [saving, setSaving] = useState(false);
  const sessions = useRef(0);
  const nameInput = useRef<HTMLInputElement>(null);
  const open = (mode: McpServerFormMode, environmentIds?: ReadonlyArray<EnvironmentId>) =>
    setSession({
      mode,
      environmentIds: environmentIds ?? [options.environmentId],
      id: ++sessions.current,
    });
  const dialog = (
    <Dialog
      open={session !== null}
      onOpenChange={(next) => {
        // Closing now would hide which environments the save missed.
        if (!next && !saving) setSession(null);
      }}
    >
      <DialogPopup
        className="max-w-xl"
        // Typing starts with the name, not with the environments above it.
        {...(session?.mode.kind === "add" ? { initialFocus: nameInput } : {})}
      >
        {session === null ? null : (
          <McpServerForm
            key={session.id}
            mode={session.mode}
            environmentIds={session.environmentIds}
            nameInput={nameInput}
            {...(options.onAdded === undefined ? {} : { onAdded: options.onAdded })}
            onSavingChange={setSaving}
            onClose={() => setSession(null)}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
  return {
    add: () => open({ kind: "add" }),
    edit: (
      name: string,
      config: McpServerConfig,
      target: { projectId: ProjectId } | { environmentIds: ReadonlyArray<EnvironmentId> },
    ) =>
      "projectId" in target
        ? open({ kind: "edit", name, config, projectId: target.projectId })
        : open({ kind: "edit", name, config }, target.environmentIds),
    copy: (name: string, config: McpServerConfig, environmentIds: ReadonlyArray<EnvironmentId>) =>
      open({ kind: "copy", name, transport: config.transport }, environmentIds),
    importServer: (server: AgentMcpServer, name: string) => open({ kind: "import", name, server }),
    dialog,
  };
}

function McpServerForm({
  mode,
  environmentIds,
  nameInput,
  onAdded,
  onSavingChange,
  onClose,
}: McpServerSession & {
  readonly nameInput: RefObject<HTMLInputElement | null>;
  readonly onAdded?: NonNullable<Parameters<typeof useMcpServerDialog>[0]["onAdded"]>;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const environments = useToolsEnvironments();
  const [choice, setChoice] = useState<ToolFormChoice>(() => environmentFormChoice(environmentIds));
  const [draft, setDraft] = useState(() => toolFormDraft(mode, environments, environmentIds));
  const targets = toolFormTargets(mode, environments, environmentIds, draft, choice);
  const { listed, chosen, waiting, canSetStartup, fixed } = targets;
  const saving = choice.saving.size > 0;
  // Enter then a click can both run before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const several = listed.length > 1;
  // A copy goes somewhere other than the page's environment, so it always says where.
  const showsEnvironments = several || mode.kind === "copy";
  const fixedNote = environmentFormFixedNote(targets);
  const [attempted, setAttempted] = useState(false);
  const failure = environmentFormProblem(targets, attempted && !saving);
  const taken = takenServerNames(mode, toolNames(chosen));
  // Another client or an agent can remove the server while this is open, and saving would add it
  // back. Once gone it stays gone, so a replacement with the same name is never overwritten.
  const [removed, setRemoved] = useState(false);
  if (!removed && targets.removed) setRemoved(true);
  const problem = attempted ? draftProblem(draft, taken) : undefined;

  const update = (patch: Partial<McpServerDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const updateVariable = (id: number, patch: Partial<McpVariableDraft>) =>
    update({
      variables: draft.variables.map((variable) =>
        variable.id === id ? { ...variable, ...patch } : variable,
      ),
    });

  const finish = (saved: ReadonlySet<EnvironmentId>) => {
    const name = draft.name.trim();
    onClose();
    if (mode.kind !== "edit") onAdded?.(name, draftConfig(draft), saved);
    const labels = environments.flatMap(({ environmentId, label }) =>
      saved.has(environmentId) ? [label] : [],
    );
    toastManager.add({
      type: "success",
      title: mode.kind === "edit" ? `Saved ${name}` : `Added ${name}`,
      ...(showsEnvironments ? { description: `Saved on: ${labels.join(", ")}` } : {}),
    });
  };
  const submit = async () => {
    setAttempted(true);
    if (inFlight.current || removed) return;
    if (targets.complete) {
      finish(targets.reached);
      return;
    }
    if (chosen.length === 0 || draftProblem(draft, taken) !== undefined) return;
    inFlight.current = true;
    onSavingChange(true);
    setChoice(startFormSave(choice, chosen));
    const outcome = await saveServerDraftTo(chosen, mode, draft, toolCommands, (id) =>
      appAtomRegistry.get(serverEnvironment.settingsValueAtom(id)),
    );
    inFlight.current = false;
    onSavingChange(false);
    const next = settleFormSave(choice, draft, targets.reached, outcome, sameServerDraft);
    if (outcome.failed.length === 0 && waiting.length === 0) finish(next.saved);
    else setChoice(next);
  };

  const http = draft.kind === "http";
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {mode.kind === "add"
            ? "Add an MCP server"
            : mode.kind === "edit"
              ? `Edit ${mode.name}`
              : mode.kind === "copy"
                ? `Add ${mode.name} to other environments`
                : `Add ${mode.name} to maevis`}
        </DialogTitle>
        <DialogDescription>
          {mode.kind === "import"
            ? "Every agent gets it from maevis. The agent's own config stays as it is."
            : showsEnvironments
              ? "Every agent on the environments you choose gets it."
              : mode.kind === "edit" && mode.projectId
                ? PROJECT_AGENTS_NOTE
                : EVERY_AGENT_NOTE}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {showsEnvironments ? (
            <EnvironmentChoices
              listed={listed}
              disabled={saving || !several}
              onToggle={(id) => setChoice(toggleFormEnvironment(choice, id))}
              note={fixedNote}
            />
          ) : null}
          <div inert={fixed} className={cn("grid gap-4", fixed && "opacity-64")}>
            {mode.kind === "copy" && transportHasStoredSecrets(mode.transport) ? (
              <p className="text-xs text-muted-foreground">
                Saved secrets never leave their environment, so enter them again for the ones you
                add.
              </p>
            ) : null}
            <Field label="Name" problem={problem?.field === "name" ? problem : undefined}>
              <Input
                ref={nameInput}
                value={draft.name}
                disabled={mode.kind === "edit"}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={problem?.field === "name"}
                onChange={(event) => update({ name: event.target.value })}
              />
            </Field>
            {mode.kind === "add" ? (
              <ToggleGroup
                aria-label="How maevis reaches it"
                value={[draft.kind]}
                onValueChange={(values) => {
                  const kind = values[0];
                  if (kind === "stdio" || kind === "http") update({ kind });
                }}
              >
                <ToggleGroupItem value="stdio">Command</ToggleGroupItem>
                <ToggleGroupItem value="http">URL</ToggleGroupItem>
              </ToggleGroup>
            ) : null}
            {http ? (
              <Field label="URL" problem={problem?.field === "url" ? problem : undefined}>
                <Input
                  value={draft.url}
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://"
                  aria-invalid={problem?.field === "url"}
                  onChange={(event) => update({ url: event.target.value })}
                />
              </Field>
            ) : (
              <>
                <Field label="Command" problem={problem?.field === "command" ? problem : undefined}>
                  <Input
                    dir="ltr"
                    value={draft.command}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="npx"
                    aria-invalid={problem?.field === "command"}
                    onChange={(event) => update({ command: event.target.value })}
                  />
                </Field>
                <ArgumentRows rows={draft.args} onChange={(args) => update({ args })}>
                  {({ title, description, addButton, list }) => (
                    <div className="grid gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label render={<span />} className="grow basis-0">
                          {title}
                        </Label>
                        {addButton}
                      </div>
                      {list}
                      <p className="text-xs text-muted-foreground">{description}</p>
                    </div>
                  )}
                </ArgumentRows>
              </>
            )}
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label render={<span />} className="grow basis-0">
                  {http ? "Headers" : "Environment variables"}
                </Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => update({ variables: [...draft.variables, newVariableDraft()] })}
                >
                  <PlusIcon aria-hidden />
                  {http ? "Add header" : "Add variable"}
                </Button>
              </div>
              {draft.variables.map((variable) => (
                <VariableRow
                  key={variable.id}
                  variable={variable}
                  http={http}
                  problem={
                    problem?.field === "variable" && problem.id === variable.id
                      ? problem
                      : undefined
                  }
                  onChange={(patch) => updateVariable(variable.id, patch)}
                  onRemove={() =>
                    update({ variables: draft.variables.filter(({ id }) => id !== variable.id) })
                  }
                />
              ))}
              <p className="text-xs text-muted-foreground">
                Write <code>{"${NAME}"}</code> to read a value from the environment's variables
                instead of saving it here.
              </p>
            </div>
            {http ? null : (
              <label className="flex items-start justify-between gap-6 text-sm">
                <span className="grid gap-0.5">
                  <span className="font-medium">{STARTUP_LABEL}</span>
                  <span className="text-xs text-muted-foreground">{STARTUP_HINT}</span>
                </span>
                <Switch
                  checked={draft.eager}
                  disabled={saving || !canSetStartup}
                  onCheckedChange={(eager) => update({ eager })}
                />
              </label>
            )}
            {http ? (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label render={<span />}>Client registration</Label>
                  <ToggleGroup
                    aria-label="Client registration"
                    value={[draft.oauth.manual ? "manual" : "automatic"]}
                    onValueChange={(values) => {
                      const choice = values[0];
                      if (choice === "automatic" || choice === "manual") {
                        update({ oauth: { ...draft.oauth, manual: choice === "manual" } });
                      }
                    }}
                  >
                    <ToggleGroupItem value="automatic">Automatic</ToggleGroupItem>
                    <ToggleGroupItem value="manual">Manual</ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <p className="text-xs text-muted-foreground">
                  {draft.oauth.manual
                    ? "Use a client you registered with the server, for servers such as Google's that don't let maevis register one."
                    : "maevis registers a client itself when the server signs in with OAuth and allows it."}
                </p>
                {draft.oauth.manual ? (
                  <>
                    <Field
                      label="Client ID"
                      problem={problem?.field === "clientId" ? problem : undefined}
                    >
                      <Input
                        value={draft.oauth.clientId}
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={problem?.field === "clientId"}
                        onChange={(event) =>
                          update({ oauth: { ...draft.oauth, clientId: event.target.value } })
                        }
                      />
                    </Field>
                    <Field label="Client secret">
                      <Input
                        type="password"
                        value={draft.oauth.clientSecret}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={
                          draft.oauth.secretSaved
                            ? "Saved. Type to replace it."
                            : "Only if the client has one"
                        }
                        onChange={(event) =>
                          update({ oauth: { ...draft.oauth, clientSecret: event.target.value } })
                        }
                      />
                    </Field>
                    <Field
                      label="Issuer, if not the server's own"
                      problem={problem?.field === "issuer" ? problem : undefined}
                    >
                      <Input
                        value={draft.oauth.issuer}
                        inputMode="url"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="https://"
                        aria-invalid={problem?.field === "issuer"}
                        onChange={(event) =>
                          update({ oauth: { ...draft.oauth, issuer: event.target.value } })
                        }
                      />
                    </Field>
                    <Field
                      label="Token endpoint, if not on the issuer's address"
                      problem={problem?.field === "tokenEndpoint" ? problem : undefined}
                    >
                      <Input
                        value={draft.oauth.tokenEndpoint}
                        inputMode="url"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="https://"
                        aria-invalid={problem?.field === "tokenEndpoint"}
                        onChange={(event) =>
                          update({ oauth: { ...draft.oauth, tokenEndpoint: event.target.value } })
                        }
                      />
                    </Field>
                  </>
                ) : null}
              </div>
            ) : null}
            {mode.kind === "import" && mode.server.dropped.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                {`maevis doesn't keep these settings: ${mode.server.dropped.join(", ")}.`}
              </p>
            ) : null}
          </div>
          {removed ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              This MCP server no longer exists.
            </p>
          ) : null}
          {failure !== undefined && !removed ? (
            <p role="alert" className="text-sm whitespace-pre-line text-destructive-foreground">
              {failure}
            </p>
          ) : null}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button variant="outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={formId} disabled={saving || removed} aria-busy={saving}>
          {targets.complete ? "Done" : mode.kind === "edit" ? "Save" : "Add server"}
        </Button>
      </DialogFooter>
    </>
  );
}

function EnvironmentChoices({
  listed,
  disabled,
  onToggle,
  note,
}: {
  readonly listed: ReturnType<typeof toolFormTargets>["listed"];
  readonly disabled: boolean;
  readonly onToggle: (environmentId: EnvironmentId) => void;
  /** Why the details below can't change now. */
  readonly note: string | null;
}) {
  return (
    <div role="group" aria-label="Environments" className="grid gap-1.5">
      <Label render={<span />}>Environments</Label>
      <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
        {listed.map(({ environment, picked, saved, blocked }) => (
          <li key={environment.environmentId}>
            <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm has-data-disabled:cursor-default">
              <Checkbox
                checked={saved || picked}
                disabled={disabled || saved}
                onCheckedChange={() => onToggle(environment.environmentId)}
              />
              <EnvironmentMachineIcon
                kind={environment.machine}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span dir="auto" className="min-w-0 flex-1 truncate font-medium">
                {environment.label}
              </span>
              {saved || blocked !== null ? (
                <span className="text-end text-xs text-muted-foreground">
                  {saved ? "Saved" : blocked}
                </span>
              ) : null}
            </label>
          </li>
        ))}
      </ul>
      {note === null ? null : <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function Field({
  label,
  problem,
  children,
}: {
  readonly label: React.ReactNode;
  readonly problem?: McpServerDraftProblem | undefined;
  readonly children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {problem === undefined ? null : <ProblemText problem={problem} />}
    </label>
  );
}

function ProblemText({ problem }: { readonly problem: McpServerDraftProblem }) {
  return (
    <span role="alert" className="text-xs text-destructive-foreground">
      {draftProblemCopy(problem)}
    </span>
  );
}

function VariableRow({
  variable,
  http,
  problem,
  onChange,
  onRemove,
}: {
  readonly variable: McpVariableDraft;
  readonly http: boolean;
  readonly problem: McpServerDraftProblem | undefined;
  readonly onChange: (patch: Partial<McpVariableDraft>) => void;
  readonly onRemove: () => void;
}) {
  const saved = keepsSavedValue(variable);
  return (
    <div className="grid gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <Input
          size="sm"
          className="sm:w-44 sm:shrink-0"
          value={variable.name}
          autoComplete="off"
          spellCheck={false}
          placeholder={http ? "Authorization" : "API_KEY"}
          aria-label={http ? "Header name" : "Variable name"}
          aria-invalid={problem?.reason === "name" || problem?.reason === "duplicate"}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Input
          dir="ltr"
          size="sm"
          className="min-w-0 flex-1"
          type={variable.sensitive ? "password" : "text"}
          value={variable.value}
          autoComplete="off"
          spellCheck={false}
          placeholder={saved ? "Saved. Type to replace it." : "Value"}
          aria-label={http ? `Value of header ${variable.name}` : `Value of ${variable.name}`}
          aria-invalid={problem?.reason === "value"}
          onChange={(event) => onChange({ value: event.target.value })}
        />
        <label className="flex shrink-0 items-center gap-2 text-sm">
          <Checkbox
            checked={variable.sensitive}
            // A saved secret becomes plain text only once its value is typed again.
            disabled={saved}
            onCheckedChange={(checked) => onChange({ sensitive: checked })}
          />
          Secret
        </label>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-destructive"
          aria-label={http ? "Remove header" : "Remove variable"}
          onClick={onRemove}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      {problem === undefined ? null : <ProblemText problem={problem} />}
    </div>
  );
}
