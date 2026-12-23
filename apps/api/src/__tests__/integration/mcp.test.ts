import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { serve, type ServerType } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { artifacts, users } from "../../db/schema.js";
import { buildTestApp, getTestDb, registerAndLogin, resetDb } from "./helpers.js";

beforeEach(resetDb);

function authedHeaders(sessionCookie: string) {
  return { "Content-Type": "application/json", Cookie: `oa_session=${sessionCookie}` };
}

let server: ServerType | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

/** Starts the real app on an OS-assigned port — an MCP client transport does real `fetch()` calls, so in-process `app.request()` won't do here. */
async function startServer(): Promise<number> {
  const app = buildTestApp();
  return new Promise((resolve) => {
    server = serve({ fetch: app.fetch, port: 0 }, (info) => resolve(info.port));
  });
}

async function connectClient(port: number, apiKey: string, opts: { orgId?: string } = {}): Promise<Client> {
  const client = new Client({ name: "test-client", version: "0.0.1" });
  const url = new URL(`http://localhost:${port}/mcp`);
  if (opts.orgId) url.searchParams.set("orgId", opts.orgId);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
  });
  await client.connect(transport);
  return client;
}

async function issueKey(app: ReturnType<typeof buildTestApp>, orgId: string, sessionCookie: string, scopes: string[]) {
  const agentRes = await app.request(`/api/v1/agents?orgId=${orgId}`, {
    method: "POST",
    headers: authedHeaders(sessionCookie),
    body: JSON.stringify({ name: "mcp-test-agent" }),
  });
  const agent = (await agentRes.json()) as { id: string };
  const keyRes = await app.request(`/api/v1/agents/${agent.id}/keys`, {
    method: "POST",
    headers: authedHeaders(sessionCookie),
    body: JSON.stringify({ scopes }),
  });
  const key = (await keyRes.json()) as { token: string };
  return key.token;
}

async function issueUserKey(app: ReturnType<typeof buildTestApp>, sessionCookie: string, scopes: string[]) {
  const res = await app.request("/api/v1/me/keys", {
    method: "POST",
    headers: authedHeaders(sessionCookie),
    body: JSON.stringify({ name: "mcp-test-key", scopes }),
  });
  const key = (await res.json()) as { token: string };
  return key.token;
}

function toolJson(result: Awaited<ReturnType<Client["callTool"]>>): any {
  const first = (result.content as Array<{ type: string; text?: string }>)[0];
  if (first?.type !== "text") throw new Error("expected a text content block");
  return JSON.parse(first.text!);
}

describe("MCP server", () => {
  it("lists all 15 tools and exercises the full publish/share flow", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write", "artifacts:delete", "shares:write"]);

    const port = await startServer();
    const client = await connectClient(port, apiKey);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "whoami",
        "list_orgs",
        "list_artifacts",
        "get_artifact",
        "create_artifact",
        "update_artifact",
        "patch_spec",
        "set_dataset",
        "delete_artifact",
        "get_storage_quota",
        "list_artifact_files",
        "delete_artifact_file",
        "create_share",
        "list_shares",
        "revoke_share",
      ].sort(),
    );

    const who = toolJson(await client.callTool({ name: "whoami", arguments: {} }));
    expect(who).toEqual({ kind: "agent", agentId: expect.any(String), orgId, scopes: expect.arrayContaining(["artifacts:write"]) });

    const created = toolJson(
      await client.callTool({ name: "create_artifact", arguments: { title: "MCP test", kind: "html", content: "<h1>via mcp</h1>" } }),
    );
    expect(created.versionNo).toBe(1);
    expect(created.url).toEqual(expect.stringContaining("/s/"));
    expect(created.shareMode).toBe("public");
    const artifactId = created.id as string;

    const fetched = toolJson(await client.callTool({ name: "get_artifact", arguments: { id: artifactId } }));
    expect(fetched.content).toBe("<h1>via mcp</h1>");

    const updated = toolJson(
      await client.callTool({ name: "update_artifact", arguments: { id: artifactId, content: "<h1>v2</h1>", message: "bump" } }),
    );
    expect(updated.newVersionNo).toBe(2);

    const listed = toolJson(await client.callTool({ name: "list_artifacts", arguments: {} }));
    expect(listed.artifacts.some((a: { id: string }) => a.id === artifactId)).toBe(true);

    const share = toolJson(await client.callTool({ name: "create_share", arguments: { artifactId, mode: "public" } }));
    expect(share.url).toContain("/s/");

    const shares = toolJson(await client.callTool({ name: "list_shares", arguments: { artifactId } }));
    // The default link made by create_artifact plus the explicit one above.
    expect(shares.shares).toHaveLength(2);
    const explicit = shares.shares.find((s: { url: string }) => s.url === share.url);
    expect(explicit).toBeDefined();

    const revoked = toolJson(await client.callTool({ name: "revoke_share", arguments: { shareId: explicit.id } }));
    expect(revoked.revoked).toBe(true);

    const deleted = toolJson(await client.callTool({ name: "delete_artifact", arguments: { id: artifactId } }));
    expect(deleted.deleted).toBe(true);

    await client.close();
  });

  it("enforces API-key scopes on write tools (read-only key can't create)", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const readOnlyKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read"]);

    const port = await startServer();
    const client = await connectClient(port, readOnlyKey);

    const result = await client.callTool({ name: "create_artifact", arguments: { title: "nope", kind: "html", content: "<p>x</p>" } });
    expect(result.isError).toBe(true);
    expect((result.content as Array<{ text: string }>)[0]!.text).toContain("Missing scope: artifacts:write");

    await client.close();
  });

  it("a personal key spans every team: org_required without orgId, success with ?orgId= on the connection URL", async () => {
    const app = buildTestApp();
    const user = await registerAndLogin(app); // main org + one team org
    const key = await issueUserKey(app, user.sessionCookie, ["artifacts:read", "artifacts:write"]);

    const port = await startServer();

    const clientNoOrg = await connectClient(port, key);
    const who = toolJson(await clientNoOrg.callTool({ name: "whoami", arguments: {} }));
    expect(who.kind).toBe("user_key");
    expect(who.orgs.map((o: { orgId: string }) => o.orgId).sort()).toEqual([user.mainOrgId, user.orgId].sort());

    const orgsListed = toolJson(await clientNoOrg.callTool({ name: "list_orgs", arguments: {} }));
    expect(orgsListed.orgs).toHaveLength(2);

    const ambiguous = await clientNoOrg.callTool({ name: "create_artifact", arguments: { title: "no team", kind: "html", content: "<p>x</p>" } });
    expect(ambiguous.isError).toBe(true);
    const ambiguousBody = JSON.parse((ambiguous.content as Array<{ text: string }>)[0]!.text);
    expect(ambiguousBody.code).toBe("org_required");
    expect(ambiguousBody.orgs).toHaveLength(2);
    await clientNoOrg.close();

    // A project's .mcp.json sets the default team via ?orgId= on the connection URL.
    const clientWithOrg = await connectClient(port, key, { orgId: user.orgId });
    const created = toolJson(await clientWithOrg.callTool({ name: "create_artifact", arguments: { title: "scoped", kind: "html", content: "<p>x</p>" } }));
    expect(created.id).toEqual(expect.any(String));

    const listed = toolJson(await clientWithOrg.callTool({ name: "list_artifacts", arguments: {} }));
    expect(listed.artifacts.some((a: { id: string }) => a.id === created.id)).toBe(true);

    // A call-level orgId argument still overrides the connection default.
    const createdInOther = toolJson(
      await clientWithOrg.callTool({ name: "create_artifact", arguments: { title: "other team", kind: "html", content: "<p>y</p>", orgId: user.mainOrgId } }),
    );
    expect(createdInOther.id).toEqual(expect.any(String));

    await clientWithOrg.close();
  });

  it("annotates every tool with behaviour hints so a client can tell reads from destructive calls before invoking", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read"]);

    const port = await startServer();
    const client = await connectClient(port, apiKey);
    const { tools } = await client.listTools();
    await client.close();

    const readOnly = ["whoami", "list_orgs", "list_artifacts", "get_artifact", "get_storage_quota", "list_artifact_files", "list_shares"];
    const write = ["create_artifact", "update_artifact", "patch_spec", "set_dataset", "create_share"];
    const destructive = ["delete_artifact", "delete_artifact_file", "revoke_share"];

    // Every registered tool must be classified here — adding a tool without deciding its hints fails this.
    expect(tools.map((t) => t.name).sort()).toEqual([...readOnly, ...write, ...destructive].sort());

    const byName = new Map(tools.map((t) => [t.name, t.annotations]));
    for (const [name, annotations] of byName) {
      expect(annotations, `${name} has no annotations`).toBeDefined();
      expect(annotations!.openWorldHint, `${name} openWorldHint`).toBe(false);
    }
    for (const name of readOnly) expect(byName.get(name)!.readOnlyHint, `${name} readOnlyHint`).toBe(true);
    for (const name of write) {
      expect(byName.get(name)).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    }
    for (const name of destructive) {
      expect(byName.get(name)).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    }
  });

  it("rejects a request with no Authorization header before the MCP protocol even starts", async () => {
    const port = await startServer();
    const res = await fetch(`http://localhost:${port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unauthorized");
  });

  it("create_artifact accepts a lifetime within the team's maximum and rejects one over it", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie, userId } = await registerAndLogin(app);
    await getTestDb().update(users).set({ isSuperadmin: true }).where(eq(users.id, userId));
    await app.request("/api/v1/admin/settings", {
      method: "PATCH",
      headers: authedHeaders(sessionCookie),
      body: JSON.stringify({ maxArtifactLifetimeMinutes: 60 }),
    });
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write"]);

    const port = await startServer();
    const client = await connectClient(port, apiKey);

    const created = toolJson(
      await client.callTool({ name: "create_artifact", arguments: { title: "short-lived", kind: "html", content: "<p>x</p>", lifetime: "30m" } }),
    );
    expect(created.expiresAt).toEqual(expect.any(String));
    const deltaMs = new Date(created.expiresAt).getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan(25 * 60_000);
    expect(deltaMs).toBeLessThan(31 * 60_000);

    const tooLong = await client.callTool({ name: "create_artifact", arguments: { title: "too long", kind: "html", content: "<p>x</p>", lifetime: "7d" } });
    expect(tooLong.isError).toBe(true);
    const errorText = (tooLong.content as Array<{ text: string }>)[0]!.text;
    expect(errorText).toContain("lifetime_exceeds_max");

    await client.close();
  });

  it("create_share defaults to the instance's public mode and can be refused by policy", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write", "shares:write"]);

    const port = await startServer();
    const client = await connectClient(port, apiKey);

    const created = toolJson(await client.callTool({ name: "create_artifact", arguments: { title: "mcp share", kind: "html", content: "<p>x</p>" } }));

    const defaulted = toolJson(await client.callTool({ name: "create_share", arguments: { artifactId: created.id } }));
    expect(defaulted.mode).toBe("public");

    await app.request(`/api/v1/orgs/${orgId}`, {
      method: "PATCH",
      headers: authedHeaders(sessionCookie),
      body: JSON.stringify({ allowPublicShares: false }),
    });

    const forbidden = await client.callTool({ name: "create_share", arguments: { artifactId: created.id, mode: "public" } });
    expect(forbidden.isError).toBe(true);
    const forbiddenBody = JSON.parse((forbidden.content as Array<{ text: string }>)[0]!.text);
    expect(forbiddenBody.code).toBe("public_shares_forbidden");
    expect(forbiddenBody.allowedModes).toEqual(["team", "password"]);

    await client.close();
  });

  it("hides an expired artifact from get_artifact and list_artifacts", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write"]);

    const port = await startServer();
    const client = await connectClient(port, apiKey);

    const created = toolJson(await client.callTool({ name: "create_artifact", arguments: { title: "will expire", kind: "html", content: "<p>x</p>" } }));
    const artifactId = created.id as string;

    await getTestDb()
      .update(artifacts)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(artifacts.id, artifactId));

    const fetched = await client.callTool({ name: "get_artifact", arguments: { id: artifactId } });
    expect(fetched.isError).toBe(true);

    const listed = toolJson(await client.callTool({ name: "list_artifacts", arguments: {} }));
    expect(listed.artifacts.some((a: { id: string }) => a.id === artifactId)).toBe(false);

    await client.close();
  });

  it("publishes a block page from a structured spec and advertises the block vocabulary", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write"]);
    const client = await connectClient(await startServer(), apiKey);

    const { tools } = await client.listTools();
    const create = tools.find((t) => t.name === "create_artifact")!;
    const advertised = JSON.stringify(create.inputSchema);
    for (const type of ["hero", "kpi-row", "tabs", "chart-bar"]) expect(advertised).toContain(`"const":"${type}"`);
    expect(advertised).not.toContain('"const":"markdown-file"');

    const spec = {
      title: "Structured",
      blocks: [
        { type: "hero", title: "Quarter" },
        { type: "tabs", items: [{ label: "One", blocks: [{ type: "text-section", body: "nested" }] }] },
      ],
    };
    const created = toolJson(await client.callTool({ name: "create_artifact", arguments: { title: "Structured", spec } }));
    expect(created.url).toMatch(/\/s\/structured-/);
    const fetched = toolJson(await client.callTool({ name: "get_artifact", arguments: { id: created.id } }));
    expect(fetched.kind).toBe("spec");
    expect(JSON.parse(fetched.content)).toEqual(spec);

    const embed = await app.request(`/embed/${created.url.split("/s/")[1]}`);
    expect(await embed.text()).toContain("nested");

    const updated = toolJson(
      await client.callTool({ name: "update_artifact", arguments: { id: created.id, spec: { ...spec, blocks: [{ type: "hero", title: "v2" }] } } }),
    );
    expect(updated.newVersionNo).toBe(2);

    const unknownType = await client.callTool({ name: "create_artifact", arguments: { title: "x", spec: { title: "x", blocks: [{ type: "herro" }] } } });
    expect(unknownType.isError).toBe(true);
    expect(JSON.stringify(unknownType.content)).toContain("hero");

    const invalid = await client.callTool({ name: "create_artifact", arguments: { title: "x", spec: { title: "x", blocks: [{ type: "kpi-row", items: [] }] } } });
    expect(invalid.isError).toBe(true);
    expect(JSON.stringify(invalid.content)).toContain("invalid_spec");

    const both = await client.callTool({ name: "create_artifact", arguments: { title: "x", kind: "spec", content: "title: x", spec } });
    expect(both.isError).toBe(true);
    const htmlSpec = await client.callTool({ name: "update_artifact", arguments: { id: (toolJson(await client.callTool({ name: "create_artifact", arguments: { title: "h", kind: "html", content: "<p>h</p>" } }))).id, spec } });
    expect(htmlSpec.isError).toBe(true);

    await client.close();
  });

  it("patches single blocks of a spec page, one version per call, with errors that name the op", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write"]);
    const client = await connectClient(await startServer(), apiKey);

    const spec = {
      title: "Sales",
      blocks: [
        { type: "hero", title: "Quarter" },
        { type: "chart-bar", id: "sales", title: "Sales", labels: ["Q1", "Q2"], datasets: [{ label: "EU", data: [1, 2] }] },
        { type: "tabs", items: [{ label: "Notes", blocks: [{ type: "text-section", body: "first" }] }] },
      ],
    };
    const created = toolJson(await client.callTool({ name: "create_artifact", arguments: { title: "Sales", spec } }));

    const outline = toolJson(await client.callTool({ name: "patch_spec", arguments: { id: created.id, ops: [] } }));
    expect(outline.versionNo).toBe(1);
    expect(outline.outline).toContainEqual({ path: "/blocks/2/items/0/blocks/0", type: "text-section" });

    const args = {
      id: created.id,
      ops: [
        { op: "merge", target: "sales", fields: { datasets: [{ label: "EU", data: [7, 9] }] } },
        { op: "insert", after: "/blocks/2/items/0/blocks/0", block: { type: "text-section", body: "second note" } },
      ],
    };
    expect(JSON.stringify(args).length).toBeLessThan(1024);
    const patched = toolJson(await client.callTool({ name: "patch_spec", arguments: args }));
    expect(patched.versionNo).toBe(2);

    const fetched = toolJson(await client.callTool({ name: "get_artifact", arguments: { id: created.id } }));
    const stored = JSON.parse(fetched.content);
    expect(stored.blocks[1].datasets[0].data).toEqual([7, 9]);
    expect(stored.blocks[2].items[0].blocks.map((b: { body: string }) => b.body)).toEqual(["first", "second note"]);
    const embed = await app.request(`/embed/${created.url.split("/s/")[1]}`);
    expect(await embed.text()).toContain("second note");

    const missing = await client.callTool({ name: "patch_spec", arguments: { id: created.id, ops: [{ op: "remove", target: "nope" }] } });
    expect(missing.isError).toBe(true);
    expect(JSON.stringify(missing.content)).toMatch(/ops\[0\] \(remove\): no block with id/);

    const badBlock = await client.callTool({ name: "patch_spec", arguments: { id: created.id, ops: [{ op: "replace", target: "sales", block: { type: "herro" } }] } });
    expect(badBlock.isError).toBe(true);
    expect(JSON.stringify(badBlock.content)).toContain("invalid_spec");

    const stale = await client.callTool({ name: "patch_spec", arguments: { id: created.id, ifMatchContentHash: outline.contentHash, ops: [{ op: "remove", target: "/blocks/0" }] } });
    expect(stale.isError).toBe(true);
    expect(JSON.stringify(stale.content)).toContain("Version conflict");

    const versions = await app.request(`/api/v1/artifacts/${created.id}/versions`, { headers: authedHeaders(sessionCookie) });
    expect(((await versions.json()) as { versions: unknown[] }).versions).toHaveLength(2);

    await client.close();
  });

  it("binds blocks to datasets that change the live page without a new version", async () => {
    const app = buildTestApp();
    const { orgId, sessionCookie } = await registerAndLogin(app);
    const apiKey = await issueKey(app, orgId, sessionCookie, ["artifacts:read", "artifacts:write"]);
    const client = await connectClient(await startServer(), apiKey);

    const spec = {
      title: "Live",
      blocks: [
        { type: "chart-bar", title: "Sales", labels: { $dataset: "sales", path: "labels" }, datasets: { $dataset: "sales", path: "series" } },
        { type: "kpi-row", items: { $dataset: "kpis" } },
      ],
    };
    const datasets = {
      sales: { labels: ["Q1", "Q2"], series: [{ label: "EU", data: [11, 12] }] },
      kpis: [{ label: "Users", value: "1,111" }],
    };
    const created = toolJson(await client.callTool({ name: "create_artifact", arguments: { title: "Live", spec, datasets } }));
    const embedUrl = `/embed/${created.url.split("/s/")[1]}`;
    expect(await (await app.request(embedUrl)).text()).toContain("1,111");

    const set = toolJson(await client.callTool({ name: "set_dataset", arguments: { id: created.id, name: "kpis", data: [{ label: "Users", value: "2,222" }] } }));
    expect(set.datasets).toEqual(["kpis", "sales"]);
    const html = await (await app.request(embedUrl)).text();
    expect(html).toContain("2,222");
    expect(html).not.toContain("1,111");

    const fetched = toolJson(await client.callTool({ name: "get_artifact", arguments: { id: created.id } }));
    expect(fetched.versionNo).toBe(1);
    expect(fetched.datasets.map((d: { name: string }) => d.name)).toEqual(["kpis", "sales"]);

    const inUse = await client.callTool({ name: "set_dataset", arguments: { id: created.id, name: "kpis", data: null } });
    expect(inUse.isError).toBe(true);
    expect(JSON.stringify(inUse.content)).toMatch(/invalid_spec.*kpis.*is not defined/);

    const missing = await client.callTool({ name: "create_artifact", arguments: { title: "x", spec: { title: "x", blocks: [{ type: "kpi-row", items: { $dataset: "nope" } }] } } });
    expect(missing.isError).toBe(true);
    expect(JSON.stringify(missing.content)).toContain("/blocks/0/items");

    const badName = await client.callTool({ name: "set_dataset", arguments: { id: created.id, name: "9bad", data: [] } });
    expect(JSON.stringify(badName.content)).toContain("invalid_dataset");

    await client.close();
  });
});
