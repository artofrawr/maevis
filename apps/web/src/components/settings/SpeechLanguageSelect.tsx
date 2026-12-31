import type { EnvironmentSpeechStatus } from "@maevis/contracts/speech";
import { speechLanguageLabel } from "@maevis/client-runtime/speech-model-search";
import { effectiveSpeechLanguage } from "@maevis/shared/speech";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function compareLanguageLabels(left: string, right: string): number {
  return speechLanguageLabel(left).localeCompare(speechLanguageLabel(right), "en");
}

type ModelLanguages = Pick<
  Extract<EnvironmentSpeechStatus, { supported: true }>,
  "languages" | "supportsLanguageDetection"
>;

export function SpeechLanguageSelect({
  model,
  automaticLabel,
}: {
  readonly model: ModelLanguages | null;
  readonly automaticLabel?: string | undefined;
}) {
  const preference = useClientSettings((settings) => settings.speechLanguage);
  const languages = model?.languages ?? [];
  const resolved = model
    ? effectiveSpeechLanguage(
        { languages, supportsLanguageDetection: model.supportsLanguageDetection ?? false },
        preference,
      )
    : preference;
  const effectiveLabel =
    resolved === "auto" ? (automaticLabel ?? "Auto-detect") : speechLanguageLabel(resolved);
  const unavailable =
    preference !== "auto" && preference !== resolved
      ? `${speechLanguageLabel(preference)} unavailable`
      : null;
  const label = unavailable
    ? `${effectiveLabel} (${unavailable})`
    : preference === "auto" && resolved !== "auto"
      ? `Auto (${effectiveLabel})`
      : effectiveLabel;
  return (
    <Select
      value={preference}
      disabled={!model}
      onValueChange={(value) => {
        if (value) void updateClientSettings({ speechLanguage: value });
      }}
    >
      <SelectTrigger size="sm" aria-label="Transcription language" className="max-w-64">
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem value="auto">Auto</SelectItem>
        {unavailable ? (
          <SelectItem value={preference} disabled>
            {unavailable}
          </SelectItem>
        ) : null}
        {languages
          .toSorted((left, right) => compareLanguageLabels(left, right))
          .map((code) => (
            <SelectItem key={code} value={code}>
              {speechLanguageLabel(code)}
            </SelectItem>
          ))}
      </SelectPopup>
    </Select>
  );
}
