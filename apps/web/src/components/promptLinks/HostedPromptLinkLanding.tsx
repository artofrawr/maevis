import { parseNewThreadLink } from "@maevis/client-runtime/prompt-links";
import {
  type LinkedPrompt,
  promptLinkAppPath,
  promptLinkDeepLink,
  promptLinkRepositoryName,
} from "@maevis/shared/promptLinks";
import { parseThreadLinkPrompt } from "@maevis/shared/promptLinks";
import { useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { DESKTOP_DOWNLOAD_URL } from "~/branding";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { isRelayHostedOrigin } from "~/pageOrigin";
import { useEnvironments } from "~/state/environments";

import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { useRawLocationHref } from "./useRawLocationSearch";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";

const OPENER_STORAGE_KEY = "maevis:prompt-link-opener";
const Opener = Schema.NullOr(Schema.Literals(["app", "browser"]));
type Opener = typeof Opener.Type;

// A reload, a tab the browser discarded, and Back all return to the same history entry, while
// following the link again creates a new one. Only the new visit should launch the app.
const launchedStorageKey = (historyEntryKey: string) =>
  `maevis:prompt-link-launched:${historyEntryKey}`;

function wasLaunched(historyEntryKey: string | undefined): boolean {
  if (!historyEntryKey) return false;
  try {
    return sessionStorage.getItem(launchedStorageKey(historyEntryKey)) !== null;
  } catch {
    return false;
  }
}

function markLaunched(historyEntryKey: string | undefined) {
  if (!historyEntryKey) return;
  try {
    sessionStorage.setItem(launchedStorageKey(historyEntryKey), "1");
  } catch {}
}

interface LinkSummary {
  readonly title: string;
  readonly description: string;
  readonly prompt: LinkedPrompt | null;
  readonly details: ReadonlyArray<string>;
}

function summarize(
  appPath: string,
): { ok: true; value: LinkSummary } | { ok: false; error: string } {
  const PROMPT_HEADER = {
    title: "Open this prompt",
    description: "It opens as a draft. Nothing runs until you press Send.",
  };
  const url = new URL(appPath, window.location.origin);
  if (url.pathname !== "/new") {
    const prompt = parseThreadLinkPrompt(url.search);
    if (!prompt.ok) return prompt;
    return {
      ok: true,
      value:
        prompt.value === null
          ? {
              title: "Open this thread",
              description: "It opens in maevis if you're connected to the machine it runs on.",
              prompt: null,
              details: [],
            }
          : {
              ...PROMPT_HEADER,
              prompt: prompt.value,
              details: ["Opens one of your threads."],
            },
    };
  }
  const link = parseNewThreadLink(url.search);
  if (!link.ok) return link;
  if (link.value.kind === "pull-request") {
    const { repository, number } = link.value.pullRequest;
    return {
      ok: true,
      value: {
        ...PROMPT_HEADER,
        prompt: link.value.prompt,
        details: [`Pull request ${promptLinkRepositoryName(repository)}#${number}`],
      },
    };
  }
  const { repository, provider, model } = link.value;
  return {
    ok: true,
    value: {
      ...PROMPT_HEADER,
      prompt: link.value.prompt,
      details: [
        repository ? `Repository ${promptLinkRepositoryName(repository)}` : "No project",
        ...(provider ? [`Model ${model ? `${provider} ${model}` : provider}`] : []),
      ],
    },
  };
}

export function useHostedPromptLinkLanding(enabled: boolean): ReactNode | null {
  const href = useRawLocationHref();
  const { environments, isReady } = useEnvironments();
  const [opener, setOpener] = useLocalStorage(OPENER_STORAGE_KEY, null, Opener);
  const [continued, setContinued] = useState(false);
  const appPath =
    enabled && isRelayHostedOrigin()
      ? promptLinkAppPath(new URL(href, window.location.origin).href, window.location.origin)
      : null;
  // Continue here holds until the link leaves the URL: the /threads/ redirect re-encodes it.
  if (appPath === null && continued) setContinued(false);
  if (appPath === null || continued) return null;
  const canContinue = isReady && environments.length > 0;
  if (opener === "browser") {
    if (canContinue) return null;
    if (!isReady) return <></>;
  }
  return (
    <HostedPromptLinkLanding
      appPath={appPath}
      canContinue={canContinue}
      opener={opener}
      onOpenerChange={setOpener}
      onContinue={() => setContinued(true)}
    />
  );
}

function HostedPromptLinkLanding({
  appPath,
  canContinue,
  opener,
  onOpenerChange,
  onContinue,
}: {
  readonly appPath: string;
  readonly canContinue: boolean;
  readonly opener: Opener;
  readonly onOpenerChange: (opener: Opener) => void;
  readonly onContinue: () => void;
}) {
  const summary = summarize(appPath);
  const historyEntryKey = useRouter().history.location.state.__TSR_key;
  // Only a choice remembered before this page opened launches the app; remembering it here must not.
  const [openOnLoad] = useState(() => opener === "app" && !wasLaunched(historyEntryKey));
  const [lastChoice, setLastChoice] = useState(opener);
  const [rememberNextChoice, setRememberNextChoice] = useState(false);
  const remember = opener !== null || rememberNextChoice;
  const deepLink = promptLinkDeepLink(appPath);
  const onPhone = /android|iphone|ipad/i.test(navigator.userAgent);
  const autoOpenedRef = useRef(false);

  // oxlint-disable-next-line maevis/no-unreasoned-state-sync -- redirects window.location to the app deep link once when the user chose to always open in the app
  useEffect(() => {
    if (!openOnLoad || !summary.ok || autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    markLaunched(historyEntryKey);
    window.location.href = deepLink;
  }, [deepLink, historyEntryKey, openOnLoad, summary.ok]);

  const choose = (choice: "app" | "browser") => {
    setLastChoice(choice);
    if (choice === "app") markLaunched(historyEntryKey);
    if (remember) onOpenerChange(choice);
  };

  if (!summary.ok) {
    return (
      <StandalonePage>
        <StandalonePageHeader title="Could not open the link" description={summary.error} />
      </StandalonePage>
    );
  }

  const { title, description, prompt, details } = summary.value;
  return (
    <StandalonePage>
      <StandalonePageHeader title={title} description={description} />
      {prompt !== null && prompt.hiddenCharacters > 0 ? (
        <Alert className="mt-5" variant="error">
          <AlertTitle>This prompt had hidden characters, it may be malicious</AlertTitle>
          <AlertDescription>
            {`maevis removed ${prompt.hiddenCharacters} hidden ${prompt.hiddenCharacters === 1 ? "character" : "characters"}. Read the prompt before you send it.`}
          </AlertDescription>
        </Alert>
      ) : null}
      {prompt !== null ? (
        <pre className="mt-5 max-h-72 overflow-auto rounded-lg border border-border bg-background p-3 text-sm whitespace-pre-wrap">
          {prompt.text}
        </pre>
      ) : null}
      {details.length > 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">{details.join(" · ")}</p>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button render={<a href={deepLink} />} onClick={() => choose("app")}>
          {onPhone ? "Open in app" : "Open in desktop app"}
        </Button>
        {canContinue ? (
          <Button
            variant="outline"
            onClick={() => {
              choose("browser");
              onContinue();
            }}
          >
            Continue here
          </Button>
        ) : null}
        <Button variant="ghost" render={<a href={DESKTOP_DOWNLOAD_URL} />}>
          Get maevis
        </Button>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
        <Checkbox
          checked={remember}
          onCheckedChange={(checked) => {
            setRememberNextChoice(checked);
            onOpenerChange(checked ? lastChoice : null);
          }}
        />
        Remember my choice
      </label>
    </StandalonePage>
  );
}
