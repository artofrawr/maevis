import { FORMATTING_LOCALE } from "@maevis/shared/formattingLocale";
import { memo } from "react";

import { cn } from "~/lib/utils";

let compactFormat: { format: Intl.NumberFormat } | undefined;
function compactDiffFormat(): Intl.NumberFormat {
  if (compactFormat === undefined) {
    compactFormat = {
      format: new Intl.NumberFormat(FORMATTING_LOCALE, { maximumFractionDigits: 1 }),
    };
  }
  return compactFormat.format;
}

function formatCompactDiffCount(value: number, decimal: Intl.NumberFormat): string {
  if (value < 1000) return decimal.format(value);
  if (value < 999_500) {
    const k = value / 1000;
    return `${decimal.format(k < 10 ? Math.round(value / 100) / 10 : Math.round(k))}k`;
  }
  if (value < 999_500_000) {
    const m = value / 1_000_000;
    return `${decimal.format(m < 10 ? Math.round(value / 100_000) / 10 : Math.round(m))}m`;
  }
  const b = value / 1_000_000_000;
  return `${decimal.format(b < 10 ? Math.round(value / 100_000_000) / 10 : Math.round(b))}b`;
}

const exactDiffFormat = new Intl.NumberFormat(FORMATTING_LOCALE);

/**
 * Exact counts below 100,000, then the short form (123k, 2.3m). For rows that keep their totals
 * on one line beside a label, where a seven-digit count would run out of the row.
 */
export function formatDiffTotal(count: number): string {
  return count < 100_000
    ? exactDiffFormat.format(count)
    : formatCompactDiffCount(count, compactDiffFormat());
}

export const DiffStatLabel = memo(function DiffStatLabel(props: {
  additions: number;
  deletions: number;
  className?: string;
  layout?: "aligned" | "inline";
}) {
  const { additions, deletions, className, layout = "aligned" } = props;
  const decimal = compactDiffFormat();
  return (
    <span
      role="group"
      aria-label={`${additions} additions, ${deletions} deletions`}
      className={cn(
        layout === "inline"
          ? "inline-flex items-center gap-1 tabular-nums align-middle"
          : "inline-grid grid-cols-[4ch_4ch] gap-2 text-right tabular-nums align-middle",
        className,
      )}
    >
      <span aria-hidden="true" className="font-mono text-diff-addition-foreground">
        +{formatCompactDiffCount(additions, decimal)}
      </span>
      <span aria-hidden="true" className="font-mono text-diff-deletion-foreground">
        -{formatCompactDiffCount(deletions, decimal)}
      </span>
    </span>
  );
});
