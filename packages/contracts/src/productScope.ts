/**
 * What maevis offers of the code it was seeded with. Anything left out stays in the tree but is
 * neither shown nor reachable; add it here to bring it back.
 */
export const PRODUCT_PROVIDER_DRIVERS: ReadonlyArray<string> = ["codex", "claudeAgent"];

export const PRODUCT_FEATURES: {
  /** Links to, and update checks against, the App Store and Google Play. */
  readonly appStores: boolean;
  /** Links to a privacy policy and terms, which are not written yet. */
  readonly legalPages: boolean;
} = {
  appStores: false,
  legalPages: false,
};
