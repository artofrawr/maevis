import type { ProviderAuthState } from "@maevis/contracts/providerSetup";
import type { ServerProvider } from "@maevis/contracts/server";

import { getProviderClient } from "./providerClients.ts";
import {
  isProviderCheckPending,
  isProviderSnapshotHealthy,
} from "./state/providerInstanceDisplay.ts";

export const isProviderSignInActive = (
  auth: Pick<ProviderAuthState, "phase"> | null | undefined,
): boolean =>
  auth?.phase === "starting" || auth?.phase === "waiting" || auth?.phase === "verifying";

/** Some agents can't say whether they are signed in, so a sign-in that just worked counts too. */
export const isProviderSignedIn = (
  provider: Pick<ServerProvider, "auth">,
  auth: Pick<ProviderAuthState, "phase"> | null | undefined,
): boolean =>
  provider.auth.status === "authenticated" ||
  (provider.auth.status === "unknown" && auth?.phase === "succeeded");

/** The name of the instance, and of the program it runs, which an ACP agent only has once. */
export function providerNames(provider: Pick<ServerProvider, "driver" | "displayName">): {
  readonly name: string;
  readonly program: string;
} {
  const label = getProviderClient(provider.driver)?.label ?? String(provider.driver);
  const name = provider.displayName ?? label;
  return { name, program: provider.driver === "acpRegistry" ? name : label };
}

/** An ACP agent lists its sign-in methods only once it was asked. */
export const isDiscoveringSignInMethods = (
  provider: Pick<ServerProvider, "driver" | "auth">,
  auth: Pick<ProviderAuthState, "phase" | "methods"> | null,
): boolean =>
  provider.driver === "acpRegistry" &&
  auth?.methods === undefined &&
  !isProviderSignInActive(auth) &&
  !isProviderSignedIn(provider, auth);

/** Whether maevis has no way to sign this provider in, so that takes the provider's own tools. */
export const signsInOutsideApp = (
  provider: Pick<ServerProvider, "driver" | "auth" | "setup">,
  auth: Pick<ProviderAuthState, "phase" | "methods"> | null,
): boolean =>
  !isProviderSignInActive(auth) &&
  !isProviderSignedIn(provider, auth) &&
  (provider.setup?.canAuthenticate === false ||
    (provider.driver === "acpRegistry" && auth?.methods?.length === 0));

/**
 * Whether a provider's page has anything to say or do about its account. Not for an agent that
 * works and that maevis can't sign in, such as a local one without accounts.
 */
export const providerAccountHasContent = (
  provider: ServerProvider,
  auth: Pick<ProviderAuthState, "phase" | "methods"> | null,
): boolean =>
  (!signsInOutsideApp(provider, auth) && !isDiscoveringSignInMethods(provider, auth)) ||
  (provider.enabled &&
    (provider.auth.status === "unauthenticated" || !isProviderSnapshotHealthy(provider)));

/** What an account row says while no sign-in runs. */
export function providerAccountStatus(
  provider: ServerProvider,
  auth: Pick<ProviderAuthState, "phase" | "methods"> | null,
  {
    discovering,
    checking = false,
    environment = null,
  }: {
    /** `isDiscoveringSignInMethods`, unless asking for them failed. */
    readonly discovering: boolean;
    /** Something else is known to be under way, such as a check after an install. */
    readonly checking?: boolean;
    /** Names where the sign-in goes. Left out where the page can only mean one environment. */
    readonly environment?: string | null;
  },
): string {
  const { name, program } = providerNames(provider);
  if (isProviderSignedIn(provider, auth)) return "Signed in.";
  if (!provider.enabled) return `Turn on ${name} to sign in.`;
  if (checking || isProviderCheckPending(provider)) {
    return `Checking ${name}…`;
  }
  if (discovering) return "Checking how to sign in…";
  if (signsInOutsideApp(provider, auth)) {
    return provider.auth.status === "unauthenticated"
      ? `Sign in to ${name} outside maevis.`
      : `If ${name} needs an account, sign in outside maevis.`;
  }
  if (!provider.installed) return `Install ${program} to sign in.`;
  if (provider.auth.status === "unknown") {
    return "maevis can't tell whether you're signed in.";
  }
  return environment === null ? "Sign in to use it here." : `Sign in to use it on ${environment}.`;
}

/** Asks before a provider keeps a login unencrypted, on a computer without a keychain. */
export const plaintextStorageQuestion = (provider: string, environment: string): string =>
  `${provider} found no system keychain on ${environment}. It can save your sign-in in a file there without encryption. Anyone who can read your files could use it.`;
