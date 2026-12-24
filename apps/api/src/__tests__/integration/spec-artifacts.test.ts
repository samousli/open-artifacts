import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { orgs } from "../../db/schema.js";
import { buildTestApp, getTestDb, registerAndLogin, resetDb } from "./helpers.js";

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
  return { app, sessionCookie, post, orgId };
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

  it("stores datasets over REST, renders them, and refuses data the page can't draw", async () => {
    const { app, sessionCookie, orgId } = await setup();
    const created = await app.request(`/api/v1/artifacts?orgId=${orgId}`, {
      method: "POST",
      headers: headers(sessionCookie),
      body: JSON.stringify({
        title: "Data",
        kind: "spec",
        visibility: "private",
        content: JSON.stringify({ title: "Data", blocks: [{ type: "kpi-row", items: { $dataset: "kpis" } }] }),
        datasets: { kpis: [{ label: "Users", value: "3,333" }] },
      }),
    });
    expect(created.status).toBe(201);
    const { artifact } = (await created.json()) as { artifact: { id: string } };
    const ds = (name: string, init: RequestInit) => app.request(`/api/v1/artifacts/${artifact.id}/datasets/${name}`, { headers: headers(sessionCookie), ...init });
    const preview = async () => (await app.request(`/api/v1/artifacts/${artifact.id}/preview`, { headers: headers(sessionCookie) })).text();
    expect(await preview()).toContain("3,333");

    expect((await ds("kpis", { method: "PUT", body: JSON.stringify({ data: [{ label: "Users", value: "4,444" }] }) })).status).toBe(200);
    expect(await preview()).toContain("4,444");

    const undrawable = await ds("kpis", { method: "PUT", body: JSON.stringify({ data: [] }) });
    expect(undrawable.status).toBe(400);
    expect(((await undrawable.json()) as { error: { code: string } }).error.code).toBe("invalid_spec");
    expect(await preview()).toContain("4,444");

    expect((await ds("spare", { method: "PUT", body: JSON.stringify({ data: { a: 1 } }) })).status).toBe(200);
    const list = (await (await app.request(`/api/v1/artifacts/${artifact.id}/datasets?data=1`, { headers: headers(sessionCookie) })).json()) as { datasets: { name: string; data: unknown }[] };
    expect(list.datasets).toMatchObject([{ name: "kpis" }, { name: "spare", data: { a: 1 } }]);
    expect((await ds("spare", { method: "DELETE" })).status).toBe(200);
    expect((await ds("kpis", { method: "DELETE" })).status).toBe(400);

    const versions = (await (await app.request(`/api/v1/artifacts/${artifact.id}/versions`, { headers: headers(sessionCookie) })).json()) as { versions: unknown[] };
    expect(versions.versions).toHaveLength(1);
  });

  it("counts datasets toward the team storage quota", async () => {
    const { app, sessionCookie, orgId } = await setup();
    await getTestDb().update(orgs).set({ storageQuotaBytes: 1000 }).where(eq(orgs.id, orgId));
    const content = JSON.stringify({ title: "Data", blocks: [{ type: "kpi-row", items: { $dataset: "kpis" } }] });
    const kpis = (value: string) => [{ label: "Users", value }];
    const create = (value: string) =>
      app.request(`/api/v1/artifacts?orgId=${orgId}`, {
        method: "POST",
        headers: headers(sessionCookie),
        body: JSON.stringify({ title: "Data", kind: "spec", visibility: "private", content, datasets: { kpis: kpis(value) } }),
      });
    const used = async () => ((await (await app.request(`/api/v1/quota?orgId=${orgId}`, { headers: headers(sessionCookie) })).json()) as { org: { usedBytes: number } }).org.usedBytes;

    const tooBig = await create("x".repeat(1000));
    expect(tooBig.status).toBe(413);
    expect(((await tooBig.json()) as { error: { code: string; scope: string } }).error).toMatchObject({ code: "quota_exceeded", scope: "org" });

    const created = await create("1");
    expect(created.status).toBe(201);
    const { artifact } = (await created.json()) as { artifact: { id: string } };
    const datasetBytes = JSON.stringify(kpis("1")).length;
    expect(await used()).toBe(content.length + datasetBytes);

    const put = (name: string, data: unknown) => app.request(`/api/v1/artifacts/${artifact.id}/datasets/${name}`, { method: "PUT", headers: headers(sessionCookie), body: JSON.stringify({ data }) });
    expect((await put("spare", "y".repeat(300))).status).toBe(200);
    expect(await used()).toBe(content.length + datasetBytes + 302);

    const over = await put("more", "z".repeat(800));
    expect(over.status).toBe(413);
    expect(await used()).toBe(content.length + datasetBytes + 302);
    // Shrinking stays allowed even when the team is near its limit.
    expect((await put("spare", "y")).status).toBe(200);
    expect(await used()).toBe(content.length + datasetBytes + 3);
  });
});
