import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";

import * as MathSpeech from "./MathSpeech.ts";

it.effect("reads formulas as words and leaves unparsable ones as TeX", () =>
  Effect.gen(function* () {
    const math = yield* MathSpeech.MathSpeech;
    expect(
      yield* math.speak([
        { tex: "E = mc^2", display: true },
        { tex: "\\frac{", display: false },
      ]),
    ).toEqual(["E equals m c squared", null]);
  }).pipe(Effect.provide(MathSpeech.layer)),
);
