import { buildPairingLink } from "@maevis/relay-link";
import { expect, it } from "vite-plus/test";

import { extractPairingUrlFromQrPayload } from "./pairing";

const link = buildPairingLink({
  relayUrl: "https://relay.example.com",
  machineId: "0123456789abcdef0123456789abcdef",
  machineKey: btoa("k".repeat(32)),
  machineName: "mac mini",
  invite: "invite-code",
  secret: "secret-code",
});

it.each(["maevis", "maevis-dev", "maevis-preview", "maevisnitro", "maevisnitro-dev"])(
  "unwraps a relay link carried by a %s:// deep link",
  (scheme) => {
    expect(
      extractPairingUrlFromQrPayload(`${scheme}://pair?pairingUrl=${encodeURIComponent(link)}`),
    ).toBe(link);
  },
);
