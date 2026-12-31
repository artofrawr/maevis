import type { CustomFrontendSource } from "../app/DesktopCustomFrontend.ts";
import { escapeHtml, renderHtml } from "../DesktopHtml.ts";
import styles from "./frontend.css?raw";
import pickerTemplate from "./frontendPicker.html?raw";
import unavailableTemplate from "./frontendUnavailable.html?raw";

export const PICKER_ORIGIN = "https://frontend-picker.invalid";
export const GUIDE = "https://maevis.ai/docs/custom-frontends/";
export const TERMS = "https://maevis.ai/terms-of-service#liability";

export function pickerHtml(source: string, error?: string) {
  return renderHtml(pickerTemplate, {
    origin: PICKER_ORIGIN,
    styles,
    source: escapeHtml(source),
    invalid: String(!!error),
    describedby: error ? 'aria-describedby="error"' : "",
    error: error ? `<p class="error" id="error" role="alert">${escapeHtml(error)}</p>` : "",
    terms: TERMS,
    guide: GUIDE,
    title: escapeHtml("Custom frontend"),
    description: escapeHtml(
      "Maevis will load this frontend at startup. Switch back anytime from View.",
    ),
    label: escapeHtml("Development server URL or build folder"),
    browse: escapeHtml("Browse…"),
    warning: escapeHtml("Only use code you trust."),
    permissions: escapeHtml(
      "This frontend and future edits can access your connected environments and run commands with your permissions.",
    ),
    liability: escapeHtml("Use at your own risk. Maevis’ liability is limited."),
    termsLabel: escapeHtml("Terms of Service"),
    guideLabel: escapeHtml("Custom frontend guide"),
    cancel: escapeHtml("Cancel"),
    confirm: escapeHtml("Trust and Use"),
  });
}

/** Shown instead of a blank window, so a stopped dev server or missing build always has a way out. */
export function unavailableHtml(source: CustomFrontendSource) {
  const location = "targetOrigin" in source ? source.targetOrigin.origin : source.assetDirectory;
  const title = escapeHtml("Custom frontend unavailable");
  const detail =
    "targetOrigin" in source
      ? "Check the dev server, then try again."
      : "Build the web app into this folder. The window reloads when index.html appears.";
  return renderHtml(unavailableTemplate, {
    styles,
    title,
    detail: escapeHtml(detail),
    location: escapeHtml(location),
    retry: escapeHtml("Try again"),
    restore: escapeHtml("Use bundled frontend"),
  });
}
