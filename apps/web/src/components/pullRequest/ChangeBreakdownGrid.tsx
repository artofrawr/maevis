import { formatDiffCount } from "@maevis/client-runtime/diff-count";
import type { PullRequestChangeBreakdown } from "@maevis/contracts/pullRequest";

const KIND_LABELS = {
  code: "Code",
  tests: "Tests",
  mocks: "Mocks",
  generated: "Generated",
  docs: "Docs",
} satisfies Record<keyof NonNullable<PullRequestChangeBreakdown>, string>;

type DiffTotals = { additions: number; deletions: number };

export function ChangeBreakdownGrid({
  formatCount = formatDiffCount,
  breakdown,
  total,
}: {
  formatCount?: typeof formatDiffCount;
  breakdown: NonNullable<PullRequestChangeBreakdown>;
  total?: DiffTotals;
}) {
  return (
    <div className="grid grid-cols-[auto_auto_auto] justify-start gap-x-4 gap-y-1 py-0.5 font-mono tabular-nums">
      {(Object.keys(KIND_LABELS) as Array<keyof typeof KIND_LABELS>).map((kind) => {
        const { additions, deletions } = breakdown[kind];
        return additions === 0 && deletions === 0 ? null : (
          <BreakdownRow
            formatCount={formatCount}
            key={kind}
            label={KIND_LABELS[kind]}
            additions={additions}
            deletions={deletions}
          />
        );
      })}
      {total ? (
        <>
          <div className="col-span-3 border-t border-border" />
          <BreakdownRow
            formatCount={formatCount}
            label="Total"
            additions={total.additions}
            deletions={total.deletions}
          />
        </>
      ) : null}
    </div>
  );
}

function BreakdownRow({
  label,
  additions,
  deletions,
  formatCount,
}: DiffTotals & { label: string; formatCount: typeof formatDiffCount }) {
  return (
    <>
      <span className="font-sans">
        {label} <span className="sr-only">{`${additions} additions, ${deletions} deletions`}</span>
      </span>
      <span aria-hidden="true" className="text-right text-diff-addition-foreground">
        +{formatCount(additions)}
      </span>
      <span aria-hidden="true" className="text-right text-diff-deletion">
        -{formatCount(deletions)}
      </span>
    </>
  );
}
