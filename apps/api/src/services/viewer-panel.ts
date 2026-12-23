import { eq } from "drizzle-orm";
import type { EffectiveSharePolicy } from "@open-artifacts/shared";
import type { Database } from "../db/client.js";
import { orgs, type artifacts, type shares } from "../db/schema.js";
import { listVersionSummaries } from "./artifacts.js";
import { getActorDisplayName } from "./identity.js";
import type { ResolvedDisplayVersion } from "./viewer-version.js";
import type { ViewerContext } from "./viewer-context.js";
import type { ViewerShellModel, ViewerVersionEntry } from "../views/viewer-shell.js";

const VERSION_LIST_LIMIT = 50;

export interface BuildViewerModelInput {
  token: string;
  share: typeof shares.$inferSelect;
  artifact: typeof artifacts.$inferSelect;
  resolved: ResolvedDisplayVersion;
  ctx: ViewerContext;
  /** The team's effective share policy — only ever read on the manager branch (the visibility
   *  control's disabled/enabled options), so the caller resolves and passes it in rather than this
   *  function querying it unconditionally for every anon/member render. */
  policy?: EffectiveSharePolicy;
  /** What the viewer may restyle, or `null` for nothing (locked by the author / content doesn't respond). */
  restyle: { theme: boolean; width: boolean } | null;
  /** Set when artifact content is served from ARTIFACT_ORIGIN: where, and the ticket that admits this viewer there. */
  embed?: { origin: string; ticket: string };
}

function urls(token: string, versionNo: number, embed?: { origin: string; ticket: string }) {
  const t = encodeURIComponent(token);
  return {
    canonicalHref: `/s/${t}`,
    embedSrc: embed ? `${embed.origin}/embed/${t}?v=${versionNo}&k=${encodeURIComponent(embed.ticket)}` : `/embed/${t}?v=${versionNo}`,
    downloadHref: `/s/${t}/download?v=${versionNo}`,
  };
}

/**
 * Assembles the `ViewerShellModel` the panel is rendered from. Which fields get populated is
 * gated purely by `ctx.audience`: an `anon` viewer's branch never even queries the author/team/
 * version-list data, both as an efficiency measure and as a second guarantee (on top of the
 * `ViewerShellModel` union's typing) that nothing extra ends up in memory to leak by mistake.
 */
export async function buildViewerModel(db: Database, input: BuildViewerModelInput): Promise<ViewerShellModel> {
  const { token, share, artifact, resolved, ctx, policy, restyle, embed } = input;
  const version = resolved.version;
  const { canonicalHref, embedSrc, downloadHref } = urls(token, version.versionNo, embed);

  const base = {
    title: artifact.title,
    kind: artifact.kind,
    versionNo: version.versionNo,
    versionDate: version.createdAt,
    embedSrc,
    downloadHref,
    canonicalHref,
    restyle,
  };

  if (ctx.audience === "anon") {
    return { audience: "anon", ...base };
  }

  const [authorName, org] = await Promise.all([
    getActorDisplayName(db, artifact.ownerType, artifact.ownerId),
    db.query.orgs.findFirst({ where: eq(orgs.id, artifact.orgId), columns: { name: true } }),
  ]);
  const memberFields = {
    authorName: authorName ?? "Deleted user",
    orgName: org?.name ?? "Unknown team",
    // Possible on a `team` share: membership grants access independent of the visibility matrix,
    // so a non-owner member can land here with `access.read === false` on a `private` artifact —
    // a cabinet link would just 403 for them. Omit it rather than ship a dead link.
    cabinetHref: ctx.access.read ? `/t/${artifact.orgId}/artifacts/${artifact.id}` : null,
  };

  if (ctx.audience === "member") {
    return { audience: "member", ...base, ...memberFields };
  }

  // audience === "manager": write access always implies read access (resolveOrgArtifactAccess
  // never grants write without read), so cabinetHref is never null here.
  if (!policy) throw new Error("buildViewerModel: policy is required on the manager branch");
  const summaries = await listVersionSummaries(db, artifact.id, VERSION_LIST_LIMIT + 1);
  const versionsTruncated = summaries.length > VERSION_LIST_LIMIT;
  const versions: ViewerVersionEntry[] = summaries.slice(0, VERSION_LIST_LIMIT).map((v) => ({
    versionNo: v.versionNo,
    createdAt: v.createdAt,
    message: v.message,
    isCurrent: v.id === artifact.currentVersionId,
    isPinned: v.id === share.pinnedVersionId,
    isActive: v.versionNo === version.versionNo,
    href: `/s/${encodeURIComponent(token)}?v=${v.versionNo}`,
  }));

  return {
    audience: "manager",
    ...base,
    ...memberFields,
    cabinetHref: memberFields.cabinetHref ?? `/t/${artifact.orgId}/artifacts/${artifact.id}`,
    description: artifact.description ?? null,
    versionMessage: version.message,
    sizeBytes: version.sizeBytes,
    expiresAt: artifact.expiresAt,
    viewCount: share.viewCount,
    versions,
    versionsTruncated,
    nonDefaultNotice: resolved.requestedApplied ? { canonicalHref } : null,
    shareId: share.id,
    shareMode: share.mode,
    // `policy` is only ever passed in on this branch (see BuildViewerModelInput) — falling back to
    // the share's own current mode would be wrong when it's `public` on a team that has since
    // forbidden public links, so absence is a caller bug, not something to paper over silently.
    allowedModes: policy!.allowedModes,
  };
}
