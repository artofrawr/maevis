/**
 * managedLimits - what `limits.clients` and `limits.connect` in the managed policy allow, and the
 * one error every refusal uses so each transport can show the administrator's organization.
 *
 * @module managedLimits
 */
import type { ServerAuthPolicy } from "@maevis/contracts/auth";
import type { ManagedPolicyClient, ManagedPolicyDocument } from "@maevis/contracts/managedPolicy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type PolicyDocument = { readonly document: ManagedPolicyDocument | undefined };

export class ManagedPolicyRefusedError extends Schema.TaggedError<ManagedPolicyRefusedError>()(
  "ManagedPolicyRefusedError",
  {
    organization: Schema.String,
    /** What the policy does not allow, for example "maevis Relay". */
    action: Schema.String,
    /** What that means for this request, for example "so this machine cannot join a relay". */
    detail: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return `${this.organization}'s policy does not allow ${this.action}${
      this.detail === undefined ? "" : `, ${this.detail}`
    }.`;
  }
}

const AUTH_POLICY_ACTION: Record<ServerAuthPolicy, string> = {
  "desktop-managed-local": "the desktop app",
  "loopback-browser": "browsers on this machine",
  "remote-reachable": "remote clients",
  "unsafe-no-auth": "running without authentication",
};

const allowsClient = (policy: PolicyDocument, client: ManagedPolicyClient) =>
  policy.document?.limits?.clients?.includes(client) ?? true;

/** Whether the server may run with `authPolicy`. Any policy file rules out `unsafe-no-auth`. */
export function allowsAuthPolicy(policy: PolicyDocument, authPolicy: ServerAuthPolicy): boolean {
  switch (authPolicy) {
    case "unsafe-no-auth":
      return policy.document === undefined;
    case "desktop-managed-local":
      return allowsClient(policy, "desktop");
    case "remote-reachable":
      return allowsClient(policy, "remote");
    case "loopback-browser":
      // Remote clients reach this server through the relay, so allowing only those must not stop it.
      return allowsClient(policy, "local-browser") || allowsClient(policy, "remote");
  }
}

/** Whether anything off this machine may pair, through a relay or a minted link. */
export const allowsRemoteClients = (policy: PolicyDocument) =>
  allowsAuthPolicy(policy, "remote-reachable");

/** maevis Relay is a way for remote clients in, so a policy without `remote` turns it off too. */
export const allowsConnect = (policy: PolicyDocument) =>
  policy.document?.limits?.connect !== false && allowsRemoteClients(policy);

const refuse = (policy: PolicyDocument, action: string, detail?: string) =>
  new ManagedPolicyRefusedError({
    organization: policy.document?.organization ?? "Your organization",
    action,
    ...(detail === undefined ? {} : { detail }),
  });

export const refuseRemoteClients = (policy: PolicyDocument, detail?: string) =>
  refuse(policy, AUTH_POLICY_ACTION["remote-reachable"], detail);

/** Fails when the server would accept only clients the policy leaves out. Runs before it binds. */
export const checkServerClients = (
  policy: PolicyDocument,
  authPolicy: ServerAuthPolicy,
): Effect.Effect<void, ManagedPolicyRefusedError> =>
  allowsAuthPolicy(policy, authPolicy)
    ? Effect.void
    : Effect.fail(refuse(policy, AUTH_POLICY_ACTION[authPolicy]));
