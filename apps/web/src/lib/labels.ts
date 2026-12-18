/**
 * Small hand-written label dictionaries — not a full i18n library. This app has one language and
 * roughly 70 strings that need mapping from raw API enum values / action names to Russian; a
 * loader, key-extraction pipeline, and indirection layer would cost more than they'd save here.
 */

export const ORG_ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Administrator",
  member: "Member",
  viewer: "Viewer",
};

export const USER_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  blocked: "Blocked",
  deleted: "Deleted",
};

export const INVITE_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
};

export const ORG_KIND_LABELS: Record<string, string> = {
  main: "Main",
  team: "Team",
};

export const REGISTRATION_MODE_LABELS: Record<string, string> = {
  open: "Open",
  invite_only: "Invite only",
  closed: "Closed",
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "user.register": "User registered",
  "user.set_status": "User status changed",
  "org.create": "Team created",
  "org.update": "Team updated",
  "org.invite": "Team invite sent",
  "org.invite_accept": "Invite accepted",
  "org.invite_decline": "Invite declined",
  "org.invite_revoke": "Invite revoked",
  "org.add_member": "Member added",
  "org.remove_member": "Member removed",
  "org.change_role": "Member role changed",
  "org.leave": "Left team",
  "agent.create": "Agent created",
  "device_auth.approve": "Agent login approved",
  "share.create": "Link created",
  "share.revoke": "Link revoked",
  "share.update_mode": "Link mode changed",
  "share.bulk_revoke_public": "Public links bulk-revoked",
  "settings.share_policy_update": "Link policy changed",
};

export const SHARE_MODE_LABELS: Record<string, string> = {
  public: "Public",
  password: "Password-protected",
  team: "Team only",
};

export const DEFAULT_SHARE_MODE_LABELS: Record<string, string> = {
  public: "Anyone with the link",
  team: "Team members only",
};

/** Falls back to the raw key rather than blanking it out — an untranslated value should degrade, not disappear. */
export function label(dict: Record<string, string>, key: string | null | undefined): string {
  if (!key) return "—";
  return dict[key] ?? key;
}

/** English plural: plural(1, ["member", "members"]) -> "member". Extra trailing forms are ignored. */
export function plural(n: number, forms: readonly [string, string, ...string[]]): string {
  return n === 1 ? forms[0] : forms[1];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unitIndex]}`;
}

/** `null` = unlimited (the "0/NULL" convention used by quota settings — see services/quota.ts on the server). */
export function formatQuota(bytes: number | null): string {
  return bytes === null ? "unlimited" : formatBytes(bytes);
}

export function formatDateTime(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

/**
 * Mirrors the server's maskEmail() (services/invites.ts) purely so the client can tell whether the
 * signed-in user's own email matches an invite's masked address, without the server ever handing
 * back the real one. Never used as an authorization check — the server re-verifies on accept.
 */
export function maskEmailClient(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export function formatDate(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

/** Renders a lifetime in minutes (`null` = unlimited) picking the largest exact unit — minutes/hours/days. */
export function formatLifetime(minutes: number | null): string {
  if (minutes === null) return "unlimited";
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)} ${plural(minutes / (24 * 60), ["day", "days"])}`;
  if (minutes % 60 === 0) return `${minutes / 60} ${plural(minutes / 60, ["hour", "hours"])}`;
  return `${minutes} ${plural(minutes, ["minute", "minutes"])}`;
}

/** Renders an artifact's `expiresAt` (`null` = never) as an absolute date/time. */
export function formatExpiry(expiresAt: string | null): string {
  return expiresAt === null ? "never" : formatDateTime(expiresAt);
}

/** Per-artifact content width; `""` = the kind's own default. */
export const ARTIFACT_WIDTH_LABELS: Record<string, string> = {
  "": "Default",
  narrow: "Narrow (720 px)",
  normal: "Normal (920 px)",
  wide: "Wide (1200 px)",
  full: "Fluid (full width)",
};
