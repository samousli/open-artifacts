import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { vendorRoutes, vendorUrls } from "../../routes/vendor.js";
import { renderArtifactHtml } from "../../services/render.js";
import { compileSpecContent } from "../../services/spec.js";

const app = new Hono().route("/", vendorRoutes);

describe("vendor bundles", () => {
  it("serves each bundle as immutable JavaScript", async () => {
    for (const url of Object.values(vendorUrls)) {
      const res = await app.request(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("javascript");
      expect(res.headers.get("cache-control")).toContain("immutable");
      expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
    }
  });

  it("404s anything not in the list", async () => {
    expect((await app.request("/vendor/..%2Fpackage.json")).status).toBe(404);
    expect((await app.request("/vendor/mermaid.min.js")).status).toBe(404);
  });

  it("markdown mermaid and specs load the bundles from this instance, not a CDN", () => {
    const md = renderArtifactHtml("markdown", "```mermaid\nflowchart LR\n A --> B\n```");
    expect(md).toContain(`<script src="${vendorUrls.mermaid}"></script>`);
    const spec = compileSpecContent(JSON.stringify({ title: "t", blocks: [{ type: "mermaid", code: "flowchart LR\n A --> B" }] }));
    expect(spec.ok && spec.html).toContain(vendorUrls.mermaid);
    for (const html of [md, spec.ok ? spec.html : ""]) expect(html).not.toMatch(/cdnjs|jsdelivr/);
  });
});
