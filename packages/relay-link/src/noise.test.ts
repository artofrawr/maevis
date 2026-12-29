import { expect, it } from "vite-plus/test";

import { Initiator, prologue, Responder } from "./noise.ts";
import vectors from "./noise.vectors.json" with { type: "json" };

const hex = (value: string) => new Uint8Array(Buffer.from(value, "hex"));
const toHex = (value: Uint8Array) => Buffer.from(value).toString("hex");

it("matches the vectors made with flynn/noise", () => {
  const bound = new TextEncoder().encode(vectors.prologue);
  const initiator = new Initiator({
    staticPriv: hex(vectors.init_static),
    remoteStatic: hex(vectors.resp_public),
    prologue: bound,
    ephemeralPriv: hex(vectors.init_ephemeral),
  });
  const responder = new Responder({
    staticPriv: hex(vectors.resp_static),
    prologue: bound,
    ephemeralPriv: hex(vectors.resp_ephemeral),
  });
  const first = initiator.writeMessage1();
  expect(toHex(first)).toBe(vectors.msg1);
  responder.readMessage1(first);
  expect(toHex(responder.remoteStatic!)).toBe(vectors.init_public);
  const { msg, session: right } = responder.writeMessage2();
  expect(toHex(msg)).toBe(vectors.msg2);
  const { session: left } = initiator.readMessage2(msg);
  for (const { from, type, body, ciphertext } of vectors.transport) {
    const plaintext = Uint8Array.of(type, ...hex(body));
    const [sender, receiver] = from === "init" ? [left, right] : [right, left];
    const sealed = sender.seal(plaintext);
    expect(toHex(sealed)).toBe(ciphertext);
    expect(receiver.open(sealed)).toEqual(plaintext);
  }
});

it("refuses another machine's id, a changed message and a replay", () => {
  const staticPriv = hex(vectors.resp_static);
  const start = () =>
    new Initiator({
      staticPriv: hex(vectors.init_static),
      remoteStatic: hex(vectors.resp_public),
      prologue: prologue("a"),
    });
  const message = start().writeMessage1();
  expect(() =>
    new Responder({ staticPriv, prologue: prologue("b") }).readMessage1(message),
  ).toThrow();
  const changed = message.slice();
  changed[changed.length - 1]! ^= 1;
  expect(() =>
    new Responder({ staticPriv, prologue: prologue("a") }).readMessage1(changed),
  ).toThrow();

  const initiator = start();
  const responder = new Responder({ staticPriv, prologue: prologue("a") });
  responder.readMessage1(initiator.writeMessage1());
  const { msg, session: right } = responder.writeMessage2();
  const { session: left } = initiator.readMessage2(msg);
  const sealed = left.seal(Uint8Array.of(1, 2, 3));
  right.open(sealed);
  expect(() => right.open(sealed)).toThrow();
});
