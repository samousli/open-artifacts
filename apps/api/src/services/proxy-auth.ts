import { randomBytes } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { eq } from "drizzle-orm";
import { users } from "../db/schema.js";
import type { Env } from "../env.js";
import type { AppBindings, Identity } from "../types.js";
import { EmailAlreadyRegisteredError, registerUser } from "./users.js";

export type ProxyAuth = { emailHeader: string; nameHeader?: string; trusted: BlockList; autoCreate: boolean; appOrigin: string };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const EMAIL = /^[^\s@]+@[^\s@]+$/;

function trustedList(spec: string): BlockList {
  const list = new BlockList();
  for (const entry of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [addr, bits] = entry.split("/");
    const family = isIP(addr ?? "");
    if (!family) throw new Error(`PROXY_AUTH_TRUSTED_PROXIES: "${entry}" is not an IP or CIDR`);
    const type = family === 4 ? "ipv4" : "ipv6";
    if (bits === undefined) list.addAddress(addr!, type);
    else list.addSubnet(addr!, Number(bits), type);
  }
  return list;
}

const configs = new WeakMap<Env, ProxyAuth | null>();

/** The proxy-auth settings for this env, or null when the feature is off. Parsed once per env. */
export function proxyAuthConfig(env: Env): ProxyAuth | null {
  if (!configs.has(env)) {
    configs.set(
      env,
      env.PROXY_AUTH_EMAIL_HEADER
        ? {
            emailHeader: env.PROXY_AUTH_EMAIL_HEADER,
            nameHeader: env.PROXY_AUTH_NAME_HEADER,
            trusted: trustedList(env.PROXY_AUTH_TRUSTED_PROXIES ?? ""),
            autoCreate: env.PROXY_AUTH_AUTO_CREATE,
            appOrigin: new URL(env.APP_ORIGIN).origin,
          }
        : null,
    );
  }
  return configs.get(env)!;
}

/** The TCP peer, never a forwarded-for header: only the connection itself proves it came from the proxy. */
function peerAddress(c: Context<AppBindings>): string | undefined {
  try {
    const address = getConnInfo(c).remote.address;
    return address?.startsWith("::ffff:") && isIP(address.slice(7)) === 4 ? address.slice(7) : address;
  } catch {
    return undefined;
  }
}

function isTrustedPeer(cfg: ProxyAuth, address: string | undefined): boolean {
  const family = address ? isIP(address) : 0;
  return !!family && cfg.trusted.check(address!, family === 4 ? "ipv4" : "ipv6");
}

/**
 * A browser behind the proxy sends its identity on every request, cross-site ones included, the
 * way a cookie without SameSite would. So a state-changing request counts only when it is
 * same-origin; anything else is treated as signed out.
 */
function isSameOriginWrite(c: Context<AppBindings>, appOrigin: string): boolean {
  if (SAFE_METHODS.has(c.req.method)) return true;
  const origin = c.req.header("origin");
  if (origin) return origin === appOrigin;
  const site = c.req.header("sec-fetch-site");
  return site === undefined || site === "same-origin" || site === "none";
}

/** Cheap pre-check for routes that skip identity resolution on anonymous traffic: is the proxy header here at all? */
export function hasProxyIdentityHeader(c: Context<AppBindings>): boolean {
  const cfg = proxyAuthConfig(c.get("env"));
  return !!cfg && !!c.req.header(cfg.emailHeader);
}

/** The user the proxy vouches for on this request, or null (feature off, untrusted peer, no or unknown email). */
export async function resolveProxyIdentity(c: Context<AppBindings>): Promise<Identity | null> {
  const cfg = proxyAuthConfig(c.get("env"));
  if (!cfg) return null;
  const email = c.req.header(cfg.emailHeader)?.trim().toLowerCase();
  if (!email || !EMAIL.test(email)) return null;
  if (!isTrustedPeer(cfg, peerAddress(c))) return null;
  if (!isSameOriginWrite(c, cfg.appOrigin)) return null;

  const db = c.get("db");
  let user = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (!user && cfg.autoCreate) {
    const name = (cfg.nameHeader && c.req.header(cfg.nameHeader)?.trim()) || email.split("@")[0]!;
    try {
      // Unusable random password: this account signs in through the proxy until its owner sets one.
      await registerUser(db, { email, name: name.slice(0, 200), password: randomBytes(32).toString("base64url") });
    } catch (err) {
      if (!(err instanceof EmailAlreadyRegisteredError)) throw err;
    }
    user = await db.query.users.findFirst({ where: eq(users.email, email) });
  }
  if (!user || user.status !== "active") return null;
  return { kind: "user", userId: user.id, isSuperadmin: user.isSuperadmin };
}
