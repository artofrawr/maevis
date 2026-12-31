import { useAtomValue } from "@effect/atom-react";
import { ENVIRONMENT_VARIABLE_NAME_PLACEHOLDER } from "@maevis/client-runtime/provider-environment-variables";
import type { ProviderInstanceDescription } from "@maevis/client-runtime/provider-instance-settings";
import {
  keepsStoredVariable,
  providerSecretDraft,
  type ProviderSecretSetting,
  type ProviderVariableForm,
  providerVariableForm,
  settleProviderSecret,
  settleProviderVariable,
  withoutProviderVariable,
} from "@maevis/client-runtime/provider-secret-forms";
import {
  type SecretRequestSource,
  type SecretSettingDraft,
  settingSecretSources,
} from "@maevis/client-runtime/secret-request";
import type {
  ProviderInstanceConfig,
  ProviderInstanceEnvironmentVariable,
} from "@maevis/contracts/providerInstance";
import type { SecretReference } from "@maevis/contracts/secretReference";
import { isSecretReference } from "@maevis/contracts/settingsSecretValue";
import { useState } from "react";
import { Keyboard } from "react-native";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetFormScrollView } from "../../components/ui/SheetFormScrollView";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { SettingsTarget } from "./settings-environment-filter";
import type { useProviderInstanceEditor } from "./useProviderInstanceEditor";

type Save = ReturnType<typeof useProviderInstanceEditor>["save"];

/** A form's save: closes it once saved, and otherwise shows why under the value. */
function useFormSave(save: Save, onClose: () => void) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return {
    saving,
    problem: problem ?? undefined,
    setProblem,
    submit: async (next: ProviderInstanceConfig) => {
      if (saving) return;
      Keyboard.dismiss();
      setSaving(true);
      setProblem(null);
      const { saved, error } = await save(next);
      setSaving(false);
      if (saved) onClose();
      else setProblem(error);
    },
  };
}

/** Where the value comes from: typed here, or a secret provider the environment has set up. */
function SourceSection(props: {
  readonly draft: SecretSettingDraft;
  readonly sources: ReadonlyArray<SecretRequestSource>;
  readonly disabled: boolean;
  readonly onChange: (draft: SecretSettingDraft) => void;
}) {
  const { draft, sources, disabled } = props;
  if (sources.length === 0) return null;
  const pick = (sourceId: SecretSettingDraft["sourceId"]) => {
    if (sourceId !== draft.sourceId) props.onChange({ sourceId, text: "" });
  };
  return (
    <ListSection title="Source" separated>
      <ListChoiceRow
        label="Value"
        selected={draft.sourceId === null}
        disabled={disabled}
        onPress={() => pick(null)}
      />
      {sources.map((source) => (
        <ListChoiceRow
          key={source.id}
          label={source.label}
          selected={source.id === draft.sourceId}
          disabled={disabled}
          onPress={() => pick(source.id)}
        />
      ))}
    </ListSection>
  );
}

function ValueRow(props: {
  readonly name: string;
  readonly draft: SecretSettingDraft;
  readonly sources: ReadonlyArray<SecretRequestSource>;
  readonly secret: boolean;
  readonly stored: boolean;
  readonly placeholder?: string | undefined;
  readonly saving: boolean;
  readonly onChange: (draft: SecretSettingDraft) => void;
}) {
  const { draft, name } = props;
  const source = props.sources.find((candidate) => candidate.id === draft.sourceId);
  return (
    <ListInputRow
      key={draft.sourceId ?? "value"}
      label={draft.sourceId === null ? "Value" : "Reference"}
      accessibilityLabel={draft.sourceId === null ? `Value of ${name}` : `${name} reference`}
      keyboard="verbatim"
      secret={props.secret && draft.sourceId === null}
      stored={props.stored && draft.sourceId === null}
      placeholder={source ? source.referencePlaceholder : props.placeholder}
      value={draft.text}
      saving={props.saving}
      disabled={props.saving}
      onChangeText={(text) => props.onChange({ ...draft, text })}
    />
  );
}

/** Asks the server to resolve the saved reference, so a typo shows here and not at provider start. */
function SecretCheckSection(props: {
  readonly environment: SettingsTarget;
  readonly label: string;
  readonly secret: SecretReference;
}) {
  const { environmentId, serverConfig } = props.environment;
  const canCheck = useAtomValue(serverEnvironment.checkSecretSource.permissionAtom(environmentId));
  const checkSecret = useAtomCommand(serverEnvironment.checkSecretSource, {
    reportFailure: false,
    reportDefect: false,
  });
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{
    readonly resolved: boolean;
    readonly text: string;
  } | null>(null);
  if (serverConfig.environment.capabilities.secretSourceCheck !== true) return null;
  return (
    <ListSection
      problem={result?.resolved === false ? result.text : undefined}
      footer={
        !canCheck
          ? "You cannot check secrets on this environment"
          : result?.resolved
            ? result.text
            : "Check that the secret resolves"
      }
    >
      <ListActionRow
        icon="arrow.clockwise"
        label={`Check ${props.label}`}
        disabled={!canCheck}
        loading={checking}
        onPress={() => {
          setChecking(true);
          setResult(null);
          void checkSecret({ environmentId, input: { source: props.secret } }).then((response) => {
            setChecking(false);
            setResult(
              response._tag !== "Success"
                ? { resolved: false, text: "Could not reach the server" }
                : response.value._tag === "Resolved"
                  ? { resolved: true, text: "Secret resolved" }
                  : { resolved: false, text: response.value.detail },
            );
          });
        }}
      />
    </ListSection>
  );
}

/** Where a secret comes from and its value. */
export function SecretValueSections(props: {
  readonly setting: Pick<
    ProviderSecretSetting,
    "label" | "description" | "placeholder" | "secret" | "stored"
  >;
  /** Names the value where the page around it doesn't. */
  readonly title?: string;
  readonly draft: SecretSettingDraft;
  readonly sources: ReadonlyArray<SecretRequestSource>;
  readonly problem: string | undefined;
  readonly saving: boolean;
  readonly onChange: (draft: SecretSettingDraft) => void;
}) {
  const { setting, draft, sources, saving, onChange } = props;
  return (
    <>
      <SourceSection draft={draft} sources={sources} disabled={saving} onChange={onChange} />
      <ListSection title={props.title} problem={props.problem} footer={setting.description}>
        <ValueRow
          name={setting.label}
          draft={draft}
          sources={sources}
          secret={setting.secret}
          stored={setting.stored}
          placeholder={setting.placeholder}
          saving={saving}
          onChange={onChange}
        />
      </ListSection>
    </>
  );
}

/** One secret of the provider, such as its API key. */
export function ProviderSecretSheet(props: {
  readonly environment: SettingsTarget;
  readonly setting: ProviderSecretSetting;
  readonly onSave: Save;
  readonly onClose: () => void;
}) {
  const { environment, setting } = props;
  const { label, saved } = setting;
  const [draft, setDraft] = useState(() => providerSecretDraft(setting));
  const { saving, problem, setProblem, submit } = useFormSave(props.onSave, props.onClose);
  const sources = setting.acceptsReference
    ? settingSecretSources(environment.serverConfig, saved)
    : [];
  const change = (next: SecretSettingDraft) => {
    setDraft(next);
    setProblem(null);
  };
  return (
    <Sheet
      title={label}
      dismissDisabled={saving}
      confirm={{
        label: "Save",
        loading: saving,
        onPress: () => {
          const settled = settleProviderSecret(setting, draft, sources);
          if ("problem" in settled) setProblem(settled.problem);
          else if (settled.next === null) props.onClose();
          else void submit(settled.next);
        },
      }}
      onClose={props.onClose}
    >
      <SheetFormScrollView>
        <SecretValueSections
          setting={setting}
          draft={draft}
          sources={sources}
          problem={problem}
          saving={saving}
          onChange={change}
        />
        {isSecretReference(saved) ? (
          <SecretCheckSection environment={environment} label={label} secret={saved} />
        ) : null}
        {setting.stored || saved ? (
          <ListSection>
            <ListActionRow
              icon="trash"
              tone="danger"
              label={`Clear ${label}`}
              disabled={saving}
              onPress={() => void submit(setting.save(""))}
            />
          </ListSection>
        ) : null}
      </SheetFormScrollView>
    </Sheet>
  );
}

/** Where a variable's value comes from, its name and the value. */
export function ProviderVariableSections(props: {
  readonly original: ProviderInstanceEnvironmentVariable | null;
  readonly form: ProviderVariableForm;
  readonly sources: ReadonlyArray<SecretRequestSource>;
  readonly problem: string | undefined;
  readonly saving: boolean;
  readonly onChange: (patch: Partial<ProviderVariableForm>) => void;
}) {
  const { original, form, sources, problem, saving, onChange } = props;
  const keepsStored = keepsStoredVariable(original, form);
  return (
    <>
      <SourceSection
        draft={form.value}
        sources={sources}
        disabled={saving}
        onChange={(value) => onChange({ value })}
      />
      <ListSection
        separated
        problem={problem}
        footer={
          original?.valueRedacted
            ? "To rename a saved secret or make it plain text, enter its value again."
            : undefined
        }
      >
        <ListInputRow
          label="Name"
          accessibilityLabel="Variable name"
          value={form.name}
          keyboard="verbatim"
          placeholder={ENVIRONMENT_VARIABLE_NAME_PLACEHOLDER}
          disabled={saving || keepsStored}
          onChangeText={(next) => onChange({ name: next })}
        />
        <ValueRow
          name={form.name}
          draft={form.value}
          sources={sources}
          secret={form.sensitive}
          stored={keepsStored}
          saving={saving}
          onChange={(value) => onChange({ value })}
        />
        {form.value.sourceId === null ? (
          <ListToggleRow
            label="Sensitive"
            value={form.sensitive}
            disabled={saving || keepsStored}
            onValueChange={(sensitive) => onChange({ sensitive })}
          />
        ) : null}
      </ListSection>
    </>
  );
}

/** Adds an environment variable, or edits the one called `name`. */
export function ProviderVariableSheet(props: {
  readonly environment: SettingsTarget;
  readonly description: ProviderInstanceDescription;
  readonly name: string | null;
  readonly onSave: Save;
  readonly onClose: () => void;
}) {
  const { environment, description, name } = props;
  // As it was opened, so a change made elsewhere is noticed on Save and not silently edited.
  const [original] = useState(
    () => description.environment.find((variable) => variable.name === name) ?? null,
  );
  const [form, setForm] = useState(() => providerVariableForm(original));
  const { saving, problem, setProblem, submit } = useFormSave(props.onSave, props.onClose);
  const sources = form.sensitive
    ? settingSecretSources(environment.serverConfig, original?.value)
    : [];
  const change = (patch: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  return (
    <Sheet
      title={original === null ? "Add variable" : "Environment variable"}
      fullHeight
      dismissDisabled={saving}
      confirm={{
        label: "Save",
        loading: saving,
        onPress: () => {
          const settled = settleProviderVariable(description, original, form, sources);
          if ("problem" in settled) setProblem(settled.problem);
          else void submit(settled.next);
        },
      }}
      onClose={props.onClose}
    >
      <SheetFormScrollView>
        <ProviderVariableSections
          original={original}
          form={form}
          sources={sources}
          problem={problem}
          saving={saving}
          onChange={change}
        />
        {original !== null && isSecretReference(original.value) ? (
          <SecretCheckSection
            environment={environment}
            label={original.name}
            secret={original.value}
          />
        ) : null}
        {original !== null ? (
          <ListSection>
            <ListActionRow
              icon="trash"
              tone="danger"
              label="Remove variable"
              disabled={saving}
              onPress={() => void submit(withoutProviderVariable(description, original.name))}
            />
          </ListSection>
        ) : null}
      </SheetFormScrollView>
    </Sheet>
  );
}
