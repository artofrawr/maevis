import { expect } from "e2e";

import { test, WEB } from "./maevis.ts";

test("An invalid host filter keeps the Issues page open", WEB, async ({ maevis, app, browser }) => {
  await maevis.project("demo");
  await maevis.open("/issues?host=true");

  await app.screenshot("issues-invalid-host");
  await expect(browser.locator("h1")).toHaveText("Issues");
});
