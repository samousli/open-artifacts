import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AppBindings, Identity } from "../types.js";
import type { Database } from "../db/client.js";
import type { Env } from "../env.js";
import type { Storage } from "../services/storage.js";
import { requiresScope } from "../services/scopes.js";
import { actingUserId } from "../services/identity.js";
import { recordAudit } from "../services/audit.js";
import { resolveOrgScope } from "../services/org-scope.js";
import { listOrgMembershipsForUser } from "../services/orgs.js";
import { orgs as orgsTable } from "../db/schema.js";
import { specInputSchema } from "../services/spec-schema.js";
import {
  ArtifactTooLargeError,
  InvalidSpecError,
  QuotaExceededError,
  VersionConflictError,
  LifetimeExceedsMaxError,
  createArtifact,
  getArtifact,
  getCurrentVersion,
  getVersionByNumber,
  listArtifactsForOrg,
  resolveAccessForIdentity,
  softDeleteArtifact,
  updateArtifact,
  patchArtifactSpec,
  SpecPatchError,
} from "../services/artifacts.js";
import { specOpSchema } from "../services/spec-patch.js";
import { DatasetError, listDatasetSummaries, setDataset } from "../services/datasets.js";
import { createDefaultShare, createShare, listSharesForArtifact, revokeShare } from "../services/shares.js";
import { resolveArtifactCeilings, buildQuotaSnapshot } from "../services/quota.js";
import { listFilesForArtifact, deleteFile } from "../services/artifact-files.js";
import { resolveSharePolicyForRequest } from "../services/share-policy.js";
import { artifactFontSchema, artifactThemeSchema, artifactWidthSchema, resolveRequestedShareMode, shareModeSchema } from "@open-artifacts/shared";

export const mcpRoutes = new Hono<AppBindings>();

function ok(payload: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

function toolError(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Behaviour hints the MCP client can show before the agent calls a tool. Every tool here only
 * touches this instance's own database/storage, never an external system, so `openWorldHint` is
 * false throughout. `destructiveHint`/`idempotentHint` are omitted on read-only tools — the spec
 * ignores them when `readOnlyHint` is true.
 */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
/** Creates or changes something, but never removes it. `update_artifact` is not idempotent: each call appends a version. */
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
/** Removes or revokes something. Repeating the call leaves the state unchanged (second call reports not-found or re-revokes). */
const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const artifactKindSchema = z.enum(["html", "markdown", "mermaid", "svg", "spec"]);
type ArtifactKind = z.infer<typeof artifactKindSchema>;
const visibilitySchema = z.enum(["private", "org"]);

type OrgResolution = { ok: true; orgId: string } | { ok: false; result: CallToolResult };

/**
 * Resolves which team an org-scoped tool call acts on, the same way the REST API does (see
 * services/org-scope.ts). `explicitOrgId` is the tool call's own `orgId` argument; `defaultOrgId`
 * is the per-connection default carried in the MCP server's URL (see mcpRoutes.all("/mcp") below)
 * — a project's `.mcp.json` is the one place that can set that, since the server has no other way
 * to know which project a given MCP client is running in.
 */
async function resolveOrgForTool(
  db: Database,
  identity: Identity,
  explicitOrgId: string | undefined,
  defaultOrgId: string | undefined,
): Promise<OrgResolution> {
  const scope = await resolveOrgScope(db, identity, explicitOrgId ?? defaultOrgId);
  if (scope.ok) return { ok: true, orgId: scope.orgId };
  if (scope.code === "org_required") {
    return {
      ok: false,
      result: toolError(
        JSON.stringify({
          code: "org_required",
          message: "You belong to multiple teams — ask the user which one to use, then pass its id as orgId.",
          orgs: scope.orgs,
        }),
      ),
    };
  }
  return { ok: false, result: toolError("Forbidden: not a member of that team") };
}

/**
 * Builds a fresh McpServer per request, with every tool closing over the identity resolved for
 * *that* request. Cheap (just registrations, no I/O), and avoids any risk of one agent's request
 * reusing state left over from a concurrent request on a shared server instance.
 */
/** One body per artifact: `content` text of the given kind, or a `spec` object (kind 'spec'). */
function artifactBody(
  kind: ArtifactKind | undefined,
  content: string | undefined,
  spec: object | undefined,
): { ok: true; kind: ArtifactKind; content: string } | { ok: false; error: string } {
  if (spec !== undefined) {
    if (content !== undefined) return { ok: false, error: "Pass either `content` or `spec`, not both" };
    if (kind !== undefined && kind !== "spec") return { ok: false, error: `\`spec\` is only for kind 'spec' (this is '${kind}')` };
    return { ok: true, kind: "spec", content: JSON.stringify(spec, null, 2) };
  }
  if (content === undefined) return { ok: false, error: "Pass `content` (with `kind`) or `spec`" };
  if (kind === undefined) return { ok: false, error: "`kind` is required with `content`" };
  return { ok: true, kind, content };
}

function createMcpServer(
  db: Database,
  env: Env,
  storage: Storage,
  identity: Identity,
  defaultOrgId: string | undefined,
  onOrgResolved: (orgId: string) => void,
): McpServer {
  const server = new McpServer({ name: "open-artifacts", version: "0.15.0" });

  server.registerTool(
    "whoami",
    { description: "Identify the current caller: agent/personal-key identity, its teams, and what scopes it carries.", annotations: READ_ONLY },
    async (): Promise<CallToolResult> => {
      if (identity.kind === "agent") return ok({ kind: "agent", agentId: identity.agentId, orgId: identity.orgId, scopes: identity.scopes });

      const orgs = await listOrgMembershipsForUser(db, identity.userId);
      const resolvedDefault = defaultOrgId && orgs.some((o) => o.orgId === defaultOrgId) ? defaultOrgId : orgs.length === 1 ? orgs[0]!.orgId : undefined;
      if (identity.kind === "user_key") return ok({ kind: "user_key", userId: identity.userId, scopes: identity.scopes, defaultOrgId: resolvedDefault, orgs });
      return ok({ kind: "user", userId: identity.userId, defaultOrgId: resolvedDefault, orgs });
    },
  );

  server.registerTool(
    "list_orgs",
    {
      description: "List the teams this identity can act in — use this to ask the user which team to publish/list in when there's more than one.",
      annotations: READ_ONLY,
    },
    async (): Promise<CallToolResult> => {
      if (identity.kind === "agent") {
        const org = await db.query.orgs.findFirst({ where: eq(orgsTable.id, identity.orgId) });
        return ok({ orgs: org ? [{ orgId: org.id, name: org.name, slug: org.slug, kind: org.kind, role: "member" }] : [] });
      }
      return ok({ orgs: await listOrgMembershipsForUser(db, identity.userId) });
    },
  );

  server.registerTool(
    "list_artifacts",
    {
      description: "List artifacts you can read in a team.",
      annotations: READ_ONLY,
      inputSchema: { orgId: z.string().uuid().optional().describe("Team id — omit to use the connection's default team, or when you belong to only one") },
    },
    async ({ orgId }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:read")) return toolError("Missing scope: artifacts:read");
      const resolved = await resolveOrgForTool(db, identity, orgId, defaultOrgId);
      if (!resolved.ok) return resolved.result;
      onOrgResolved(resolved.orgId);

      const all = await listArtifactsForOrg(db, resolved.orgId);
      const visible = [];
      for (const artifact of all) {
        const access = await resolveAccessForIdentity(db, identity, artifact);
        if (access.read) {
          visible.push({
            id: artifact.id,
            title: artifact.title,
            kind: artifact.kind,
            visibility: artifact.visibility,
            theme: artifact.theme,
            width: artifact.width,
            font: artifact.font,
            updatedAt: artifact.updatedAt,
            expiresAt: artifact.expiresAt,
          });
        }
      }
      return ok({ artifacts: visible });
    },
  );

  server.registerTool(
    "get_artifact",
    {
      description: "Fetch an artifact's metadata and current content by id.",
      annotations: READ_ONLY,
      inputSchema: { id: z.string().uuid().describe("Artifact id") },
    },
    async ({ id }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:read")) return toolError("Missing scope: artifacts:read");
      const artifact = await getArtifact(db, id);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.read) return toolError("Forbidden: no read access to this artifact");

      const version = await getCurrentVersion(db, artifact);
      return ok({
        id: artifact.id,
        title: artifact.title,
        description: artifact.description,
        kind: artifact.kind,
        visibility: artifact.visibility,
        theme: artifact.theme,
        width: artifact.width,
        font: artifact.font,
        versionNo: version?.versionNo,
        contentHash: version?.contentHash,
        content: version?.content,
        ...(artifact.kind === "spec" ? { datasets: await listDatasetSummaries(db, artifact.id) } : {}),
        expiresAt: artifact.expiresAt,
      });
    },
  );

  const lifetimeSchema = z
    .union([z.string(), z.number()])
    .nullable()
    .optional()
    .describe(
      "How long before the artifact is permanently deleted: a number of minutes, a duration like '30m'/'12h'/'7d', or null for never. Omit to use the team's default (its maximum). Exceeding the team/instance maximum is rejected — see the returned error for the allowed limit.",
    );

  const themeDesc = "Colour theme: sand, graphite, ocean, editorial or terminal. Omit/null to inherit the team's, then the service's, theme.";
  const lockDesc = "true = viewers of a share link cannot change the theme/width/colour scheme (default false: they can).";
  const fontDesc = "Body typeface: system, inter, onest, plex-sans, source-serif or jetbrains-mono. Omit/null for the theme's own font.";
  const widthDesc = "Content width: narrow, normal, wide or full (fluid). Omit/null for the kind's default.";

  server.registerTool(
    "create_artifact",
    {
      description: "Publish a new artifact: HTML/Markdown/Mermaid/SVG as `content`, or a block page as `spec` (an object the server validates and renders; kind 'spec'). Returns its id and `url`, a link a human can open (created in the team's default mode, public unless configured otherwise; null for a 'private' artifact). Use create_share only for an extra link with a different mode, password or expiry.",
      annotations: WRITE,
      inputSchema: {
        title: z.string().min(1).max(200),
        kind: artifactKindSchema.optional().describe("Required with `content`; implied by `spec`"),
        content: z.string().min(1).optional().describe("Full content, e.g. a self-contained HTML document, or for kind 'spec' YAML/JSON spec text. Omit when passing `spec`."),
        spec: specInputSchema.optional().describe("A block page as structured data, instead of `content`"),
        description: z.string().max(2000).optional(),
        visibility: visibilitySchema.default("org").describe("'org' (default) makes it readable by everyone in your org; 'private' hides it from teammates"),
        orgId: z.string().uuid().optional().describe("Team id to publish into — omit to use the connection's default team, or when you belong to only one"),
        lifetime: lifetimeSchema,
        theme: artifactThemeSchema.nullish().describe(themeDesc),
        width: artifactWidthSchema.nullish().describe(widthDesc),
        font: artifactFontSchema.nullish().describe(fontDesc),
        lockAppearance: z.boolean().optional().describe(lockDesc),
        datasets: z
          .record(z.unknown())
          .optional()
          .describe('Spec pages only: named data. Any block field can be { "$dataset": "name", "path": "a.0.b" } (path optional) and renders that value; change it later with set_dataset, no new version'),
      },
    },
    async ({ title, kind, content, spec, description, visibility, orgId, lifetime, theme, width, font, lockAppearance, datasets }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:write")) return toolError("Missing scope: artifacts:write");
      const body = artifactBody(kind, content, spec);
      if (!body.ok) return toolError(body.error);
      const resolved = await resolveOrgForTool(db, identity, orgId, defaultOrgId);
      if (!resolved.ok) return resolved.result;
      onOrgResolved(resolved.orgId);

      try {
        const ceilings = await resolveArtifactCeilings(db, env, resolved.orgId);
        const { artifact, version } = await createArtifact(db, {
          orgId: resolved.orgId,
          identity,
          title,
          kind: body.kind,
          content: body.content,
          description,
          visibility,
          lifetime,
          theme,
          width,
          font,
          lockAppearance,
          datasets,
          ...ceilings,
        });
        await recordAudit(db, { orgId: resolved.orgId, identity, action: "artifact.create", targetType: "artifact", targetId: artifact.id });
        const share = await createDefaultShare(db, env, artifact, identity.kind === "agent" ? identity.agentId : actingUserId(identity)!);
        if (share) await recordAudit(db, { orgId: resolved.orgId, identity, action: "share.create", targetType: "share", targetId: share.id, meta: { mode: share.mode } });
        return ok({ id: artifact.id, versionNo: version.versionNo, expiresAt: artifact.expiresAt, url: share?.url ?? null, shareMode: share?.mode ?? null });
      } catch (err) {
        if (err instanceof DatasetError) return toolError(JSON.stringify({ code: "invalid_dataset", message: err.message }));
        if (err instanceof ArtifactTooLargeError) return toolError(err.message);
        if (err instanceof InvalidSpecError) return toolError(JSON.stringify({ code: "invalid_spec", message: err.message, errors: err.errors }));
        if (err instanceof QuotaExceededError) {
          return toolError(JSON.stringify({ code: "quota_exceeded", message: err.message, scope: err.scope, limitBytes: err.limitBytes, usedBytes: err.usedBytes }));
        }
        if (err instanceof LifetimeExceedsMaxError) {
          return toolError(JSON.stringify({ code: "lifetime_exceeds_max", message: err.message, maxLifetimeMinutes: err.maxMinutes }));
        }
        throw err;
      }
    },
  );

  server.registerTool(
    "update_artifact",
    {
      description: "Update an artifact's content (creates a new version, keeps history) and/or its metadata.",
      annotations: WRITE,
      inputSchema: {
        id: z.string().uuid(),
        content: z.string().min(1).optional(),
        spec: z.object({}).passthrough().optional().describe("New content for a 'spec' artifact as an object, same shape as create_artifact's `spec`. Use instead of `content`."),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).optional(),
        visibility: visibilitySchema.optional(),
        message: z.string().max(500).optional().describe("Short version note, e.g. 'fixed the Q3 numbers'"),
        ifMatchContentHash: z.string().optional().describe("Pass the contentHash from get_artifact to fail instead of clobbering a concurrent edit"),
        lifetime: lifetimeSchema,
        theme: artifactThemeSchema.nullable().optional().describe(themeDesc + " null resets to inherit."),
        width: artifactWidthSchema.nullable().optional().describe(widthDesc),
        font: artifactFontSchema.nullable().optional().describe(fontDesc),
        lockAppearance: z.boolean().optional().describe(lockDesc),
      },
    },
    async ({ id, content: contentText, spec, title, description, visibility, message, ifMatchContentHash, lifetime, theme, width, font, lockAppearance }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:write")) return toolError("Missing scope: artifacts:write");
      const artifact = await getArtifact(db, id);
      if (!artifact) return toolError("Artifact not found");
      let content = contentText;
      if (spec !== undefined) {
        const body = artifactBody(artifact.kind, contentText, spec);
        if (!body.ok) return toolError(body.error);
        content = body.content;
      }
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");

      try {
        const ceilings = await resolveArtifactCeilings(db, env, artifact.orgId);
        const lifetimePatch = lifetime !== undefined ? { requested: lifetime, maxMinutes: ceilings.maxLifetimeMinutes } : undefined;
        const contentPatch =
          content !== undefined ? { text: content, message, maxArtifactSizeBytes: ceilings.maxArtifactSizeBytes, quota: ceilings.quota } : undefined;
        const result = await updateArtifact(db, id, { title, description, visibility, theme, width, font, lockAppearance, identity, ifMatchContentHash, lifetime: lifetimePatch, content: contentPatch });
        await recordAudit(db, { orgId: artifact.orgId, identity, action: "artifact.update", targetType: "artifact", targetId: id });
        return ok({ id, newVersionNo: result.version?.versionNo, expiresAt: result.artifact.expiresAt });
      } catch (err) {
        if (err instanceof VersionConflictError) return toolError(`Version conflict: ${err.message}. Call get_artifact again to see the latest content.`);
        if (err instanceof ArtifactTooLargeError) return toolError(err.message);
        if (err instanceof InvalidSpecError) return toolError(JSON.stringify({ code: "invalid_spec", message: err.message, errors: err.errors }));
        if (err instanceof QuotaExceededError) {
          return toolError(JSON.stringify({ code: "quota_exceeded", message: err.message, scope: err.scope, limitBytes: err.limitBytes, usedBytes: err.usedBytes }));
        }
        if (err instanceof LifetimeExceedsMaxError) {
          return toolError(JSON.stringify({ code: "lifetime_exceeds_max", message: err.message, maxLifetimeMinutes: err.maxMinutes }));
        }
        throw err;
      }
    },
  );

  server.registerTool(
    "patch_spec",
    {
      description:
        "Edit blocks of a 'spec' artifact without resending the page. Ops run in order and make one new version. " +
        "Target a block by its `id` or by path (/blocks/2/items/0/blocks/1). merge sets fields (null removes one); " +
        "insert and move take exactly one of before, after, into (a block list path, optional index). " +
        "Paths are resolved when each op runs, after earlier ops. Call with ops: [] to get the outline (every block's path, type, id, title).",
      annotations: WRITE,
      inputSchema: {
        id: z.string().uuid(),
        ops: z.array(specOpSchema).max(200),
        message: z.string().max(500).optional().describe("Short version note"),
        ifMatchContentHash: z.string().optional().describe("Fail instead of applying to a version other than this one"),
      },
    },
    async ({ id, ops, message, ifMatchContentHash }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:write")) return toolError("Missing scope: artifacts:write");
      const artifact = await getArtifact(db, id);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");
      try {
        const ceilings = await resolveArtifactCeilings(db, env, artifact.orgId);
        const result = await patchArtifactSpec(db, artifact, {
          ops,
          message,
          identity,
          ifMatchContentHash,
          maxArtifactSizeBytes: ceilings.maxArtifactSizeBytes,
          quota: ceilings.quota,
        });
        if (ops.length) await recordAudit(db, { orgId: artifact.orgId, identity, action: "artifact.update", targetType: "artifact", targetId: id });
        return ok({ id, ...result });
      } catch (err) {
        if (err instanceof SpecPatchError) return toolError(JSON.stringify({ code: "invalid_patch", errors: err.errors }));
        if (err instanceof VersionConflictError) return toolError(`Version conflict: ${err.message}. Call patch_spec with ops: [] to see the latest outline.`);
        if (err instanceof ArtifactTooLargeError) return toolError(err.message);
        if (err instanceof InvalidSpecError) return toolError(JSON.stringify({ code: "invalid_spec", message: err.message, errors: err.errors }));
        if (err instanceof QuotaExceededError) {
          return toolError(JSON.stringify({ code: "quota_exceeded", message: err.message, scope: err.scope, limitBytes: err.limitBytes, usedBytes: err.usedBytes }));
        }
        throw err;
      }
    },
  );

  server.registerTool(
    "set_dataset",
    {
      description:
        "Replace one named dataset of a 'spec' page (data: null deletes it). Blocks that reference it with { \"$dataset\": name } show the new data on the next view; no new version is made. " +
        "Refused, with the compiler's errors, if the current page would no longer render with it.",
      annotations: WRITE,
      inputSchema: {
        id: z.string().uuid(),
        name: z.string().min(1).max(64),
        data: z.unknown().describe("Any JSON value; null deletes the dataset"),
      },
    },
    async ({ id, name, data }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:write")) return toolError("Missing scope: artifacts:write");
      const artifact = await getArtifact(db, id);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");
      if (data === undefined) return toolError("data is required (null deletes the dataset)");
      try {
        const ceilings = await resolveArtifactCeilings(db, env, artifact.orgId);
        const result = await setDataset(db, artifact, { name, data, identity, maxArtifactSizeBytes: ceilings.maxArtifactSizeBytes, quota: ceilings.quota });
        await recordAudit(db, { orgId: artifact.orgId, identity, action: "artifact.update", targetType: "artifact", targetId: id, meta: { dataset: name } });
        return ok({ id, ...result });
      } catch (err) {
        if (err instanceof DatasetError) return toolError(JSON.stringify({ code: "invalid_dataset", message: err.message }));
        if (err instanceof InvalidSpecError) return toolError(JSON.stringify({ code: "invalid_spec", message: err.message, errors: err.errors }));
        if (err instanceof QuotaExceededError) {
          return toolError(JSON.stringify({ code: "quota_exceeded", message: err.message, scope: err.scope, limitBytes: err.limitBytes, usedBytes: err.usedBytes }));
        }
        throw err;
      }
    },
  );

  server.registerTool(
    "delete_artifact",
    { description: "Delete an artifact.", annotations: DESTRUCTIVE, inputSchema: { id: z.string().uuid() } },
    async ({ id }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:delete")) return toolError("Missing scope: artifacts:delete");
      const artifact = await getArtifact(db, id);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.delete) return toolError("Forbidden: no delete access to this artifact");

      await softDeleteArtifact(db, id);
      await recordAudit(db, { orgId: artifact.orgId, identity, action: "artifact.delete", targetType: "artifact", targetId: id });
      return ok({ deleted: true });
    },
  );

  server.registerTool(
    "get_storage_quota",
    {
      description:
        "Check remaining storage quota before deciding whether to upload a file to an artifact. Call this " +
        "BEFORE attaching a file — this tool cannot upload one itself (uploading is a binary/multipart " +
        "operation, done via the REST API or the CLI's `oa files upload`, not over this text protocol); use " +
        "it only to decide whether the upload is worth attempting and to size it against `maxFileBytes`. " +
        "`limitBytes: null` means unlimited.",
      annotations: READ_ONLY,
      inputSchema: {
        orgId: z.string().uuid().optional().describe("Team id — omit to use the connection's default team, or when you belong to only one"),
        artifactId: z.string().uuid().optional().describe("Narrow the answer to one artifact's own remaining quota, in addition to the team-wide number"),
      },
    },
    async ({ orgId, artifactId }): Promise<CallToolResult> => {
      let resolvedOrgId: string;
      if (artifactId) {
        const artifact = await getArtifact(db, artifactId);
        if (!artifact) return toolError("Artifact not found");
        const access = await resolveAccessForIdentity(db, identity, artifact);
        if (!access.read) return toolError("Forbidden: no read access to this artifact");
        resolvedOrgId = artifact.orgId;
      } else {
        const resolved = await resolveOrgForTool(db, identity, orgId, defaultOrgId);
        if (!resolved.ok) return resolved.result;
        resolvedOrgId = resolved.orgId;
      }
      onOrgResolved(resolvedOrgId);
      return ok(await buildQuotaSnapshot(db, env, resolvedOrgId, storage.enabled, artifactId));
    },
  );

  server.registerTool(
    "list_artifact_files",
    { description: "List files uploaded and attached to an artifact.", annotations: READ_ONLY, inputSchema: { artifactId: z.string().uuid() } },
    async ({ artifactId }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:read")) return toolError("Missing scope: artifacts:read");
      const artifact = await getArtifact(db, artifactId);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.read) return toolError("Forbidden: no read access to this artifact");

      const files = await listFilesForArtifact(db, artifactId);
      return ok({
        files: files.map((f) => ({ id: f.id, name: f.name, contentType: f.contentType, sizeBytes: f.sizeBytes, createdAt: f.createdAt, url: `/af/${f.token}` })),
      });
    },
  );

  server.registerTool(
    "delete_artifact_file",
    {
      description: "Delete one file previously attached to an artifact.",
      annotations: DESTRUCTIVE,
      inputSchema: { artifactId: z.string().uuid(), fileId: z.string().uuid() },
    },
    async ({ artifactId, fileId }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "artifacts:write")) return toolError("Missing scope: artifacts:write");
      const artifact = await getArtifact(db, artifactId);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");

      const deleted = await deleteFile(db, artifactId, fileId);
      if (!deleted) return toolError("File not found");
      await recordAudit(db, { orgId: artifact.orgId, identity, action: "artifact.file_delete", targetType: "artifact", targetId: artifactId, meta: { fileId, name: deleted.name } });
      return ok({ deleted: true });
    },
  );

  server.registerTool(
    "create_share",
    {
      description:
        "Create a link to an artifact that a human can open in a browser. Omit `mode` to use the " +
        "team's configured default (usually 'team') — that is almost always the right choice; only " +
        "name a mode when the human asked for that specific kind of link. The response echoes back " +
        "the mode that was actually used.",
      annotations: WRITE,
      inputSchema: {
        artifactId: z.string().uuid(),
        mode: shareModeSchema
          .optional()
          .describe(
            "Omit to use the team's default. 'team' = only logged-in members of the artifact's team can open it, no " +
              "password needed. 'password' = anyone with the link and the password. 'public' = anyone with the link, " +
              "no login or password — the team or instance may forbid this, returning public_shares_forbidden.",
          ),
        label: z.string().max(100).optional().describe("Optional internal name shown only to managers in the 'Sharing' table, never to a visitor of the link"),
        password: z.string().min(4).max(200).optional(),
        expires: z.union([z.string(), z.number()]).optional().describe("e.g. '7d', '12h', or omit for never"),
        versionNo: z.number().int().positive().optional().describe("Pin the link to a specific version instead of always showing the latest"),
      },
    },
    async ({ artifactId, mode, label, password, expires, versionNo }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "shares:write")) return toolError("Missing scope: shares:write");
      const artifact = await getArtifact(db, artifactId);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");

      const policy = await resolveSharePolicyForRequest(db, env, artifact.orgId);
      const resolved = resolveRequestedShareMode(mode, policy);
      if (!resolved.ok) {
        return toolError(
          JSON.stringify({
            code: "public_shares_forbidden",
            message: "Public links are disabled for this team",
            allowedModes: policy.allowedModes,
            defaultShareMode: policy.defaultShareMode,
          }),
        );
      }
      if (resolved.mode === "password" && !password) return toolError("password is required when mode is 'password'");

      let pinnedVersionId: string | undefined;
      if (versionNo) {
        const version = await getVersionByNumber(db, artifactId, versionNo);
        if (!version) return toolError(`Version ${versionNo} not found`);
        pinnedVersionId = version.id;
      }

      const createdBy = identity.kind === "agent" ? identity.agentId : actingUserId(identity)!;
      const share = await createShare(db, { artifactId, mode: resolved.mode, label, password, expires, pinnedVersionId, createdBy, title: artifact.title });
      await recordAudit(db, { orgId: artifact.orgId, identity, action: "share.create", targetType: "share", targetId: share.id, meta: { mode: share.mode } });
      return ok({ id: share.id, url: `${env.APP_ORIGIN}/s/${share.token}`, mode: share.mode, expiresAt: share.expiresAt });
    },
  );

  server.registerTool(
    "list_shares",
    { description: "List share links created for an artifact.", annotations: READ_ONLY, inputSchema: { artifactId: z.string().uuid() } },
    async ({ artifactId }): Promise<CallToolResult> => {
      const artifact = await getArtifact(db, artifactId);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");

      const list = await listSharesForArtifact(db, artifactId);
      return ok({
        shares: list.map((s) => ({
          id: s.id,
          mode: s.mode,
          label: s.label,
          url: `${env.APP_ORIGIN}/s/${s.token}`,
          viewCount: s.viewCount,
          managerViewCount: s.managerViewCount,
          expiresAt: s.expiresAt,
          revokedAt: s.revokedAt,
        })),
      });
    },
  );

  server.registerTool(
    "revoke_share",
    { description: "Revoke a share link so it stops working.", annotations: DESTRUCTIVE, inputSchema: { shareId: z.string().uuid() } },
    async ({ shareId }): Promise<CallToolResult> => {
      if (!requiresScope(identity, "shares:write")) return toolError("Missing scope: shares:write");
      const share = await db.query.shares.findFirst({ where: (s, { eq }) => eq(s.id, shareId) });
      if (!share) return toolError("Share not found");
      const artifact = await getArtifact(db, share.artifactId);
      if (!artifact) return toolError("Artifact not found");
      const access = await resolveAccessForIdentity(db, identity, artifact);
      if (!access.write) return toolError("Forbidden: no write access to this artifact");

      await revokeShare(db, shareId);
      await recordAudit(db, { orgId: artifact.orgId, identity, action: "share.revoke", targetType: "share", targetId: shareId });
      return ok({ revoked: true });
    },
  );

  return server;
}

/**
 * Identity is resolved by the shared `resolveIdentity` middleware (same Bearer-key verification
 * the REST API uses), which also means MCP traffic gets rate-limited and shows up in the admin
 * dashboard's API-activity stats for free. MCP servers speak agent-to-agent, not browser-to-
 * server, so point any MCP client's remote server config at `<APP_ORIGIN>/mcp` with
 * `Authorization: Bearer oa_live_...` — a session cookie won't do anything useful here, since
 * every tool below expects an agent or personal-key identity.
 *
 * An agent key is already locked to one team. A personal key spans every team its holder belongs
 * to, so a per-connection default team can be set via `?orgId=<uuid>` (or an `X-OA-Org` header) in
 * the MCP server URL a project's `.mcp.json` points at — the server has no other way to learn
 * which project a given MCP client is running in. Individual tools can still override it per call.
 */
mcpRoutes.all("/mcp", async (c) => {
  const identity = c.get("identity");
  if (!identity) {
    const keyError = c.get("apiKeyError");
    const code = keyError === "expired" ? "key_expired" : keyError === "revoked" ? "key_revoked" : "unauthorized";
    return c.json({ error: { code, message: "Authorization: Bearer <api key> is required" } }, 401);
  }

  const defaultOrgId = c.req.query("orgId") || c.req.header("x-oa-org") || undefined;
  const server = createMcpServer(c.get("db"), c.get("env"), c.get("storage"), identity, defaultOrgId, (orgId) => c.set("resolvedOrgId", orgId));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: no session to track across requests
    enableJsonResponse: true, // plain JSON responses over SSE — every tool call here is quick
  });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});
