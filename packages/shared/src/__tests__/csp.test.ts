import { describe, expect, it } from "vitest";
import { buildEmbedCsp, buildViewerShellCsp, DEFAULT_CDN_ALLOWLIST } from "../csp.js";

describe("buildEmbedCsp", () => {
  it("lets embeds load scripts from the instance's own origins, with no CDN allowlisted", () => {
    const csp = buildEmbedCsp({ ownOrigins: ["https://app.example.com", "https://art.example.net"], scriptAllowlist: [], frameAncestor: "https://app.example.com" });
    expect(csp).toMatch(/script-src [^;]*https:\/\/app\.example\.com https:\/\/art\.example\.net/);
  });

  it("blocks everything by default and only opens what's needed", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: DEFAULT_CDN_ALLOWLIST, frameAncestor: "https://app.example.com" });
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
  });

  it("always blocks connect-src regardless of allowlist, so embedded scripts cannot call the API", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: ["https://evil.example.com"], frameAncestor: "*" });
    expect(csp).toContain("connect-src 'none'");
  });

  it("includes the CDN allowlist in script-src", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: ["https://cdnjs.cloudflare.com"], frameAncestor: "https://app.example.com" });
    expect(csp).toContain("script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com");
  });

  it("scopes frame-ancestors to the app origin, preventing clickjacking via foreign iframes", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: [], frameAncestor: "https://app.example.com" });
    expect(csp).toContain("frame-ancestors https://app.example.com");
  });

  it("sandboxes the page itself, without allow-same-origin, so a top-level load gets an opaque origin too", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: [], frameAncestor: "https://app.example.com" });
    const sandbox = csp.split("; ").find((d) => d.startsWith("sandbox "));
    expect(sandbox).toBe("sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads");
    expect(sandbox).not.toContain("allow-same-origin");
  });

  it("omits media-src and leaves img-src/font-src untouched when no asset origin is given", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: [], frameAncestor: "https://app.example.com" });
    expect(csp).not.toContain("media-src");
    expect(csp).toContain("img-src data: blob: https:;");
    expect(csp).toContain("font-src https://fonts.gstatic.com data:;");
  });

  it("adds the asset origin to img-src/font-src and opens media-src when storage is enabled", () => {
    const csp = buildEmbedCsp({ ownOrigins: [], scriptAllowlist: [], frameAncestor: "https://app.example.com", assetOrigin: "https://app.example.com" });
    expect(csp).toContain("img-src data: blob: https: https://app.example.com;");
    expect(csp).toContain("font-src https://fonts.gstatic.com data: https://app.example.com;");
    expect(csp).toContain("media-src https://app.example.com;");
  });
});

describe("buildViewerShellCsp", () => {
  it("blocks everything by default, scoped to the nonce, and permits only the shell's own image/iframe", () => {
    const csp = buildViewerShellCsp({ nonce: "abc123" });
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'nonce-abc123'");
    expect(csp).toContain("style-src 'nonce-abc123'");
    expect(csp).toContain("img-src 'self'");
    expect(csp).toContain("frame-src 'self'");
    expect(csp).toContain("font-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("blocks connect-src by default (the anon/member render, which never fetches anything)", () => {
    const csp = buildViewerShellCsp({ nonce: "abc123" });
    expect(csp).toContain("connect-src 'none'");
  });

  it("opens connect-src to 'self' only when allowConnectSelf is set (the manager render's visibility control)", () => {
    const csp = buildViewerShellCsp({ nonce: "abc123", allowConnectSelf: true });
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("connect-src 'none'");
  });

  it("never widens img-src beyond 'self', regardless of allowConnectSelf", () => {
    const csp = buildViewerShellCsp({ nonce: "abc123", allowConnectSelf: true });
    expect(csp).toContain("img-src 'self'");
  });
});
