import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { issueEmbedTicket } from "../../services/embed-ticket.js";
import { getTestDb, getTestEnv, getTestStorage, registerAndLogin, resetDb } from "./helpers.js";

beforeEach(resetDb);

const SANDBOX = "http://sandbox.localhost:3999";

function twoOriginApp() {
  const env = { ...getTestEnv(), ARTIFACT_ORIGIN: SANDBOX };
  return { app: createApp(getTestDb(), env, getTestStorage()), env };
}

async function teamShare(app: ReturnType<typeof createApp>) {
  const owner = await registerAndLogin(app);
  const headers = { "Content-Type": "application/json", Cookie: `oa_session=${owner.sessionCookie}` };
  const created = await app.request(`/api/v1/artifacts?orgId=${owner.orgId}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "t", kind: "markdown", content: "# team only\n\n```mermaid\ngraph LR; a-->b\n```\n", visibility: "private" }),
  });
  const { artifact } = (await created.json()) as { artifact: { id: string } };
  const share = (await (await app.request(`/api/v1/artifacts/${artifact.id}/shares`, { method: "POST", headers, body: JSON.stringify({ mode: "team" }) })).json()) as { id: string; token: string };
  return { owner, headers, share, artifactId: artifact.id };
}

describe("artifact content on a separate ARTIFACT_ORIGIN", () => {
  it("frames the artifact origin from the shell with a ticket that admits a team viewer there", async () => {
    const { app } = twoOriginApp();
    const { headers, share } = await teamShare(app);

    const shell = await app.request(`/s/${share.token}`, { headers: { Cookie: headers.Cookie } });
    expect(shell.status).toBe(200);
    expect(shell.headers.get("content-security-policy")).toContain(`frame-src 'self' ${SANDBOX}`);
    const html = await shell.text();
    const src = /src="(http:\/\/sandbox\.localhost:3999\/embed\/[^"]+)"/.exec(html)?.[1]?.replaceAll("&amp;", "&");
    expect(src).toMatch(new RegExp(`/embed/${share.token}\\?v=1&k=`));

    // No cookie on the artifact origin: the ticket alone admits the viewer.
    const embed = await app.request(src!);
    expect(embed.status).toBe(200);
    const body = await embed.text();
    expect(body).toContain("team only");
    expect(embed.headers.get("content-security-policy")).toContain(`script-src 'unsafe-inline' 'unsafe-eval' http://localhost:3999 ${SANDBOX}`);
    expect(body).toMatch(/<script src="\/vendor\/mermaid@/);
  });

  it("refuses the team embed without a ticket, with another share's ticket, or with a forged one", async () => {
    const { app, env } = twoOriginApp();
    const { share } = await teamShare(app);
    const at = (k?: string) => app.request(`${SANDBOX}/embed/${share.token}?v=1${k ? `&k=${encodeURIComponent(k)}` : ""}`);
    expect((await at()).status).toBe(403);
    expect((await at(issueEmbedTicket(env.SESSION_SECRET, { shareId: "00000000-0000-0000-0000-000000000000", canManage: false }))).status).toBe(403);
    expect((await at(issueEmbedTicket("another-secret-entirely-0123456789", { shareId: share.id, canManage: true }))).status).toBe(403);
    expect((await at(issueEmbedTicket(env.SESSION_SECRET, { shareId: share.id, canManage: false }, Date.now() - 7 * 3600_000))).status).toBe(403);
    expect((await at(issueEmbedTicket(env.SESSION_SECRET, { shareId: share.id, canManage: false }))).status).toBe(200);
  });

  it("does not revive a revoked link", async () => {
    const { app, env } = twoOriginApp();
    const { headers, share } = await teamShare(app);
    const ticket = issueEmbedTicket(env.SESSION_SECRET, { shareId: share.id, canManage: true });
    expect((await app.request(`/api/v1/shares/${share.id}`, { method: "DELETE", headers })).status).toBeLessThan(300);
    expect((await app.request(`${SANDBOX}/embed/${share.token}?v=1&k=${encodeURIComponent(ticket)}`)).status).toBe(410);
  });

  it("keeps each host to its half: no app or API on the artifact host, no artifact content on the app host", async () => {
    const { app } = twoOriginApp();
    const { headers, share } = await teamShare(app);
    expect((await app.request(`${SANDBOX}/api/v1/auth/me`, { headers: { Cookie: headers.Cookie } })).status).toBe(404);
    expect((await app.request(`${SANDBOX}/s/${share.token}`)).status).toBe(404);
    expect((await app.request(`${SANDBOX}/health`)).status).toBe(200);
    expect((await app.request(`http://localhost:3999/embed/${share.token}`, { headers: { Cookie: headers.Cookie } })).status).toBe(404);
  });
});
