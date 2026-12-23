import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { buildTestApp, getTestDb, getTestEnv, getTestStorage, registerAndLogin, resetDb } from "./helpers.js";

beforeEach(resetDb);

const PROXY = "10.20.0.5";

function proxyApp(overrides: Record<string, unknown> = {}) {
  const env = { ...getTestEnv(), PROXY_AUTH_EMAIL_HEADER: "Remote-Email", PROXY_AUTH_NAME_HEADER: "Remote-Name", PROXY_AUTH_TRUSTED_PROXIES: "10.20.0.0/16, ::1", PROXY_AUTH_AUTO_CREATE: false, ...overrides };
  return createApp(getTestDb(), env as ReturnType<typeof getTestEnv>, getTestStorage());
}

/** What @hono/node-server puts in the env: the request's socket, whose peer is the caller. */
const from = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });

async function me(app: ReturnType<typeof createApp>, peer: string, headers: Record<string, string>) {
  const res = await app.request("/api/v1/auth/me", { headers }, from(peer));
  return { status: res.status, body: (await res.json()) as { email?: string; name?: string } };
}

describe("trusted proxy header sign-in", () => {
  it("signs in an existing user when the header comes from a trusted proxy", async () => {
    const { email } = await registerAndLogin(buildTestApp());
    const app = proxyApp();
    const res = await me(app, PROXY, { "Remote-Email": email.toUpperCase() });
    expect(res.status).toBe(200);
    expect(res.body.email).toBe(email);
    // IPv4-mapped IPv6, as a dual-stack socket reports it, is the same peer.
    expect((await me(app, `::ffff:${PROXY}`, { "Remote-Email": email })).status).toBe(200);
  });

  it("ignores the same header from an untrusted peer, even with a forwarded-for claiming the proxy", async () => {
    const { email } = await registerAndLogin(buildTestApp());
    const res = await me(proxyApp(), "192.168.1.50", { "Remote-Email": email, "X-Forwarded-For": PROXY });
    expect(res.status).toBe(401);
  });

  it("does nothing when the feature is off", async () => {
    const { email } = await registerAndLogin(buildTestApp());
    expect((await me(buildTestApp(), PROXY, { "Remote-Email": email })).status).toBe(401);
  });

  it("leaves unknown emails signed out unless auto-create is on, then creates the account once", async () => {
    expect((await me(proxyApp(), PROXY, { "Remote-Email": "new@example.com" })).status).toBe(401);
    const app = proxyApp({ PROXY_AUTH_AUTO_CREATE: true });
    const first = await me(app, PROXY, { "Remote-Email": "new@example.com", "Remote-Name": "New Person" });
    expect(first.status).toBe(200);
    expect(first.body.name).toBe("New Person");
    expect((await me(app, PROXY, { "Remote-Email": "new@example.com" })).body.email).toBe("new@example.com");
  });

  it("refuses cross-site writes made with the proxy identity", async () => {
    const { email, orgId } = await registerAndLogin(buildTestApp());
    const app = proxyApp();
    const post = (headers: Record<string, string>) =>
      app.request(
        `/api/v1/artifacts?orgId=${orgId}`,
        { method: "POST", headers: { "Content-Type": "application/json", "Remote-Email": email, ...headers }, body: JSON.stringify({ title: "t", kind: "html", content: "<p>x</p>" }) },
        from(PROXY),
      );
    expect((await post({ Origin: "https://evil.example" })).status).toBe(401);
    expect((await post({ "Sec-Fetch-Site": "cross-site" })).status).toBe(401);
    expect((await post({ Origin: new URL(getTestEnv().APP_ORIGIN).origin })).status).toBe(201);
  });

  it("does not sign in a blocked user", async () => {
    const { email, userId } = await registerAndLogin(buildTestApp());
    const { setUserStatus } = await import("../../services/users.js");
    await setUserStatus(getTestDb(), userId, "blocked");
    expect((await me(proxyApp(), PROXY, { "Remote-Email": email })).status).toBe(401);
  });

  it("rejects a malformed trusted-proxy list at startup", async () => {
    const { proxyAuthConfig } = await import("../../services/proxy-auth.js");
    expect(() => proxyAuthConfig({ ...getTestEnv(), PROXY_AUTH_EMAIL_HEADER: "Remote-Email", PROXY_AUTH_TRUSTED_PROXIES: "caddy" })).toThrow(/not an IP or CIDR/);
  });

  it("opens a team link for a proxy-signed-in member, with no session cookie", async () => {
    const owner = await registerAndLogin(buildTestApp());
    const app = proxyApp();
    const cookie = { "Content-Type": "application/json", Cookie: `oa_session=${owner.sessionCookie}` };
    const created = await app.request(`/api/v1/artifacts?orgId=${owner.orgId}`, { method: "POST", headers: cookie, body: JSON.stringify({ title: "t", kind: "html", content: "<p>team only</p>", visibility: "private" }) });
    const { artifact } = (await created.json()) as { artifact: { id: string } };
    const share = (await (await app.request(`/api/v1/artifacts/${artifact.id}/shares`, { method: "POST", headers: cookie, body: JSON.stringify({ mode: "team" }) })).json()) as { token: string };

    expect((await app.request(`/embed/${share.token}`, {}, from(PROXY))).status).toBe(403);
    const embed = await app.request(`/embed/${share.token}`, { headers: { "Remote-Email": owner.email } }, from(PROXY));
    expect(embed.status).toBe(200);
    expect(await embed.text()).toContain("team only");
  });
});
