import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Hono } from "hono";
import type { AppBindings } from "../types.js";
import type { Env } from "../env.js";

const require = createRequire(import.meta.url);

function packageRoot(pkg: string): { dir: string; version: string } {
  const read = (dir: string) => JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { name: string; version: string };
  let dir: string;
  try {
    dir = path.dirname(require.resolve(`${pkg}/package.json`));
  } catch {
    // Some packages don't export their package.json; walk up from the main entry instead.
    dir = path.dirname(require.resolve(pkg));
    while (!existsSync(path.join(dir, "package.json")) || read(dir).name !== pkg) {
      if (dir === path.dirname(dir)) throw new Error(`package root of ${pkg} not found`);
      dir = path.dirname(dir);
    }
  }
  return { dir, version: read(dir).version };
}

function bundle(pkg: string, file: string, name: string) {
  const { dir, version } = packageRoot(pkg);
  return { url: `/vendor/${name}@${version}.min.js`, body: readFileSync(path.join(dir, file)) };
}

/** Browser bundles the rendered artifacts load, served by this instance so diagrams, charts and
 *  code highlighting never depend on a third-party CDN. Versioned URLs, so they cache forever. */
const VENDOR = {
  mermaid: bundle("mermaid", "dist/mermaid.min.js", "mermaid"),
  chartjs: bundle("chart.js", "dist/chart.umd.min.js", "chart"),
  hljs: bundle("@highlightjs/cdn-assets", "highlight.min.js", "highlight"),
};

/** Same-origin script URLs for the server-side renderers. Relative, so they resolve against
 *  whichever origin serves `/embed` (APP_ORIGIN or ARTIFACT_ORIGIN). */
export const vendorUrls = {
  mermaid: VENDOR.mermaid.url,
  chartjs: VENDOR.chartjs.url,
  hljs: VENDOR.hljs.url,
} as const;

const byUrl = new Map(Object.values(VENDOR).map((v) => [v.url, v.body]));

export const vendorRoutes = new Hono<AppBindings>();

vendorRoutes.get("/vendor/:file", (c) => {
  const body = byUrl.get(c.req.path);
  if (!body) return c.notFound();
  return c.body(new Uint8Array(body), 200, {
    "Content-Type": "text/javascript; charset=utf-8",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
});

/** ARTIFACT_ORIGIN as an origin, when it names a different origin from the app; otherwise null. */
export function separateArtifactOrigin(env: Env): string | null {
  if (!env.ARTIFACT_ORIGIN) return null;
  const origin = new URL(env.ARTIFACT_ORIGIN).origin;
  return origin === new URL(env.APP_ORIGIN).origin ? null : origin;
}

/** Origins that serve `/vendor/*` to an embed: wherever `/embed` or the in-app preview is served. */
export function ownOrigins(env: Env): string[] {
  const artifact = separateArtifactOrigin(env);
  return artifact ? [env.APP_ORIGIN, artifact] : [env.APP_ORIGIN];
}
