import { describe, it } from "@effect/vitest";

import * as Story from "../testkit/story/Story.ts";

const { Auth } = Story;

describe("Spec: Authorization and DPoP Renewal", () => {
  it.effect("gives a server on this computer 3 s to answer and one behind a relay 10 s", () => {
    const local = Story.Host.define("env-auth-local", {
      label: "Local Auth Box",
      httpBaseUrl: "http://127.0.0.1:4010",
    });
    const relay = Story.Host.define("env-auth-relay", {
      label: "Relay Auth Box",
      httpBaseUrl: "https://auth-relay.machine.invalid",
    });

    return Story.make({ name: "auth-timeouts-by-address", hosts: [local, relay] })(
      Story.Host.setHttpSilent(local, true),
      Story.Host.setHttpSilent(relay, true),
      Auth.startAttempt(local, { as: "local", kind: "bearer" }),
      Auth.startAttempt(relay, { as: "relay", kind: "bearer" }),
      Story.advance("3100 millis"),
      Auth.expectAttempt("local", {
        failed: { tag: "ConnectionTransientError", reason: "timeout" },
      }),
      Auth.expectAttempt("relay", "pending"),
      Story.advance("7500 millis"),
      Auth.expectAttempt("relay", { failed: {} }),
    );
  });

  it.effect(
    "enforces checked-descriptor cache rules and blocks warm identity impersonation without fetching ws-ticket",
    () => {
      const box = Story.Host.define("env-auth-box", {
        label: "Auth Box",
        httpBaseUrl: "http://127.0.0.1:3790",
      });

      return Story.make({ name: "checked-descriptor-cache-and-pinning", hosts: [box] })(
        // Single-use cache hit (0 fetches), then next authorize re-reads (+1).
        Auth.rememberCounts(box),
        Auth.rememberCheckedDescriptor(box),
        Auth.authorize(box, { mode: "bearer" }),
        Auth.expectCounts(box, { descriptorFetchesDelta: 0 }),
        Auth.authorize(box, { mode: "bearer" }),
        Auth.expectCounts(box, { descriptorFetchesDelta: 1 }),

        // 6s TTL expiry drops cache (+1).
        Auth.rememberCheckedDescriptor(box),
        Story.advance("6100 millis"),
        Auth.authorize(box, { mode: "bearer" }),
        Auth.expectCounts(box, { descriptorFetchesDelta: 2 }),

        // Cached mismatch or Option.none() forces a fresh read instead of poisoning/blocking (+2).
        Auth.rememberCheckedDescriptor(box, { environmentId: "stale-cached-id" }),
        Auth.authorize(box, { mode: "bearer" }),
        Auth.expectCounts(box, { descriptorFetchesDelta: 3 }),
        Auth.rememberCheckedDescriptor(box, { none: true }),
        Auth.authorize(box, { mode: "bearer" }),
        Auth.expectCounts(box, { descriptorFetchesDelta: 4 }),

        // Warm identity change blocks with configuration without requesting ws-ticket.
        Auth.setIdentity(box, "impostor-env"),
        Auth.rememberCounts(box),
        Auth.authorize(box, {
          mode: "bearer",
          expectFailure: { tag: "ConnectionBlockedError", reason: "configuration" },
        }),
        Auth.expectCounts(box, { wsTicketFetchesDelta: 0 }),
        Auth.setIdentity(box, null),
      );
    },
  );

  it.effect(
    "renews expired direct DPoP tokens, preserves structured 401 failureCause/traceId, and retries session_expired once",
    () => {
      const box = Story.Host.define("env-auth-box", {
        label: "Auth Box",
        httpBaseUrl: "http://127.0.0.1:3790",
        dpopEnabled: true,
      });

      return Story.make({ name: "direct-dpop-renewal-and-401s", hosts: [box] })(
        Auth.seedDirectDpop(box, { accessToken: "expired-direct-token", expiresInMs: -1_000 }),
        Auth.authorize(box, {
          mode: "direct-dpop",
          expectHttpAuthTag: "Dpop",
          expectRenewedFrom: "expired-direct-token",
        }),
        Auth.rememberCounts(box),

        Auth.setHostFault(box, {
          wsTicket: {
            status: 401,
            dpopFailureReason: "key_mismatch",
            traceId: "trace-dpop_proof_rejected",
            once: true,
          },
        }),
        Auth.authorize(box, {
          mode: "direct-dpop",
          expectFailure: {
            tag: "ConnectionBlockedError",
            failureCause: "dpop_proof_rejected",
            traceId: "trace-dpop_proof_rejected",
          },
        }),

        Auth.setHostFault(box, {
          wsTicket: {
            status: 401,
            credentialFailureReason: "session_revoked",
            traceId: "trace-session_revoked",
            once: true,
          },
        }),
        Auth.authorize(box, {
          mode: "direct-dpop",
          expectFailure: {
            tag: "ConnectionBlockedError",
            failureCause: "session_revoked",
            traceId: "trace-session_revoked",
          },
        }),
        Auth.expectCounts(box, { tokenExchangesDelta: 0 }),

        Auth.setHostFault(box, {
          wsTicket: { status: 401, credentialFailureReason: "session_expired", once: true },
        }),
        Auth.authorize(box, { mode: "direct-dpop" }),
        Auth.expectCounts(box, { tokenExchangesDelta: 1 }),
      );
    },
  );

  it.effect(
    "preserves live WS across HTTP DPoP refresh and coalesces 6-way renewal despite initiator interruption",
    () => {
      const box = Story.Host.define("env-dpop-coalesce", {
        label: "Remote Box",
        httpBaseUrl: "http://127.0.0.1:4101",
        dpopEnabled: true,
      });

      return Story.make({
        name: "dpop-refresh-and-coalescing",
        hosts: [box],
      })(
        Story.Client.pair(box),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),

        // Live WS stays healthy (gen 1, 0 new sockets) when HTTP DPoP token expires and refreshes.
        Auth.seedDirectDpop(box, { accessToken: "expired-http-token", expiresInMs: -1_000 }),
        Auth.rememberCounts(box),
        Auth.fetchSessionState(box, { expectAuthenticated: true }),
        Auth.expectCounts(box, { tokenExchangesDelta: 1, socketsDelta: 0 }),
        Story.Client.expectConnected(box, { generation: 1 }),

        // Concurrent renewals share one exchange. An interrupted one is taken over by the next in line.
        Auth.seedDirectDpop(box, { accessToken: "expired-for-coalesce", expiresInMs: -1_000 }),
        Story.HttpAuth.setTokenExchange(box, { stall: true }),
        Auth.rememberCounts(box),
        Auth.startAttempt(box, { as: "coalesce", kind: "direct-dpop-http", count: 6 }),
        Story.HttpAuth.awaitRequest(box, "token"),
        Auth.interruptFirst("coalesce"),
        Story.HttpAuth.setTokenExchange(box, null),
        Auth.expectAttempt("coalesce", { sharedToken: { count: 5, saveAs: "coalesced" } }),
        Auth.expectCounts(box, { tokenExchangesDelta: 2 }),

        Auth.rememberCounts(box),
        Auth.authorize(box, {
          mode: "direct-dpop-http",
          rejectedAccessToken: "expired-for-coalesce",
          expectSameTokenAs: "coalesced",
        }),
        Auth.expectCounts(box, { tokenExchangesDelta: 0 }),
      );
    },
  );

  it.effect(
    "preserves live WS on failed HTTP DPoP refresh and recovers after a failed coalesced renewal",
    () => {
      const box = Story.Host.define("env-dpop-faults", {
        label: "Fault DPoP Box",
        httpBaseUrl: "http://127.0.0.1:4102",
        dpopEnabled: true,
      });

      return Story.make({
        name: "dpop-failure-isolation",
        hosts: [box],
      })(
        Story.Client.pair(box),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),

        // Failing HTTP DPoP refresh leaves live WS intact (gen 1, 0 new sockets).
        Auth.seedDirectDpop(box, { accessToken: "expired-token", expiresInMs: -1_000 }),
        Auth.rememberCounts(box),
        Auth.setHostFault(box, { tokenExchange: { networkError: true } }),
        Auth.fetchSessionState(box, { expectFailure: true }),
        Auth.expectCounts(box, { socketsDelta: 0 }),
        Story.Client.expectConnected(box, { generation: 1 }),

        // A failed renewal does not stick: the next one after recovery succeeds.
        Auth.rememberCounts(box),
        Auth.startAttempt(box, { as: "fail-batch", kind: "direct-dpop-http", count: 6 }),
        Auth.expectAttempt("fail-batch", { failed: {} }),
        Auth.setHostFault(box, { tokenExchange: null }),
        Auth.authorize(box, { mode: "direct-dpop-http", expectTruthyToken: true }),
      );
    },
  );

  it.effect(
    "runs proactive direct DPoP renewal and keeps retrying past expiry until host recovers",
    () => {
      const box = Story.Host.define("env-dpop-proactive-direct", {
        label: "Proactive Direct Box",
        httpBaseUrl: "http://127.0.0.1:4103",
        dpopEnabled: true,
      });
      const directRenewId = `direct-renew:${box.environmentId}`;

      return Story.make({ name: "proactive-direct-dpop-renewal", hosts: [box] })(
        Auth.seedDirectDpop(box, {
          connectionId: directRenewId,
          accessToken: "direct-expiring-token",
          expiresInMs: 90_000,
        }),
        Auth.rememberCounts(box),
        Auth.setHostFault(box, { tokenExchange: { networkError: true } }),
        Auth.startProactiveRenewal(box, { connectionId: directRenewId }),
        Story.advance("30 seconds"),
        Auth.expectCounts(box, { tokenExchangesGreaterThan: 0 }),
        Auth.rememberCounts(box),
        Story.advance("70 seconds"),
        Auth.expectCounts(box, { tokenExchangesGreaterThan: 0 }),
        Auth.setHostFault(box, { tokenExchange: null }),
        Story.advance("60 seconds"),
        Auth.expectDpopCache(box, {
          connectionId: directRenewId,
          directRenewedFrom: "direct-expiring-token",
        }),
      );
    },
  );
});
