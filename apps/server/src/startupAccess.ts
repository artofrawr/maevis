import { QrCode } from "@maevis/shared/qrCode";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";

import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerConfig from "./config.ts";

const buildPairingUrl = (connectionString: string, token: string): string => {
  const url = new URL(connectionString);
  url.pathname = "/pair";
  url.searchParams.delete("token");
  url.hash = new URLSearchParams([["token", token]]).toString();
  return url.toString();
};

export const renderTerminalQrCode = (value: string, margin = 2): string => {
  const qrCode = QrCode.encodeText(value, QrCode.Ecc.MEDIUM);
  const rows: Array<string> = [];
  const isDark = (x: number, y: number): boolean =>
    x >= 0 && x < qrCode.size && y >= 0 && y < qrCode.size && qrCode.getModule(x, y);

  for (let y = -margin; y < qrCode.size + margin; y += 2) {
    let row = "";

    for (let x = -margin; x < qrCode.size + margin; x += 1) {
      const topDark = isDark(x, y);
      const bottomDark = isDark(x, y + 1);

      row += topDark ? (bottomDark ? "█" : "▀") : bottomDark ? "▄" : " ";
    }

    rows.push(row);
  }

  return rows.join("\n");
};

/**
 * What `maevis serve` prints once it is ready. A terminal gets a sign-in link for this computer; the
 * background service's output is its log file, so it gets the address without a credential.
 */
export const headlessServeOutput = Effect.fn("headlessServeOutput")(function* (options: {
  readonly serviceManaged: boolean;
}) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const { address } = yield* HttpServer.HttpServer;
  const origin = ServerConfig.resolveLocalOrigin(
    typeof address !== "string" && "port" in address ? address.port : serverConfig.port,
  );
  const otherDevices = "To use it from your other devices, run `maevis up` on this computer.";
  if (options.serviceManaged) {
    return ["maevis server is ready.", `Address: ${origin}`, otherDevices, ""].join("\n");
  }
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const { credential } = yield* serverAuth.issueStartupPairingCredential();
  return [
    "maevis server is ready.",
    `Address: ${origin}`,
    `Open on this computer: ${buildPairingUrl(origin, credential)}`,
    "",
    otherDevices,
    "",
  ].join("\n");
});
