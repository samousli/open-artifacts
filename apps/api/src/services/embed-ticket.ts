import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * What `/s/:token` already decided about this viewer, carried to `/embed/:token` on
 * ARTIFACT_ORIGIN, where the app's cookies (session, password unlock) are never sent. Bound to one
 * share; grants only what the shell showed, for a short time.
 */
export type EmbedGrant = { shareId: string; canManage: boolean; expiresAt: number };

export const EMBED_TICKET_TTL_MS = 6 * 60 * 60 * 1000;

const sign = (secret: string, body: string) => createHmac("sha256", `embed-ticket:${secret}`).update(body).digest("base64url");

export function issueEmbedTicket(secret: string, grant: Omit<EmbedGrant, "expiresAt">, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ s: grant.shareId, m: grant.canManage ? 1 : 0, e: now + EMBED_TICKET_TTL_MS })).toString("base64url");
  return `${body}.${sign(secret, body)}`;
}

/** The grant in `ticket` if it is genuine, unexpired and for `shareId`; otherwise null. */
export function verifyEmbedTicket(secret: string, ticket: string | undefined, shareId: string, now = Date.now()): EmbedGrant | null {
  const [body, mac] = (ticket ?? "").split(".");
  if (!body || !mac) return null;
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { s?: unknown; m?: unknown; e?: unknown };
    if (p.s !== shareId || typeof p.e !== "number" || p.e <= now) return null;
    return { shareId, canManage: p.m === 1, expiresAt: p.e };
  } catch {
    return null;
  }
}
