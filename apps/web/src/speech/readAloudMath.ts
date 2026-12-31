import { markdownMathRanges } from "@maevis/shared/markdownMath";
import { speakTex, type SpeakMath } from "@maevis/shared/read-aloud";
import { getClientSettings } from "../hooks/useSettings";

// Speech Rule Engine's rules, bundled as lazy chunks so the engine never fetches them from its CDN.
const RULES: Record<string, () => Promise<{ default: string }>> = {
  base: () => import("speech-rule-engine/lib/mathmaps/base.json?raw"),
  en: () => import("speech-rule-engine/lib/mathmaps/en.json?raw"),
};

let engine: Promise<typeof import("speech-rule-engine/mjs/common/system.js")> | null = null;

function loadEngine() {
  if (!engine) {
    const current = (engine = (async () => {
      // Importing system starts rule loading immediately, so install the bundled loader first.
      const { Engine } = await import("speech-rule-engine/mjs/common/engine.js");
      Engine.getInstance().setCustomLoader(async (name: string) => {
        const load = Object.hasOwn(RULES, name) ? RULES[name] : undefined;
        if (!load) throw new Error(`No math speech rules for ${name}.`);
        return (await load()).default;
      });
      const sre = await import("speech-rule-engine/mjs/common/system.js");
      await sre.setupEngine({ locale: "en", domain: "clearspeak", modality: "speech" });
      await sre.engineReady();
      return sre;
    })());
    current.catch(() => {
      if (engine === current) engine = null;
    });
  }
  return engine;
}

/**
 * Words for the reply's formulas, the way screen readers say them (ClearSpeak), when replies
 * render math. Without math rendering, the reply shows TeX, so that is what is read. Replies
 * without formulas get an answer at once.
 */
export function prepareReadAloudMath(markdown: string): Promise<SpeakMath> | undefined {
  if (!getClientSettings().mathRenderingEnabled) return undefined;
  const formulas = markdownMathRanges(markdown);
  return formulas.length ? speakFormulas(formulas) : undefined;
}

async function speakFormulas(
  formulas: ReadonlyArray<{ readonly tex: string; readonly display: boolean }>,
): Promise<SpeakMath> {
  const [sre, katex] = await Promise.all([loadEngine(), import("katex")]);
  const spoken = new Map<string, string | undefined>();
  for (const { tex, display } of formulas)
    if (!spoken.has(tex)) spoken.set(tex, speakTex(katex.default, sre.toSpeech, tex, display));
  // A formula KaTeX cannot parse is read as its source.
  return (tex: string) => spoken.get(tex);
}
