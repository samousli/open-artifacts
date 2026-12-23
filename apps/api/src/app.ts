import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { readFileSync, existsSync } from "node:fs";
import type { AppBindings } from "./types.js";
import type { Database } from "./db/client.js";
import type { Env } from "./env.js";
import type { Storage } from "./services/storage.js";
import { resolveIdentity } from "./middleware/auth.js";
import { usageMetering } from "./middleware/usage.js";
import { rateLimit } from "./middleware/rate-limit.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { instanceRoutes } from "./routes/instance.js";
import { orgRoutes } from "./routes/orgs.js";
import { inviteRoutes } from "./routes/invites.js";
import { agentRoutes } from "./routes/agents.js";
import { oauthDeviceRoutes } from "./routes/oauth-device.js";
import { artifactRoutes } from "./routes/artifacts.js";
import { shareRoutes } from "./routes/shares.js";
import { adminRoutes } from "./routes/admin.js";
import { publicRoutes } from "./routes/public.js";
import { separateArtifactOrigin, vendorRoutes } from "./routes/vendor.js";
import { mcpRoutes } from "./routes/mcp.js";
import { userRoutes } from "./routes/users.js";
import { meRoutes } from "./routes/me.js";
import { fileRoutes, publicFileRoutes } from "./routes/files.js";

export function createApp(db: Database, env: Env, storage: Storage) {
  const app = new Hono<AppBindings>();

  app.use("*", async (c, next) => {
    c.set("db", db);
    c.set("env", env);
    c.set("storage", storage);
    c.set("requestStartedAt", Date.now());
    return next();
  });

  if (env.NODE_ENV !== "test") app.use("*", logger());

  // With a separate ARTIFACT_ORIGIN, each host serves only its own half: the artifact host gets
  // the content routes and nothing that reads the app's cookies, and the app host stops serving
  // artifact content, so it never runs under the app's origin. Matched on the Host header, which
  // the proxy passes through; the scheme is the proxy's business.
  const artifactOrigin = separateArtifactOrigin(env);
  if (artifactOrigin) {
    const artifactHost = new URL(artifactOrigin).host;
    const CONTENT = /^\/(embed|af|vendor)\/|^\/health$/;
    app.use("*", async (c, next) => {
      const path = c.req.path;
      const onArtifactHost = new URL(c.req.url).host === artifactHost;
      if (onArtifactHost ? !CONTENT.test(path) : path.startsWith("/embed/")) return c.text("Not found", 404);
      return next();
    });
  }

  app.route("/", healthRoutes);
  app.route("/", publicRoutes);
  app.route("/", vendorRoutes);
  // GET /af/:token — serves an uploaded artifact file. Public like /embed/:token, but gated on the
  // PARENT ARTIFACT's own liveness rather than any one share, since a file's URL is baked into the
  // artifact's own content and outlives any single share link (see routes/files.ts).
  app.route("/", publicFileRoutes);

  const api = new Hono<AppBindings>();
  api.use("*", resolveIdentity);
  api.use("*", usageMetering);
  api.use("*", rateLimit({ limit: 120, windowMs: 60_000 }));
  api.route("/", authRoutes);
  api.route("/", instanceRoutes);
  api.route("/", orgRoutes);
  api.route("/", inviteRoutes);
  api.route("/", agentRoutes);
  api.route("/", oauthDeviceRoutes);
  api.route("/", artifactRoutes);
  api.route("/", shareRoutes);
  api.route("/", adminRoutes);
  api.route("/", userRoutes);
  api.route("/", meRoutes);
  api.route("/", fileRoutes);

  app.route("/api/v1", api);

  // Mounted at root (not /api/v1) since MCP is its own protocol, not a REST-versioned surface —
  // same pattern as /s/:token and /embed/:token. Shares resolveIdentity/usageMetering/rateLimit
  // with the REST API so MCP traffic gets rate-limited and shows up in admin usage stats too.
  const mcp = new Hono<AppBindings>();
  mcp.use("*", resolveIdentity);
  mcp.use("*", usageMetering);
  mcp.use("*", rateLimit({ limit: 120, windowMs: 60_000 }));
  mcp.route("/", mcpRoutes);
  app.route("/", mcp);

  const webDist = new URL("../../web/dist", import.meta.url).pathname;
  if (existsSync(webDist)) {
    app.use("/*", serveStatic({ root: webDist }));
    // SPA fallback: any remaining GET that isn't a known API/public route resolves to index.html
    // so client-side routing (e.g. /activate) works on a hard refresh.
    app.get("*", (c) => c.html(readFileSync(`${webDist}/index.html`, "utf8")));
  }

  app.notFound((c) => c.json({ error: { code: "not_found", message: "Route not found" } }, 404));

  return app;
}
