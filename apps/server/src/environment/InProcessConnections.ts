// oxlint-disable effecttsgo/node-builtin-import -- Node's HTTP server accepts any duplex stream as a connection; Effect has no equivalent.
import type * as NodeHttp from "node:http";
import * as NodeStream from "node:stream";

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

const inProcess = new WeakSet<object>();

/** Whether this server opened the connection itself, for a device behind the relay. */
export const isInProcessConnection = (socket: object): boolean => inProcess.has(socket);

/**
 * Connects to this server's HTTP stack without a network. Such a connection has no address, so
 * nothing that trusts loopback or private addresses trusts it.
 */
export class InProcessConnections extends Context.Service<
  InProcessConnections,
  { readonly connect: () => NodeStream.Duplex }
>()("maevis/environment/InProcessConnections") {}

export const connectTo = (server: NodeHttp.Server): NodeStream.Duplex => {
  const [client, accepted] = NodeStream.duplexPair();
  inProcess.add(accepted);
  server.emit("connection", accepted);
  return client;
};

export const layer = (server: () => NodeHttp.Server) =>
  Layer.succeed(InProcessConnections, { connect: () => connectTo(server()) });
