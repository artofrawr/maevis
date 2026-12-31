import type { DpopFailureReason, EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { EnvironmentAuthInvalidError } from "@maevis/contracts/environmentHttp";
import type { RemoteEnvironmentAuthError } from "../authorization/remote.ts";
import {
  ConnectionBlockedError,
  type ConnectionAttemptError,
  ConnectionTransientError,
} from "./model.ts";

export function profileMissingError(connectionId: string): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "configuration",
    detail: `Connection profile ${connectionId} is unavailable.`,
    hop: "device",
  });
}

export function credentialMissingError(connectionId: string): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "authentication",
    detail: `Connection credential ${connectionId} is unavailable.`,
    hop: "device",
  });
}

export function environmentMismatchError(input: {
  readonly expected: EnvironmentId;
  readonly actual: EnvironmentId;
}): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "configuration",
    detail: `This address now runs a different maevis install (${input.actual}, not ${input.expected}). Remove this connection and add it again.`,
  });
}

const DPOP_CLOCK_HINT =
  "Hint: Check that automatic date and time is enabled on both devices, then try again.";

/** Older servers omit the DPoP category, but newer servers can also omit it for
 * a credential failure that happens after proof verification. */
const DPOP_UNKNOWN_HINT =
  "Hint: Try again. If it still fails, clock skew may be the cause; check that automatic date and time is enabled on both devices.";

const DPOP_RETRY_HINT = "Hint: Try again. If the problem continues, copy the trace ID.";

function dpopFailureHint(reason: DpopFailureReason | undefined): string {
  if (reason === "time_window") return DPOP_CLOCK_HINT;
  if (reason === undefined) return DPOP_UNKNOWN_HINT;
  return DPOP_RETRY_HINT;
}

function dpopFailureText(message: string, reason: DpopFailureReason | undefined): string {
  return `${message} ${dpopFailureHint(reason)}`;
}

function mapEnvironmentAuthInvalidError(
  error: EnvironmentAuthInvalidError,
  dpop: boolean,
): ConnectionBlockedError {
  if (error.reason === "missing_credential") {
    return new ConnectionBlockedError({
      reason: "authentication",
      detail: "The environment did not receive credentials for this request.",
      traceId: error.traceId,
      hop: "server",
      failureCause: "missing_credential",
    });
  }
  if (error.credentialFailureReason === "session_expired") {
    return new ConnectionBlockedError({
      reason: "authentication",
      detail: "The environment session has expired.",
      traceId: error.traceId,
      hop: "server",
      failureCause: "session_expired",
    });
  }
  if (error.credentialFailureReason === "session_revoked") {
    return new ConnectionBlockedError({
      reason: "authentication",
      detail: "The environment session was revoked.",
      traceId: error.traceId,
      hop: "server",
      failureCause: "session_revoked",
    });
  }
  const failureCause =
    error.dpopFailureReason === "time_window"
      ? ("clock_skew" as const)
      : error.dpopFailureReason !== undefined
        ? ("dpop_proof_rejected" as const)
        : undefined;
  return new ConnectionBlockedError({
    reason: "authentication",
    detail:
      dpop || error.dpopFailureReason !== undefined
        ? dpopFailureText("The environment credential is invalid.", error.dpopFailureReason)
        : "The environment credential is invalid.",
    traceId: error.traceId,
    hop: "server",
    ...(failureCause === undefined ? {} : { failureCause }),
  });
}

export function mapRemoteEnvironmentError(
  error: RemoteEnvironmentAuthError,
): ConnectionAttemptError {
  switch (error._tag) {
    case "EnvironmentAuthInvalidError":
      return mapEnvironmentAuthInvalidError(error, false);
    case "EnvironmentScopeRequiredError":
    case "EnvironmentOperationForbiddenError":
      return new ConnectionBlockedError({
        reason: "permission",
        detail: "The environment credential does not grant the required access.",
        traceId: error.traceId,
        hop: "server",
      });
    case "EnvironmentRequestInvalidError":
      return new ConnectionBlockedError({
        reason: "configuration",
        detail: "The environment rejected the authentication request.",
        traceId: error.traceId,
        hop: "server",
      });
    case "EnvironmentResourceNotFoundError":
      return new ConnectionBlockedError({
        reason: "configuration",
        detail: "The environment endpoint could not be found.",
        traceId: error.traceId,
        hop: "server",
      });
    case "RemoteEnvironmentAuthTimeoutError":
      return new ConnectionTransientError({
        reason: "timeout",
        detail: error.message,
        hop: "server",
      });
    case "RemoteEnvironmentAuthFetchError":
      return new ConnectionTransientError({
        reason: "network",
        detail: error.message,
        hop: "server",
      });
    case "EnvironmentInternalError":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: "The environment could not authorize the connection.",
        traceId: error.traceId,
        hop: "server",
        failureCause: "server_error",
        httpStatus: 500,
      });
    case "RemoteEnvironmentAuthInvalidJsonError":
    case "RemoteEnvironmentAuthUndeclaredStatusError":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: error.message,
        hop: "server",
      });
  }
}

/**
 * An older environment server reports a DPoP clock failure as the same generic
 * invalid-credential response as other failures, so keep the compatibility hint
 * cautious when the server omits the category.
 */
export function mapRemoteDpopEnvironmentError(
  error: RemoteEnvironmentAuthError,
): ConnectionAttemptError {
  if (error._tag === "EnvironmentAuthInvalidError") {
    return mapEnvironmentAuthInvalidError(error, true);
  }
  return mapRemoteEnvironmentError(error);
}
