import { isElectron } from "./env";

/** Whether the relay at this address served the page, rather than a maevis server. */
export function isRelayHostedOrigin(): boolean {
  return (
    typeof document !== "undefined" &&
    document.querySelector('meta[name="maevis-host"][content="relay"]') !== null
  );
}

/** The address links to this app can use. The desktop window has none that opens elsewhere. */
export function webAppOrigin(): string | undefined {
  if (isElectron || typeof window === "undefined") return undefined;
  const { protocol, origin } = window.location;
  return protocol === "https:" || protocol === "http:" ? origin : undefined;
}
