import { useAtomValue } from "@effect/atom-react";
import { hasSignedInAccount, MULTIPLE_ACCOUNTS_FAQ_URL } from "@maevis/client-runtime/new-provider";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { ProviderDriverKind } from "@maevis/contracts/providerInstance";
import { ExternalLinkIcon, InfoIcon } from "lucide-react";

import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { Alert, AlertDescription } from "../ui/alert";
import { InlineButton } from "../ui/button";
import { providerClients } from "./providerDriverMeta";

/** Shown while adding a Claude or Codex account when the environment already has one signed in. */
export function MultipleAccountsNote({
  environmentId,
  driver,
}: {
  readonly environmentId: EnvironmentId;
  readonly driver: ProviderDriverKind;
}) {
  const show = useAtomValue(providersIgnoringCheckedAtAtom(environmentId), (providers) =>
    hasSignedInAccount([{ providers }], driver),
  );
  if (!show) return null;
  return (
    <Alert variant="info" role="note">
      <InfoIcon aria-hidden />
      <AlertDescription>
        <p>
          We do not recommend managing multiple {providerClients.get(driver)?.label ?? driver}{" "}
          accounts in maevis.{" "}
          <InlineButton
            render={<a href={MULTIPLE_ACCOUNTS_FAQ_URL} target="_blank" rel="noreferrer" />}
          >
            More info
            <ExternalLinkIcon aria-hidden className="size-3" />
          </InlineButton>
        </p>
      </AlertDescription>
    </Alert>
  );
}
