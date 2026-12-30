import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type * as ServerSecretStore from "../auth/ServerSecretStore.ts";

export const HOST_STATE_SECRET = "machine-relay";

const HostStateJson = Schema.fromJsonString(
  Schema.Struct({
    v: Schema.Literal(1),
    relayUrl: Schema.String,
    token: Schema.String,
    machineId: Schema.String,
    machineName: Schema.String,
    key: Schema.String,
    paired: Schema.Array(
      Schema.Struct({ key: Schema.String, signKey: Schema.String, name: Schema.String }),
    ),
    entries: Schema.Array(Schema.Struct({ body: Schema.String, sig: Schema.String })),
  }),
);
const decode = Schema.decodeEffect(HostStateJson);

/** This machine's place on its relay, as stored; none when it is on no relay. */
export const readHostState = (secrets: ServerSecretStore.ServerSecretStore["Service"]) =>
  secrets.get(HOST_STATE_SECRET).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (stored) => decode(new TextDecoder().decode(stored)).pipe(Effect.asSome),
      }),
    ),
  );
