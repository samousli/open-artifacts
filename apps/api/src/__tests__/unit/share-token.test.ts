import { describe, expect, it } from "vitest";
import { generateShareToken } from "../../services/crypto.js";

describe("generateShareToken", () => {
  it("starts with a slug of the title and ends in a random suffix", () => {
    expect(generateShareToken("Drone Bench: one workspace width")).toMatch(/^drone-bench-one-workspace-width-[0-9a-z]{10}$/);
  });

  it("drops accents and caps the slug length", () => {
    expect(generateShareToken("Café Résumé")).toMatch(/^cafe-resume-[0-9a-z]{10}$/);
    const long = generateShareToken("x".repeat(200));
    expect(long.length).toBeLessThanOrEqual(48 + 11);
  });

  it("falls back to the suffix alone when the title has no Latin letters or digits", () => {
    expect(generateShareToken("Основное")).toMatch(/^[0-9a-z]{10}$/);
    expect(generateShareToken()).toMatch(/^[0-9a-z]{10}$/);
  });

  it("gives two artifacts with the same title different tokens", () => {
    expect(generateShareToken("Report")).not.toBe(generateShareToken("Report"));
  });
});
