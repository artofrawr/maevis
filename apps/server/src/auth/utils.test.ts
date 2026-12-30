import { describe, expect, it } from "vite-plus/test";

import {
  deriveAuthClientMetadata,
  isDirectRouteRequest,
  resolveSessionCookieName,
} from "./utils.ts";

describe("deriveAuthClientMetadata", () => {
  it("records the peer address, not a forwarded one", () => {
    const metadata = deriveAuthClientMetadata({
      request: {
        headers: { "x-forwarded-for": "203.0.113.7" },
        source: { remoteAddress: "127.0.0.1" },
      } as never,
    });
    expect(metadata.ipAddress).toBe("127.0.0.1");
  });
});

describe("isDirectRouteRequest", () => {
  it.each([
    { route: "this machine", peer: "127.0.0.1", headers: {}, direct: true },
    {
      route: "a tunnel that hides the client address",
      peer: "127.0.0.1",
      headers: { "cf-ray": "8f1-SJC" },
      direct: false,
    },
    {
      route: "a local reverse proxy",
      peer: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.7" },
      direct: false,
    },
    {
      route: "a local proxy that only sets Forwarded",
      peer: "127.0.0.1",
      headers: { forwarded: "for=203.0.113.7" },
      direct: false,
    },
  ])("$route is direct: $direct", ({ peer, headers, direct }) => {
    const request = { headers, source: { remoteAddress: peer } } as never;
    expect(isDirectRouteRequest(request)).toBe(direct);
  });
});

describe("session cookie isolation", () => {
  it("isolates loopback web servers by port and server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      instanceKey: "/tmp/maevis-agent-one",
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      instanceKey: "/tmp/maevis-agent-two",
    });

    expect(first).toMatch(/^maevis_session_5775_[a-f0-9]{12}$/);
    expect(second).toMatch(/^maevis_session_5775_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });
});
