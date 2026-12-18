import { beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, registerAndLogin, resetDb } from "./helpers.js";

beforeEach(resetDb);

describe("default link on publish", () => {
  it("gives a new artifact a public, non-expiring link named after its title", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const headers = { "Content-Type": "application/json", Cookie: `oa_session=${sessionCookie}` };

    const res = await app.request(`/api/v1/artifacts?orgId=${orgId}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Quarterly Report", kind: "html", content: "<p>hi</p>" }),
    });
    expect(res.status).toBe(201);
    const { artifact, share } = (await res.json()) as { artifact: { id: string }; share: { url: string; mode: string; token: string } };
    expect(share.mode).toBe("public");
    expect(share.token).toMatch(/^quarterly-report-[0-9a-z]{10}$/);
    expect(share.url).toMatch(new RegExp(`/s/${share.token}$`));

    const list = (await (await app.request(`/api/v1/artifacts/${artifact.id}/shares`, { headers })).json()) as {
      shares: { token: string; expiresAt: string | null }[];
    };
    expect(list.shares).toHaveLength(1);
    expect(list.shares[0]!.expiresAt).toBeNull();

    const anonymous = await app.request(`/s/${share.token}`);
    expect(anonymous.status).toBe(200);
  });
});
