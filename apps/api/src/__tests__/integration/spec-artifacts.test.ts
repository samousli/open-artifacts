import { beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, registerAndLogin, resetDb } from "./helpers.js";

beforeEach(resetDb);

const SPEC = `title: Spec page
blocks:
  - type: hero
    title: Rendered by the server
  - type: kpi-row
    items:
      - { label: Users, value: "1,204" }
`;

const headers = (cookie: string) => ({ "Content-Type": "application/json", Cookie: `oa_session=${cookie}` });

async function setup() {
  const app = buildTestApp();
  const { orgId, sessionCookie } = await registerAndLogin(app);
  const post = (content: string) =>
    app.request(`/api/v1/artifacts?orgId=${orgId}`, {
      method: "POST",
      headers: headers(sessionCookie),
      body: JSON.stringify({ title: "Spec", kind: "spec", content, visibility: "private" }),
    });
  return { app, sessionCookie, post };
}

describe("spec artifacts", () => {
  it("renders a stored spec through the public embed, themed", async () => {
    const { app, sessionCookie, post } = await setup();
    const created = await post(SPEC);
    expect(created.status).toBe(201);
    const { artifact } = (await created.json()) as { artifact: { id: string; kind: string } };
    expect(artifact.kind).toBe("spec");

    const shareRes = await app.request(`/api/v1/artifacts/${artifact.id}/shares`, {
      method: "POST",
      headers: headers(sessionCookie),
      body: JSON.stringify({ mode: "public" }),
    });
    const share = (await shareRes.json()) as { token: string };

    const embed = await app.request(`/embed/${share.token}`);
    expect(embed.status).toBe(200);
    expect(embed.headers.get("content-type")).toContain("text/html");
    const html = await embed.text();
    expect(html).toContain("Rendered by the server");
    expect(html).toContain("1,204");
    expect(html).toContain('<style id="oa-theme">');
  });

  it("rejects an invalid spec on create with the compiler's errors", async () => {
    const { post } = await setup();
    const res = await post("blocks:\n  - { type: image, src: ./local.png }\n");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; errors: string[] } };
    expect(body.error.code).toBe("invalid_spec");
    expect(body.error.errors[0]).toContain("Block #1 (image)");
  });

  it("rejects an unsupported specVersion", async () => {
    const { post } = await setup();
    const res = await post(`specVersion: 2\n${SPEC}`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { errors: string[] } };
    expect(body.error.errors.join()).toContain("unsupported specVersion");
  });

  it("validates a new version on update and keeps the old one when it fails", async () => {
    const { app, sessionCookie, post } = await setup();
    const { artifact } = (await (await post(SPEC)).json()) as { artifact: { id: string } };

    const bad = await app.request(`/api/v1/artifacts/${artifact.id}`, {
      method: "PATCH",
      headers: headers(sessionCookie),
      body: JSON.stringify({ content: "blocks: [{ type: not-a-block }]" }),
    });
    expect(bad.status).toBe(400);

    const versions = (await (await app.request(`/api/v1/artifacts/${artifact.id}/versions`, { headers: headers(sessionCookie) })).json()) as { versions: unknown[] };
    expect(versions.versions).toHaveLength(1);

    const good = await app.request(`/api/v1/artifacts/${artifact.id}`, {
      method: "PATCH",
      headers: headers(sessionCookie),
      body: JSON.stringify({ content: SPEC.replace("Rendered by the server", "Second version") }),
    });
    expect(good.status).toBe(200);
    const preview = await (await app.request(`/api/v1/artifacts/${artifact.id}/preview`, { headers: headers(sessionCookie) })).text();
    expect(preview).toContain("Second version");
  });

  it("patches one block over REST, keeps YAML, and refuses stale hashes and bad ops", async () => {
    const { app, sessionCookie, post } = await setup();
    const { artifact } = (await (await post(SPEC)).json()) as { artifact: { id: string } };
    const patch = (body: unknown, extra: Record<string, string> = {}) =>
      app.request(`/api/v1/artifacts/${artifact.id}/spec`, { method: "PATCH", headers: { ...headers(sessionCookie), ...extra }, body: JSON.stringify(body) });

    const res = await patch({ ops: [{ op: "merge", target: "/blocks/1", fields: { items: [{ label: "Users", value: "2,000" }] } }], message: "new count" });
    expect(res.status).toBe(200);
    const result = (await res.json()) as { versionNo: number; contentHash: string; outline: { path: string; type: string }[] };
    expect(result.versionNo).toBe(2);
    expect(result.outline.map((o) => o.type)).toEqual(["hero", "kpi-row"]);

    const preview = await (await app.request(`/api/v1/artifacts/${artifact.id}/preview`, { headers: headers(sessionCookie) })).text();
    expect(preview).toContain("2,000");
    const v2 = (await (await app.request(`/api/v1/artifacts/${artifact.id}/versions/2`, { headers: headers(sessionCookie) })).json()) as { content: string };
    expect(v2.content).toMatch(/^title: Spec page/);

    const stale = await patch({ ops: [{ op: "remove", target: "/blocks/0" }] }, { "If-Match": "not-the-hash" });
    expect(stale.status).toBe(409);
    const bad = await patch({ ops: [{ op: "insert", into: "/blocks/9", block: { type: "hero" } }] });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("invalid_patch");
    const malformed = await patch({ ops: [{ op: "explode" }] });
    expect(malformed.status).toBe(400);
  });
});
