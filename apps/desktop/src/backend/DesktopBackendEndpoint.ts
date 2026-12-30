import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

interface BackendEndpoint {
  readonly port: number;
  readonly httpBaseUrl: URL;
}

const loopbackEndpoint = (port: number): BackendEndpoint => ({
  port,
  httpBaseUrl: new URL(`http://127.0.0.1:${port}`),
});

/** Where the primary local backend listens: this computer's loopback, on the port startup chose. */
export class DesktopBackendEndpoint extends Context.Service<
  DesktopBackendEndpoint,
  {
    readonly current: Effect.Effect<BackendEndpoint>;
    readonly setPort: (port: number) => Effect.Effect<BackendEndpoint>;
  }
>()("@maevis/desktop/backend/DesktopBackendEndpoint") {}

const makeWithPort = Effect.fn("desktop.backendEndpoint.make")(function* (initialPort: number) {
  const endpoint = yield* Ref.make(loopbackEndpoint(initialPort));
  return DesktopBackendEndpoint.of({
    current: Ref.get(endpoint),
    setPort: Effect.fn("desktop.backendEndpoint.setPort")((port) =>
      Ref.updateAndGet(endpoint, () => loopbackEndpoint(port)),
    ),
  });
});

export const layer = Layer.effect(DesktopBackendEndpoint, makeWithPort(0));

export const layerTest = (port: number) => Layer.effect(DesktopBackendEndpoint, makeWithPort(port));
