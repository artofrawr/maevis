import type { EnvironmentSpeechModel } from "@maevis/contracts/speech";
import { foldSearchText } from "@maevis/shared/path";

// Hermes builds without Intl.DisplayNames fall back to the code.
const languageNames =
  typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "language" })
    : undefined;

export function speechLanguageLabel(code: string): string {
  return languageNames?.of(code) ?? code.toUpperCase();
}

export function speechModelMatchesSearch(
  model: Pick<EnvironmentSpeechModel, "name" | "description" | "languages">,
  search: string,
): boolean {
  const query = foldSearchText(search.trim());
  if (!query) return true;
  return foldSearchText(
    [
      model.name,
      model.description,
      ...model.languages.flatMap((code) => [code, speechLanguageLabel(code)]),
    ].join(" "),
  ).includes(query);
}
