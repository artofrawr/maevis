/**
 * The locale for dates and numbers. English browsers keep their region's formats (undefined is
 * the host locale); every other host, and React Native, gets plain English.
 */
export const FORMATTING_LOCALE: string | undefined = /^en(?:-|$)/i.test(
  globalThis.navigator?.languages?.[0] ?? "",
)
  ? undefined
  : "en";
