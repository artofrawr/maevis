import { expect, it } from "vite-plus/test";

import { makeTunnelResponse } from "./tunnelResponse";

const answer = (parts: ReadonlyArray<string>, status = 200) =>
  makeTunnelResponse(
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      },
    }),
    { status, headers: [["content-type", "application/json"]], url: "https://m.machine.invalid/a" },
  );

it("joins a streamed body, and reads it once", async () => {
  const response = answer(['{"a":', '"é"}']);
  expect(response.bodyUsed).toBe(false);
  expect(await response.json()).toEqual({ a: "é" });
  expect(response.bodyUsed).toBe(true);
  await expect(response.text()).rejects.toThrow("already read");
});

it("gives a clone its own copy, and reports the status and address", async () => {
  const response = answer(["one", "two"], 404);
  const copy = response.clone();
  expect(await response.text()).toBe("onetwo");
  expect(await copy.text()).toBe("onetwo");
  expect(copy).toMatchObject({ ok: false, status: 404, url: "https://m.machine.invalid/a" });
  expect(copy.headers.get("content-type")).toBe("application/json");
});

it("reads an answer without a body as empty", async () => {
  const response = makeTunnelResponse(null, { status: 204, headers: [], url: "" });
  expect(response.body).toBeNull();
  expect(await response.text()).toBe("");
});
