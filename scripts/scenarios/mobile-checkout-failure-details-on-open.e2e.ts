import { expect } from "e2e";

import { MOBILE, MOBILE_MAEVIS_HOME } from "../e2e.config.ts";
import { makeState, runPromise } from "./maevis.ts";
import { IOS, test } from "./maevis-mobile.ts";

test(
  "Opening a thread on iOS soon after its checkout failed shows the worktree setup failure",
  IOS,
  async ({ maevis, app, screen }) => {
    const project = await maevis.project("failed-checkout", {
      "maevis.json": JSON.stringify({ worktreeSparsePatternsPath: "missing-patterns.txt" }),
    });
    // A local simulator keeps the last run's pairing.
    await app.clearState().catch(() => {});
    // Load the app before the checkout fails: the server keeps a failed setup for 30 seconds.
    await maevis.open();
    await screen.getByText("failed-checkout", { exact: false }).first().waitFor({
      timeout: 240_000,
    });
    const primary = makeState(MOBILE_MAEVIS_HOME, { MAEVIS_PORT: String(MOBILE.serverPort) });
    await runPromise(
      primary.cli(
        [
          "thread",
          "start",
          project,
          "Review the demo",
          "--worktree",
          "main",
          "--provider",
          "devReplay",
          "--model",
          "showcase",
          "--wait",
          "--json",
        ],
        [1],
      ),
    );
    await screen.getByText("Review the demo", { exact: false }).first().tap({ timeout: 10_000 });
    await screen.getByRole("button", "Retry workspace preparation").waitFor({ timeout: 30_000 });
    await app.screenshot("checkout-failure-on-open");
    await expect(screen.getByText("Worktree setup failed", { exact: false }).first()).toBeVisible();
  },
);
