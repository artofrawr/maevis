import { FORMATTING_LOCALE } from "@maevis/shared/formattingLocale";

const tokenFormat = new Intl.NumberFormat(FORMATTING_LOCALE, {
  maximumFractionDigits: 1,
  useGrouping: false,
});

export function formatContextWindowTokens(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return tokenFormat.format(0);
  }
  if (value < 1_000) {
    return tokenFormat.format(Math.round(value));
  }
  if (value < 10_000) {
    return `${tokenFormat.format(Math.round(value / 100) / 10)}k`;
  }
  if (value < 999_500) {
    return `${tokenFormat.format(Math.round(value / 1_000))}k`;
  }
  return `${tokenFormat.format(Math.round(value / 100_000) / 10)}m`;
}
