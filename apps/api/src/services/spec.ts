import { createRequire } from "node:module";
import path from "node:path";
import * as yaml from "js-yaml";
import { marked } from "marked";
import { computeContentHash } from "@open-artifacts/shared";
import { compileSpec, parseSpecText, type CompileResult, type Deps } from "@open-artifacts/constructor/lib/compile.mjs";
import { loadAssets } from "@open-artifacts/constructor/lib/assets.mjs";
import { vendorUrls } from "../routes/vendor.js";

// Read once at startup; compiling a spec never touches the disk or the network.
const constructorDir = path.dirname(createRequire(import.meta.url).resolve("@open-artifacts/constructor/package.json"));
const assets = loadAssets(constructorDir);
const deps: Deps = { yaml, marked };

export class InvalidSpecError extends Error {
  constructor(public readonly errors: string[]) {
    super(`Invalid spec: ${errors.join("; ")}`);
  }
}

export type SpecCompilation = { ok: true; html: string } | { ok: false; errors: string[] };

const CACHE_LIMIT = 200;
const cache = new Map<string, string>();

/** A spec page's datasets by name, as `{ $dataset: name }` references in its blocks see them. */
export type Datasets = Record<string, unknown>;

function compile(content: string, datasets: Datasets): CompileResult | { ok: false; errors: string[] } {
  const parsed = parseSpecText(content, deps);
  if (!parsed.ok) return { ok: false, errors: [parsed.message] };
  // No `io`: a spec that points at a local file is rejected rather than read from the server's disk.
  return compileSpec(parsed.spec, { assets, deps, libs: vendorUrls, datasets });
}

/**
 * Compiles spec text with its datasets to constructor HTML, memoised by a hash of both. The theme
 * is applied afterwards by `themeHtml`, so the key does not depend on the viewer's appearance.
 */
export function compileSpecContent(content: string, datasets: Datasets = {}): SpecCompilation {
  const key = computeContentHash(`${content}\u0000${JSON.stringify(datasets)}`);
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return { ok: true, html: hit };
  }
  const result = compile(content, datasets);
  if (!result.ok) return { ok: false, errors: result.errors };
  cache.set(key, result.html);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return { ok: true, html: result.html };
}

/** Throws `InvalidSpecError` unless the spec compiles; the compiled page is cached for the first view. */
export function assertValidSpec(content: string, datasets: Datasets = {}): void {
  const result = compileSpecContent(content, datasets);
  if (!result.ok) throw new InvalidSpecError(result.errors);
}

export function clearSpecCache(): void {
  cache.clear();
}
