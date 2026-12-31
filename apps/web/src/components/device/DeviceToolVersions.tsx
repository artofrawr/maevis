import type { ReactNode } from "react";
import type { DeviceToolVersions as ToolVersions } from "@maevis/contracts/device";
import { InlineButton } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";

export function DeviceToolVersions({
  tools,
  action,
  kind,
}: {
  tools: ToolVersions | undefined;
  action?: ReactNode;
  kind: keyof ToolVersions;
}) {
  const selected = tools?.[kind];
  const version =
    selected?.runningVersion ??
    (selected?.installedVersions.includes(selected.requiredVersion)
      ? selected.requiredVersion
      : selected?.installedVersions
          .toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true }))
          .at(-1));
  const label = kind === "hub" ? "Device hub" : "Agent device";
  return (
    <Popover>
      <PopoverTrigger
        aria-label={
          version
            ? `${label}: version ${version}. Show details`
            : selected
              ? `${label}: not installed. Show details`
              : `${label}: version unknown. Show details`
        }
        render={<InlineButton tone="muted" />}
      >
        {version ? `v${version}` : selected ? "Not installed" : "Version unknown"}
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <PopoverTitle>{label}</PopoverTitle>
        {selected ? (
          <div className="mt-4 divide-y divide-border/50">
            <div className="space-y-2 py-3 first:pt-0 last:pb-0">
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Running</dt>
                <dd className="text-right font-mono">{selected.runningVersion ?? "Not running"}</dd>
                <dt className="text-muted-foreground">Required</dt>
                <dd className="text-right font-mono">{selected.requiredVersion}</dd>
                <dt className="text-muted-foreground">Installed</dt>
                <dd className="text-right font-mono break-words">
                  {selected.installedVersions.join(", ") || "None"}
                </dd>
              </dl>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">Versions have not been checked.</p>
        )}
        <p className="mt-4 border-t border-border/50 pt-3 text-xs text-muted-foreground">
          Tools update automatically on this host when needed.
        </p>
        {action ? <div className="mt-3">{action}</div> : null}
      </PopoverPopup>
    </Popover>
  );
}
