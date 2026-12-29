import * as PlatformNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { EnvironmentHttpApi } from "@maevis/contracts/environmentHttp";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Workflows from "./Workflows.ts";
import { WEBHOOK_MAX_BODY_BYTES } from "./webhookRoute.ts";
import * as WebhookRoute from "./webhookRoute.ts";

class WebhookTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.webhooks) {}

const makeWebhookRouteHarness = () =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const workflowDeliveries: Array<Parameters<Workflows.Workflows["Service"]["deliver"]>[0]> = [];
    const layerNode = Layer.mergeAll(
      NodeServices.layer,
      PlatformNodeCrypto.layer,
      PlatformNodeCrypto.layerSignature,
    );
    const layerWorkflows = Layer.succeed(
      Workflows.Workflows,
      Workflows.Workflows.of({
        ...Workflows.off,
        deliver: (delivery) =>
          Effect.sync(() => {
            workflowDeliveries.push(delivery);
            return delivery.token === "tok" ? Option.some({ runId: "run-1" }) : Option.none();
          }).pipe(
            Effect.filterOrFail(
              () => delivery.token !== "busy",
              () => new Workflows.WorkflowHookBusyError({ hook: "push" }),
            ),
          ),
      }),
    );

    const routes = HttpApiBuilder.layer(WebhookTestApi).pipe(
      Layer.provide(WebhookRoute.layer),
      Layer.provide(Layer.mergeAll(layerWorkflows, ManagedPolicy.layerTest())),
      Layer.provide(
        HttpPlatform.layer.pipe(
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(Etag.layerWeak),
        ),
      ),
      Layer.provide(layerNode),
      Layer.provideMerge(Layer.succeed(Clock.Clock, clock)),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return { handler, workflowDeliveries };
  });

const post = (
  path: string,
  body: string | Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) => new Request(`http://env.local${path}`, { method: "POST", body, headers });

describe("webhook route", () => {
  it.effect("a workflow's hook starts a run, and any other hook id is not found", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { handler, workflowDeliveries } = yield* makeWebhookRouteHarness();
        const send = (token: string) =>
          Effect.promise(() =>
            handler(
              post(`/api/hooks/wf-inbound.push/${token}?a=1`, "hello", { "X-Delivery": "d1" }),
            ),
          );
        const accepted = yield* send("tok");
        expect(accepted.status).toBe(202);
        expect(yield* Effect.promise(() => accepted.json())).toEqual({ runId: "run-1" });
        expect((yield* send("wrong")).status).toBe(404);
        const busy = yield* send("busy");
        expect([busy.status, busy.headers.get("retry-after")]).toEqual([429, "60"]);
        expect(yield* Effect.promise(() => busy.json())).toEqual({ error: "rate_limited" });
        const other = yield* Effect.promise(() => handler(post("/api/hooks/id/tok", "hello")));
        expect(other.status).toBe(404);
        expect(workflowDeliveries).toHaveLength(3);
        expect(workflowDeliveries[0]).toMatchObject({
          hookId: "wf-inbound.push",
          request: {
            method: "POST",
            query: "a=1",
            body: "hello",
            headers: { "x-delivery": "d1" },
          },
        });
      }),
    ),
  );

  it.effect("keeps a browser's session cookie out of the request a workflow reads", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { handler, workflowDeliveries } = yield* makeWebhookRouteHarness();
        const response = yield* Effect.promise(() =>
          handler(
            new Request("http://env.local/api/hooks/wf-a.id/tok", {
              headers: { Cookie: "maevis_session=session-secret", "x-github-event": "push" },
            }),
          ),
        );
        expect(response.status).toBe(202);
        expect(workflowDeliveries[0]?.request.headers).not.toHaveProperty("cookie");
        expect(workflowDeliveries[0]?.request.headers["x-github-event"]).toBe("push");
      }),
    ),
  );

  it.effect("rejects oversized bodies and malformed paths before reaching the service", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { handler, workflowDeliveries } = yield* makeWebhookRouteHarness();
        const big = new Uint8Array(WEBHOOK_MAX_BODY_BYTES + 1);
        expect(
          (yield* Effect.promise(() => handler(post("/api/hooks/wf-a.id/tok", big)))).status,
        ).toBe(413);
        expect(
          (yield* Effect.promise(() => handler(post("/api/hooks/wf-a.id", "{}")))).status,
        ).toBe(404);
        expect(
          (yield* Effect.promise(() => handler(post("/api/hooks/wf-a.id/tok/extra", "{}")))).status,
        ).toBe(404);
        expect(
          (yield* Effect.promise(() => handler(post("/api/hooks/%E0/tok", "{}")))).status,
        ).toBe(404);
        const chunked = new ReadableStream<Uint8Array>({
          start(controller) {
            for (let sent = 0; sent <= WEBHOOK_MAX_BODY_BYTES; sent += 64 * 1024) {
              controller.enqueue(new Uint8Array(64 * 1024));
            }
            controller.close();
          },
        });
        const streamed = yield* Effect.promise(() =>
          handler(
            new Request("http://env.local/api/hooks/wf-a.id/tok", {
              method: "POST",
              body: chunked,
              // Node's fetch needs duplex for streamed bodies.
              duplex: "half",
            }),
          ),
        );
        expect(streamed.status).toBe(413);
        expect(workflowDeliveries).toHaveLength(0);
      }),
    ),
  );
});
