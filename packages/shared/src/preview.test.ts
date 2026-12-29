import { describe, expect, it } from "vite-plus/test";

import { normalizePreviewUrl, PreviewUrlNormalizationError } from "./preview.ts";

describe("normalizePreviewUrl", () => {
  it.each([
    ["127.0.0.2:3000/path", "http://127.0.0.2:3000/path"],
    ["127.0.0.2.example.com:3000", "https://127.0.0.2.example.com:3000/"],
    ["app.localhost:5173", "http://app.localhost:5173/"],
  ])("infers the scheme for loopback-looking %s", (input, expected) => {
    expect(normalizePreviewUrl(input)).toBe(expected);
  });

  it.each([["0.0.0.0?debug=1", "http://0.0.0.0/?debug=1"]])(
    "infers http for wildcard address %s",
    (input, expected) => {
      expect(normalizePreviewUrl(input)).toBe(expected);
    },
  );

  it("rejects unparseable input without retaining credentials or tokens", () => {
    const rawUrl = "https://user:password@example.com:bad/path?access_token=secret#fragment";
    try {
      normalizePreviewUrl(rawUrl);
      expect.unreachable("expected URL normalization to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(PreviewUrlNormalizationError);
      expect(error).toMatchObject({
        inputLength: rawUrl.length,
        reason: "parse",
        protocol: "https:",
      });
      expect(error).not.toHaveProperty("rawUrl");
      expect((error as PreviewUrlNormalizationError).cause).toBeInstanceOf(Error);
      expect((error as PreviewUrlNormalizationError).message).not.toContain(
        ((error as PreviewUrlNormalizationError).cause as Error).message,
      );
      expect((error as PreviewUrlNormalizationError).message).not.toMatch(
        /user|password|access_token|secret|fragment/,
      );
    }
  });

  it("reports explicit non-web schemes instead of reading them as a host", () => {
    for (const [rawUrl, protocol] of [
      ["about:blank", "about:"],
      ["mailto:alice@example.com", "mailto:"],
      ["javascript:alert(1)", "javascript:"],
    ] as const) {
      expect(() => normalizePreviewUrl(rawUrl)).toThrow(
        expect.objectContaining({ reason: "unsupported-protocol", protocol }),
      );
    }
    expect(normalizePreviewUrl("localhost:3000")).toBe("http://localhost:3000/");
    expect(normalizePreviewUrl("devbox:8080")).toBe("https://devbox:8080/");
  });
});
