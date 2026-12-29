import * as Socket from "effect/socket/Socket";

/** The platform's own socket, for reaching a relay. */
export const directWebSocket = globalThis.WebSocket;

export const layer = Socket.layerWebSocketConstructorGlobal;
