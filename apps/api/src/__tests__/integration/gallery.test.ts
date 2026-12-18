import { beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, registerAndLogin, resetDb } from "./helpers.js";

beforeEach(resetDb);

describe("public gallery", () => {
  it("lists artifacts with an active public link and nothing else", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const headers = { "Content-Type": "application/json", Cookie: `oa_session=${sessionCookie}` };
    const create = async (title: string, visibility = "org") => {
      const res = await app.request(`/api/v1/artifacts?orgId=${orgId}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title, kind: "markdown", content: "# hi", visibility }),
      });
      return (await res.json()) as { artifact: { id: string }; share: { id: string; token: string } | null };
    };

    const listed = await create("Listed <report>");
    const revoked = await create("Revoked one");
    const priv = await create("Private notes", "private");
    expect(priv.share).toBeNull();
    await app.request(`/api/v1/shares/${revoked.share!.id}`, { method: "DELETE", headers });
    const teamOnly = await create("Team only");
    await app.request(`/api/v1/shares/${teamOnly.share!.id}`, { method: "PATCH", headers, body: JSON.stringify({ mode: "team" }) });

    const res = await app.request("/gallery");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`href="/s/${listed.share!.token}"`);
    expect(html).toContain("Listed &lt;report&gt;");
    expect(html).not.toContain("Revoked one");
    expect(html).not.toContain("Private notes");
    expect(html).not.toContain("Team only");
    expect(html).toContain("1 artifact<");
  });
});
