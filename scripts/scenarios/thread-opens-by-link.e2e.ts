import { expect } from "e2e";

import { test, WEB } from "./maevis.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ maevis, app, screen }) => {
    const project = await maevis.project("demo");
    const thread = await maevis.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await maevis.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
