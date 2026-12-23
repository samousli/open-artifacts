import { Hono, type Context } from "hono";
import { setCookie, getCookie } from "hono/cookie";
import { nanoid } from "nanoid";
import {
  buildEmbedCsp,
  buildViewerShellCsp,
  isArtifactScheme,
  isArtifactThemeId,
  isArtifactWidth,
} from "@open-artifacts/shared";
import type { AppBindings } from "../types.js";
import { ownOrigins, separateArtifactOrigin } from "./vendor.js";
import { getShareByToken, incrementShareViewCount, checkShareAccess, listPublicArtifacts } from "../services/shares.js";
import { verifySecret } from "../services/crypto.js";
import { getArtifactWithLiveness } from "../services/artifacts.js";
import { renderArtifactHtml } from "../services/render.js";
import { issueEmbedTicket, verifyEmbedTicket } from "../services/embed-ticket.js";
import { loadDatasets } from "../services/datasets.js";
import { resolveArtifactAppearance } from "../services/artifact-appearance.js";
import { isRestylable, type RenderAppearance } from "../services/render.js";
import { recordArtifactView } from "../services/analytics.js";
import { hashIp } from "../services/audit.js";
import { getInstanceSettings, defaultInstanceSettings } from "../services/settings.js";
import { resolveSharePolicyForRequest } from "../services/share-policy.js";
import { unlockCookieName, isUnlocked, grantUnlock, UNLOCK_TTL_MS } from "../services/share-unlock.js";
import { resolveViewerContext } from "../services/viewer-context.js";
import { parseVersionParam, resolveDisplayVersion } from "../services/viewer-version.js";
import { buildViewerModel } from "../services/viewer-panel.js";
import { contentDispositionValue } from "../services/download-name.js";
import { renderViewerShell, renderPasswordFormPage, renderRestrictedPage, renderErrorPage, renderGalleryPage, type GalleryEntry } from "../views/viewer-shell.js";
import { VIEWER_STRINGS } from "../views/viewer-i18n.js";

export const publicRoutes = new Hono<AppBindings>();

/** Minimal, dependency-free error page for `/embed/:token` — deliberately NOT the viewer-shell
 *  template: this response is served under `buildEmbedCsp`'s policy (meant for artifact content,
 *  not for the app's own chrome) and is only ever meant to be seen inside the `/s/:token` iframe. */
function embedErrorPage(message: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Unavailable</title></head><body style="font-family:sans-serif;padding:2rem;color:#444;">${message}</body></html>`;
}

/**
 * Bundles the two checks every `/s/:token` route needs before it can decide what to show: does
 * this viewer pass the share's own access matrix (mode/password/team-membership — independent of
 * anything below), and separately, how much can they manage (gates the viewer panel's detail level
 * and whether `?v=` is honored). Kept together only because every route below needs both; they
 * never influence each other — see `services/viewer-context.ts`.
 */
async function resolveShareAndAccess(c: Context<AppBindings>, token: string) {
  const db = c.get("db");
  const share = await getShareByToken(db, token);
  if (!share) return { share: null };

  const { artifact, liveness } = await getArtifactWithLiveness(db, share.artifactId);
  if (liveness === "missing" || !artifact) return { share, artifact: null, liveness };
  if (liveness !== "live") return { share, artifact, liveness };

  const ctx = await resolveViewerContext(c, artifact);
  const unlocked = share.mode === "password" ? isUnlocked(share.token, getCookie(c, unlockCookieName(share.token))) : false;
  const access = await checkShareAccess(share, { unlocked, viewer: ctx.viewer });
  return { share, artifact, liveness, ctx, access };
}

publicRoutes.get("/gallery", async (c) => {
  const nonce = nanoid(16);
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Content-Security-Policy", buildViewerShellCsp({ nonce }));
  const entries = (await listPublicArtifacts(c.get("db"))) as GalleryEntry[];
  return c.html(renderGalleryPage(entries, nonce));
});

publicRoutes.get("/s/:token", async (c) => {
  const token = c.req.param("token");
  const nonce = nanoid(16);
  c.header("Cache-Control", "private, no-store");
  c.header("Vary", "Cookie, Accept-Language");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  const str = VIEWER_STRINGS;

  const result = await resolveShareAndAccess(c, token);
  if (!result.share) {
    c.header("Content-Security-Policy", buildViewerShellCsp({ nonce }));
    return c.html(renderErrorPage(str.notFound, nonce), 404);
  }
  if (!result.artifact) {
    c.header("Content-Security-Policy", buildViewerShellCsp({ nonce }));
    return c.html(renderErrorPage(str.notFound, nonce), 404);
  }
  if (result.liveness !== "live") {
    c.header("Content-Security-Policy", buildViewerShellCsp({ nonce }));
    return c.html(renderErrorPage(str.noLongerAvailable, nonce), 410);
  }
  const { share, artifact, ctx, access } = result;

  if (!access.allowed) {
    switch (access.reason) {
      case "revoked":
      case "expired":
        c.header("Content-Security-Policy", buildViewerShellCsp({ nonce }));
        return c.html(renderErrorPage(str.noLongerAvailable, nonce), 410);
      case "password_required":
      case "password_incorrect":
        c.header("Content-Security-Policy", buildViewerShellCsp({ nonce, allowConnectSelf: true }));
        return c.html(renderPasswordFormPage(nonce));
      case "login_required": {
        const wantsHtml = (c.req.header("accept") ?? "").includes("text/html");
        if (!wantsHtml) return c.json({ error: { code: "login_required" } }, 401);
        return c.redirect(`/login?next=${encodeURIComponent(`/s/${token}`)}`, 302);
      }
      case "not_a_member": {
        c.header("Content-Security-Policy", buildViewerShellCsp({ nonce }));
        const loginUrl = `/login?next=${encodeURIComponent(`/s/${token}`)}`;
        return c.html(renderRestrictedPage(loginUrl, nonce), 403);
      }
    }
  }

  const db = c.get("db");
  const requested = parseVersionParam(c.req.query("v"));
  const resolved = await resolveDisplayVersion(db, artifact, share, requested, ctx.canManage);
  // `connect-src 'self'` only for a manager — they're the only audience whose panel has anything to
  // fetch (the visibility control's `PATCH /api/v1/shares/:id`). Anonymous and member renders keep
  // 'none'; this response is `private, no-store` with `Vary: Cookie`, so there's no cache-confusion
  // risk in varying it per viewer.
  const env = c.get("env");
  const artifactOrigin = separateArtifactOrigin(env);
  c.header("Content-Security-Policy", buildViewerShellCsp({ nonce, allowConnectSelf: ctx.canManage, frameOrigin: artifactOrigin ?? undefined }));
  if (!resolved) return c.html(renderErrorPage(str.noContent, nonce), 404);

  // Only the manager branch renders the visibility control, so only it needs the team's share
  // policy (whether `public` is currently choosable) — an extra DB read the anon/member majority
  // of this route's traffic never pays for.
  const policy = ctx.canManage ? await resolveSharePolicyForRequest(db, c.get("env"), artifact.orgId) : undefined;
  // The picker is offered only when the author hasn't locked the look and the content responds to it.
  const restyle = artifact.lockAppearance ? null : isRestylable(artifact.kind, resolved.version.content);
  // The artifact origin never sees this origin's cookies, so it is handed the outcome instead.
  const embed = artifactOrigin ? { origin: artifactOrigin, ticket: issueEmbedTicket(env.SESSION_SECRET, { shareId: share.id, canManage: ctx.canManage }) } : undefined;
  const vm = await buildViewerModel(db, { token, share, artifact, resolved, ctx, policy, restyle, embed });
  return c.html(renderViewerShell(vm, nonce));
});

publicRoutes.post("/s/:token/unlock", async (c) => {
  const db = c.get("db");
  const token = c.req.param("token");
  const share = await getShareByToken(db, token);
  if (!share) return c.json({ error: { code: "not_found" } }, 404);
  if (share.revokedAt !== null || (share.expiresAt !== null && share.expiresAt.getTime() <= Date.now())) {
    return c.json({ error: { code: "gone" } }, 410);
  }
  // A team/public share has no password step at all — unlocking one is meaningless, not a no-op
  // "success" (the old behavior here silently returned `{ ok: true }` for any non-password mode).
  if (share.mode !== "password") return c.json({ error: { code: "not_password_mode" } }, 400);
  if (!share.passwordHash) return c.json({ error: { code: "gone" } }, 410);

  const body = await c.req.json().catch(() => ({}));
  const password = typeof body.password === "string" ? body.password : "";
  const ok = await verifySecret(password, share.passwordHash);
  if (!ok) return c.json({ error: { code: "invalid_password" } }, 401);

  const expiresAtMs = Math.min(Date.now() + UNLOCK_TTL_MS, share.expiresAt ? share.expiresAt.getTime() : Infinity);
  const secret = grantUnlock(token, expiresAtMs);
  setCookie(c, unlockCookieName(token), secret, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: Math.max(1, Math.floor((expiresAtMs - Date.now()) / 1000)),
  });
  return c.json({ ok: true });
});

publicRoutes.get("/embed/:token", async (c) => {
  const db = c.get("db");
  const env = c.get("env");
  const token = c.req.param("token");

  const settings = await getInstanceSettings(db, defaultInstanceSettings(env));
  // A cross-origin embed of a `team` share fails closed twice over regardless of the checks
  // below: `frame-ancestors` here only ever allows APP_ORIGIN, and even if it didn't, the
  // `oa_session`/unlock cookies are SameSite=Lax so they never ride along on a cross-site load.
  const assetOrigin = c.get("storage").enabled ? (env.ARTIFACT_ORIGIN ?? env.APP_ORIGIN) : undefined;
  c.header("Content-Security-Policy", buildEmbedCsp({ ownOrigins: ownOrigins(env), scriptAllowlist: settings.cdnAllowlist, frameAncestor: env.APP_ORIGIN, assetOrigin }));
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "private, no-store");
  c.header("Vary", "Cookie");

  const result = await resolveShareAndAccess(c, token);
  if (!result.share) return c.html(embedErrorPage("Not found."), 404);
  if (!result.artifact) return c.html(embedErrorPage("Not found."), 404);
  if (result.liveness !== "live") return c.html(embedErrorPage("This link is no longer available."), 410);
  const { share, artifact } = result;
  let { ctx, access } = result;

  // On ARTIFACT_ORIGIN no cookie arrives; the shell's ticket says what it decided for this viewer.
  // It never revives a revoked or expired link: those reasons are checked again below.
  const grant = separateArtifactOrigin(env) ? verifyEmbedTicket(env.SESSION_SECRET, c.req.query("k"), share.id) : null;
  if (grant) {
    if (!access.allowed && access.reason !== "revoked" && access.reason !== "expired") access = { allowed: true };
    if (grant.canManage) ctx = { ...ctx, canManage: true, audience: "manager" };
  }

  if (!access.allowed) {
    if (access.reason === "revoked" || access.reason === "expired") return c.html(embedErrorPage("This link is no longer available."), 410);
    // /embed/:token is only ever loaded inside the /s/:token iframe, never navigated to directly —
    // there is no sensible redirect target here for `login_required`, so it's a flat 403 too.
    return c.html(embedErrorPage("Access denied."), 403);
  }

  const requested = parseVersionParam(c.req.query("v"));
  const resolved = await resolveDisplayVersion(db, artifact, share, requested, ctx.canManage);
  if (!resolved) return c.html(embedErrorPage("No content available."), 404);

  // A manager (owner/team admin/superadmin) browsing their own versions shouldn't inflate the
  // audience-facing view count they're the one reading — see the "Changed" note in CHANGELOG —
  // so their visits land in `managerViewCount` instead of `viewCount`, and never in the
  // `artifact_views` analytics table (which is meant to describe the actual audience only).
  // `r=1` marks a re-render the viewer asked for with the style picker (same visit, new look); it
  // must not count as another view in either counter.
  if (c.req.query("r") !== "1") {
    if (!ctx.canManage) {
      const ip = c.req.header("x-forwarded-for");
      recordArtifactView(db, {
        artifactId: artifact.id,
        shareId: share.id,
        ipHash: ip ? hashIp(ip, env.IP_HASH_SALT) : undefined,
        uaHash: c.req.header("user-agent") ? hashIp(c.req.header("user-agent")!, env.IP_HASH_SALT) : undefined,
        referer: c.req.header("referer"),
      }).catch((err) => console.error("failed to record view:", err));
    }
    incrementShareViewCount(db, share.id, { manager: ctx.canManage }).catch((err) => console.error("failed to bump view count:", err));
  }

  const stored = await resolveArtifactAppearance(db, artifact, settings);
  const appearance: RenderAppearance = { ...stored, scheme: null };
  // A viewer's own choice (kept in their browser, sent by the shell) sits on top of the author's,
  // unless the author locked the look. Values are matched against fixed lists, never echoed.
  if (!artifact.lockAppearance) {
    const q = c.req.query();
    if (isArtifactThemeId(q.theme)) appearance.theme = q.theme;
    if (isArtifactWidth(q.width)) appearance.width = q.width;
    if (isArtifactScheme(q.scheme)) appearance.scheme = q.scheme;
  }
  const datasets = artifact.kind === "spec" ? await loadDatasets(db, artifact.id) : undefined;
  return c.html(renderArtifactHtml(artifact.kind, resolved.version.content, appearance, datasets));
});

/**
 * "Download source" — deliberately available to every audience, including anonymous visitors: for
 * `html`/`svg` this is exactly the bytes already visible via "view source" on the rendered
 * `/embed/:token` frame, so restricting it would be theater, not a real barrier.
 *
 * Every `kind` is served as `text/plain`, never as `text/html` or `image/svg+xml` — an artifact's
 * `kind: "html"` content is arbitrary author-supplied script; serving it back as `text/html` from
 * this app's own origin would execute it there, with access to `oa_session` via
 * `fetch(..., {credentials:'include'})`. That's exactly what the sandboxed `/embed` iframe and its
 * CSP exist to prevent (see `apps/api/e2e/sandbox-security.spec.ts`) — this route must not
 * reintroduce the same hole through a different door.
 */
publicRoutes.get("/s/:token/download", async (c) => {
  const token = c.req.param("token");
  const result = await resolveShareAndAccess(c, token);
  if (!result.share) return c.text("Not found.", 404);
  if (!result.artifact) return c.text("Not found.", 404);
  if (result.liveness !== "live") return c.text("This link is no longer available.", 410);
  const { share, artifact, ctx, access } = result;

  if (!access.allowed) {
    if (access.reason === "revoked" || access.reason === "expired") return c.text("This link is no longer available.", 410);
    if (access.reason === "password_required" || access.reason === "password_incorrect") return c.text("Password required.", 403);
    if (access.reason === "login_required") return c.text("Login required.", 401);
    return c.text("Access denied.", 403);
  }

  const db = c.get("db");
  const requested = parseVersionParam(c.req.query("v"));
  const resolved = await resolveDisplayVersion(db, artifact, share, requested, ctx.canManage);
  if (!resolved) return c.text("No content available.", 404);

  return c.body(resolved.version.content, 200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Disposition": contentDispositionValue(artifact.title, artifact.kind, resolved.version.versionNo),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  });
});
