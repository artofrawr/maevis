import { T } from "gt-react";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/**
 * Setup steps for another computer: install `maevis`, then run `command`. The systems are named
 * because the browser showing this is often not the computer being set up. Windows has no release.
 */
export function InstallMaevisCommands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-xs text-muted-foreground">macOS, Linux</p>
      <CommandBlock command="curl -fsSL https://maevis.ai/install.sh | sh" />
      <p className="text-xs text-muted-foreground">
        <T>Then</T>
      </p>
      <CommandBlock command={command} />
      <p className="text-xs text-muted-foreground">
        <T>
          Skip the install if you already have <code className="font-mono">maevis</code>. If{" "}
          <code className="font-mono">maevis</code> is not found after installing, add the folder
          the installer names to your PATH.
        </T>
      </p>
    </div>
  );
}
