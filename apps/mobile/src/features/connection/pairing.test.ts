import { buildPairingLink, readPairingLink } from "@maevis/relay-link";
import { resolveRemotePairingTarget } from "@maevis/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import { buildPairingUrl, extractPairingUrlFromQrPayload, parsePairingUrl } from "./pairing";

describe("buildPairingUrl", () => {
  it("uses HTTP for a schemeless IP address", () => {
    expect(buildPairingUrl("192.168.1.100:3773", "pairing-token")).toBe(
      "http://192.168.1.100:3773/#token=pairing-token",
    );
  });

  it("keeps HTTPS as the default for a schemeless hostname", () => {
    expect(buildPairingUrl("remote.example.com", "pairing-token")).toBe(
      "https://remote.example.com/#token=pairing-token",
    );
  });

  it("pairs with the address's own origin when the address carries a query", () => {
    const pairingUrl = buildPairingUrl(
      "https://remote.example.com/?host=https%3A%2F%2Fother.example.com",
      "pairing-token",
    );

    expect(pairingUrl).toBe("https://remote.example.com/#token=pairing-token");
    expect(resolveRemotePairingTarget({ pairingUrl })).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });
});

describe("extractPairingUrlFromQrPayload", () => {
  it.each(["maevis", "maevis-dev", "maevis-preview", "maevisnitro", "maevisnitro-dev"])(
    "unwraps %s:// deep links that carry an encoded pairing url",
    (scheme) => {
      expect(
        extractPairingUrlFromQrPayload(
          `${scheme}://pair?pairingUrl=https%3A%2F%2Fremote.example.com%2Fpair%23token%3Dpairing-token`,
        ),
      ).toBe("https://remote.example.com/pair#token=pairing-token");
    },
  );
});

describe("relay pairing links", () => {
  const link = buildPairingLink({
    relayUrl: "https://relay.example.com",
    machineId: "0123456789abcdef0123456789abcdef",
    machineKey: btoa("k".repeat(32)),
    machineName: "mac mini",
    invite: "invite-code",
    secret: "secret-code",
  });

  it.each([link, `maevis://pair?pairingUrl=${encodeURIComponent(link)}`])(
    "survive the form's address and code fields: %s",
    (value) => {
      const { host, code } = parsePairingUrl(value);
      expect(code).toBe("");
      expect(readPairingLink(buildPairingUrl(host, "left over"))).toEqual(readPairingLink(link));
    },
  );
});
