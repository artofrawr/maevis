/** An error's non-empty `message`, otherwise null. */
export function errorDisplayMessage(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("message" in error)) return null;
  return typeof error.message === "string" && error.message.trim().length > 0
    ? error.message
    : null;
}

/** A thrown `Error`'s `message` (even empty), and null for anything that is not an `Error`. */
export function thrownErrorMessage(error: unknown): string | null {
  return error instanceof Error ? error.message : null;
}
