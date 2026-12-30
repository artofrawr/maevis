import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";

import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as ServerConfig from "./config.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as ManagedPolicy from "./policy/ManagedPolicy.ts";
import * as ServerSettings from "./serverSettings.ts";
import { headlessServeOutput } from "./startupAccess.ts";

describe("headlessServeOutput", () => {
  const layerHttpServer = Layer.succeed(
    HttpServer.HttpServer,
    HttpServer.make({
      address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 3773),
      serve: () => Effect.void,
    }),
  );

  const layerHeadlessServe = (options?: {
    readonly onCredentialIssued?: (credential: string) => void;
  }) => {
    const layerConfig = ServerConfig.layerTest(process.cwd(), {
      prefix: "maevis-startup-access-test-",
    }).pipe(Layer.provide(NodeServices.layer));
    const layerAuth = Layer.effect(
      EnvironmentAuth.EnvironmentAuth,
      Effect.map(EnvironmentAuth.EnvironmentAuth, (real) =>
        EnvironmentAuth.EnvironmentAuth.of({
          ...real,
          issueStartupPairingCredential: () =>
            real.issueStartupPairingCredential().pipe(
              Effect.tap((issued) =>
                Effect.sync(() => {
                  options?.onCredentialIssued?.(issued.credential);
                }),
              ),
            ),
        }),
      ),
    ).pipe(
      Layer.provide(EnvironmentAuth.layer),
      Layer.provide(ManagedPolicy.layerTest()),
      Layer.provide(ServerSettings.layerTest()),
      Layer.provide(Sqlite.layerMemory),
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(ServerEnvironment.layerIdentity),
      Layer.provideMerge(layerConfig),
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    return Layer.mergeAll(layerAuth, layerHttpServer, NodeServices.layer);
  };

  const output = (serviceManaged: boolean) => {
    const issuedCredentials: Array<string> = [];
    return headlessServeOutput({ serviceManaged }).pipe(
      Effect.map((text) => ({ text, issuedCredentials })),
      Effect.provide(
        layerHeadlessServe({
          onCredentialIssued: (credential) => void issuedCredentials.push(credential),
        }),
      ),
    );
  };

  it.effect("gives a server run in a terminal a sign-in link for this computer", () =>
    Effect.gen(function* () {
      const { text, issuedCredentials } = yield* output(false);
      expect(issuedCredentials).toHaveLength(1);
      const link = new URL(/^Open on this computer: (\S+)$/m.exec(text)![1]!);
      expect(link.origin).toBe("http://127.0.0.1:3773");
      expect(link.pathname).toBe("/pair");
      expect(new URLSearchParams(link.hash.slice(1)).get("token")).toBe(issuedCredentials[0]);
      expect(text).toContain("run `maevis up` on this computer");
    }),
  );

  it.effect("keeps credentials out of the background service's log", () =>
    Effect.gen(function* () {
      const { text, issuedCredentials } = yield* output(true);
      expect(issuedCredentials).toEqual([]);
      expect(text).toContain("Address: http://127.0.0.1:3773");
      expect(text).not.toContain("oken");
    }),
  );
});
