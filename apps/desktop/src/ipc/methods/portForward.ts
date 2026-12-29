import {
  DesktopPortForwardInputSchema,
  DesktopPortForwardSchema,
  DesktopPreviewTunnelAccessResolutionInputSchema,
  DesktopSharesLoopbackInputSchema,
} from "@maevis/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as LoopbackTunnel from "../../portForward/LoopbackTunnel.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const installPortForwardEvents = Effect.fn("desktop.ipc.portForward.installEvents")(
  function* () {
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    yield* tunnel.subscribeForwards((forwards) =>
      electronWindow.sendAll(IpcChannels.PORT_FORWARD_CHANGE_CHANNEL, forwards),
    );
  },
);

export const resolveTunnelAccess = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_TUNNEL_ACCESS_RESOLVE_CHANNEL,
  payload: DesktopPreviewTunnelAccessResolutionInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.portForward.resolveTunnelAccess")(function* (input) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    yield* tunnel.resolveAccess(input);
  }),
});

export const forwardPort = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_START_CHANNEL,
  payload: DesktopPortForwardInputSchema,
  result: DesktopPortForwardSchema,
  handler: Effect.fn("desktop.ipc.portForward.forwardPort")(function* (input) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    return yield* tunnel.forward(input);
  }),
});

export const stopPortForward = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_STOP_CHANNEL,
  payload: DesktopPortForwardInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.portForward.stopPortForward")(function* (input) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    yield* tunnel.stopForward(input);
  }),
});

export const listPortForwards = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_LIST_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopPortForwardSchema),
  handler: Effect.fn("desktop.ipc.portForward.listPortForwards")(function* () {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    return yield* tunnel.forwards;
  }),
});

export const sharesLoopback = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_SHARES_LOOPBACK_CHANNEL,
  payload: DesktopSharesLoopbackInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.portForward.sharesLoopback")(function* ({ environmentId }) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    return yield* tunnel.sharesLoopback(environmentId);
  }),
});
