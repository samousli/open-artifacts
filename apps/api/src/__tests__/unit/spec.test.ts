import { beforeEach, describe, expect, it, vi } from "vitest";

const compileCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock("@open-artifacts/constructor/lib/compile.mjs", async (importActual) => {
  const actual = await importActual<typeof import("@open-artifacts/constructor/lib/compile.mjs")>();
  return {
    ...actual,
    compileSpec: (...args: Parameters<typeof actual.compileSpec>) => {
      compileCalls.count++;
      return actual.compileSpec(...args);
    },
  };
});

import { renderArtifactHtml, isRestylable } from "../../services/render.js";
import { clearSpecCache, compileSpecContent, assertValidSpec, InvalidSpecError } from "../../services/spec.js";

const VALID = `title: Quarterly
blocks:
  - type: hero
    title: Hello spec
  - type: alert
    kind: info
    body: Rendered on the server
`;

describe("spec kind", () => {
  beforeEach(() => {
    clearSpecCache();
    compileCalls.count = 0;
  });

  it("compiles a YAML spec into constructor HTML", () => {
    const result = compileSpecContent(VALID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.html).toContain('name="oa-generator" content="constructor"');
    expect(result.html).toContain("Hello spec");
    expect(result.html).toContain("Rendered on the server");
  });

  it("accepts a JSON spec", () => {
    const result = compileSpecContent(JSON.stringify({ title: "J", blocks: [{ type: "hero", title: "From JSON" }] }));
    expect(result.ok && result.html).toContain("From JSON");
  });

  it("rejects a local file reference, naming the block", () => {
    const result = compileSpecContent("blocks:\n  - type: image\n    src: ./photo.png\n");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("Block #1 (image)");
    expect(result.errors[0]).toContain("./photo.png");
  });

  it("rejects markdown-file and a top-level source without file access", () => {
    expect(compileSpecContent("blocks:\n  - { type: markdown-file, path: notes.md }\n").ok).toBe(false);
    expect(compileSpecContent("source: notes.md\n").ok).toBe(false);
  });

  it("allows remote and /af/ images", () => {
    const result = compileSpecContent("blocks:\n  - { type: image, src: /af/abc/p.png }\n  - { type: image, src: 'https://example.com/p.png' }\n");
    expect(result.ok).toBe(true);
  });

  it("rejects nested YAML aliases quickly instead of expanding them", () => {
    const names = "abcdefghij";
    let bomb = `a: &a [${Array(10).fill('"x"').join(",")}]\n`;
    for (let i = 1; i < 9; i++) bomb += `${names[i]}: &${names[i]} [${Array(10).fill(`*${names[i - 1]}`).join(",")}]\n`;
    bomb += `title: t\nblocks:\n  - type: text-section\n    body: *i\n`;
    const started = performance.now();
    const result = compileSpecContent(bomb);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join()).toContain("nested YAML aliases");
  });

  it("still accepts a spec that reuses a value through a YAML alias", () => {
    const result = compileSpecContent(`note: &note Shared text\ntitle: t\nblocks:\n  - type: alert\n    kind: info\n    body: *note\n  - type: alert\n    kind: info\n    body: *note\n`);
    expect(result.ok).toBe(true);
  });

  it("rejects an unsupported specVersion and accepts version 1", () => {
    const v2 = compileSpecContent(`specVersion: 2\n${VALID}`);
    expect(v2.ok).toBe(false);
    if (!v2.ok) expect(v2.errors.join()).toContain("unsupported specVersion");
    expect(compileSpecContent(`specVersion: 1\n${VALID}`).ok).toBe(true);
  });

  it("reports unparseable text as an error", () => {
    expect(compileSpecContent("{ not json").ok).toBe(false);
    expect(compileSpecContent("blocks: [unclosed").ok).toBe(false);
  });

  it("assertValidSpec throws InvalidSpecError with the compiler's errors", () => {
    expect(() => assertValidSpec("specVersion: 9\nblocks: []")).toThrow(InvalidSpecError);
    expect(() => assertValidSpec(VALID)).not.toThrow();
  });

  it("compiles once per content: a second call is a cache hit", () => {
    const first = compileSpecContent(VALID);
    const second = compileSpecContent(VALID);
    expect(second).toEqual(first);
    expect(compileCalls.count).toBe(1);
    compileSpecContent(`${VALID}\n# changed\nsubtitle: x\n`);
    expect(compileCalls.count).toBe(2);
  });

  it("validating at publish primes the cache for the first view", () => {
    assertValidSpec(VALID);
    renderArtifactHtml("spec", VALID);
    expect(compileCalls.count).toBe(1);
  });

  it("renders with the viewer's theme injected at the end of <head>", () => {
    const out = renderArtifactHtml("spec", VALID, { theme: "ocean", width: "wide" });
    expect(out).toMatch(/<style id="oa-theme">[^<]*<\/style><\/head>/);
    expect(out).toContain("Hello spec");
  });

  it("shows the errors instead of throwing when stored content no longer compiles", () => {
    const out = renderArtifactHtml("spec", "specVersion: 3\nblocks: []");
    expect(out).toContain("unsupported specVersion");
  });

  it("is restylable for theme and width", () => {
    expect(isRestylable("spec", VALID)).toEqual({ theme: true, width: true });
  });
});

describe("compileSpecContent with datasets", () => {
  const text = JSON.stringify({ title: "d", blocks: [{ type: "kpi-row", items: { $dataset: "k", path: "rows" } }] });

  it("renders the dataset and keys the cache on it", () => {
    const a = compileSpecContent(text, { k: { rows: [{ label: "A", value: "first-value" }] } });
    const b = compileSpecContent(text, { k: { rows: [{ label: "A", value: "second-value" }] } });
    expect(a.ok && a.html).toContain("first-value");
    expect(b.ok && b.html).toContain("second-value");
  });

  it("names the block path of a reference that doesn't resolve", () => {
    expect(compileSpecContent(text, {})).toMatchObject({ ok: false, errors: [expect.stringContaining('/blocks/0/items: dataset "k" is not defined')] });
    expect(compileSpecContent(text, { k: {} })).toMatchObject({ ok: false, errors: [expect.stringContaining('has nothing at path "rows"')] });
  });
});
