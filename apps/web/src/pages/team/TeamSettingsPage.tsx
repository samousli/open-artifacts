import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, ApiError, type ArtifactThemeId, type DefaultShareMode, type OrgDetail, type OrgInvite, type OrgMember } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { ORG_ROLE_LABELS, INVITE_STATUS_LABELS, DEFAULT_SHARE_MODE_LABELS, formatDateTime, formatLifetime, formatQuota, label } from "../../lib/labels";
import { Card, CardHeader } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Input, Select } from "../../components/ui/Input";
import { Field } from "../../components/ui/Field";
import { Badge } from "../../components/ui/Badge";
import { LifetimeSelect } from "../../components/ui/LifetimeSelect";
import { Table, THead, TBody, TR, TH, TD, TableEmptyRow } from "../../components/ui/Table";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Dialog } from "../../components/ui/Dialog";
import { CopyButton } from "../../components/ui/CopyButton";
import { Spinner } from "../../components/ui/Spinner";
import { ThemePicker, themeName } from "../../components/ThemePicker";
import { useToast } from "../../components/ui/Toast";

const ROLE_OPTIONS = ["owner", "admin", "member", "viewer"];
const canManage = (role: string | null) => role === "owner" || role === "admin";

export function TeamSettingsPage() {
  const { orgId } = useParams();
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [detail, setDetail] = useState<OrgDetail | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [loading, setLoading] = useState(true);

  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviting, setInviting] = useState(false);

  const [confirmRemove, setConfirmRemove] = useState<OrgMember | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [revokeDialogOpen, setRevokeDialogOpen] = useState(false);
  const [activePublicShares, setActivePublicShares] = useState(0);

  async function load() {
    if (!orgId) return;
    const [detailRes, membersRes, invitesRes] = await Promise.all([
      api.get<OrgDetail>(`/orgs/${orgId}`),
      api.get<{ members: OrgMember[] }>(`/orgs/${orgId}/members`),
      api.get<{ invites: OrgInvite[] }>(`/orgs/${orgId}/invites?status=pending`),
    ]);
    setDetail(detailRes);
    setNameDraft(detailRes.name);
    setMembers(membersRes.members);
    setInvites(invitesRes.invites);
  }

  useEffect(() => {
    setLoading(true);
    load()
      .catch(() => toast.show("Failed to load team settings", "error"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  if (!orgId) return null;
  if (loading || !detail) return <Spinner />;

  const canManageTeam = canManage(detail.myRole);

  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId || nameDraft.trim() === detail!.name) return;
    setSavingName(true);
    try {
      await api.patch(`/orgs/${orgId}`, { name: nameDraft.trim() });
      toast.show("Name saved", "success");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to save name", "error");
    } finally {
      setSavingName(false);
    }
  }

  async function handleSaveLifetime(minutes: number | null) {
    if (!orgId) return;
    try {
      await api.patch(`/orgs/${orgId}`, { maxArtifactLifetimeMinutes: minutes });
      toast.show("Artifact lifetime saved", "success");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change artifact lifetime", "error");
    }
  }

  async function handleSaveQuota(field: "storageQuotaBytes" | "artifactQuotaBytes", bytes: number | null) {
    if (!orgId) return;
    try {
      await api.patch(`/orgs/${orgId}`, { [field]: bytes });
      toast.show("Quota saved", "success");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change quota", "error");
    }
  }

  async function handleSaveSharePolicy(patch: { defaultShareMode?: DefaultShareMode | null; allowPublicShares?: boolean }) {
    if (!orgId) return;
    try {
      await api.patch(`/orgs/${orgId}`, patch);
      toast.show("Link settings saved", "success");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change link settings", "error");
    }
  }

  async function handleSaveTheme(theme: ArtifactThemeId | null) {
    if (!orgId) return;
    try {
      await api.patch(`/orgs/${orgId}`, { theme });
      toast.show("Artifact theme saved", "success");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change theme", "error");
    }
  }

  /** Turning public links off is only a real privacy decision when links already exist — otherwise just save. */
  async function handleTogglePublicShares(allow: boolean) {
    if (!orgId) return;
    if (allow) return handleSaveSharePolicy({ allowPublicShares: true });
    try {
      const policy = await api.get<{ activePublicShares: number }>(`/orgs/${orgId}/share-policy`);
      if (policy.activePublicShares === 0) return handleSaveSharePolicy({ allowPublicShares: false });
      setActivePublicShares(policy.activePublicShares);
      setRevokeDialogOpen(true);
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to check active links", "error");
    }
  }

  /** Saves the prohibition first so a failed revoke still leaves it in effect (fail-safe, not fail-open). */
  async function handleForbidAndRevoke(revoke: boolean) {
    if (!orgId) return;
    try {
      await api.patch(`/orgs/${orgId}`, { allowPublicShares: false });
      if (revoke) {
        const res = await api.post<{ revoked: number }>(`/orgs/${orgId}/shares/revoke-public`);
        toast.show(`Links revoked: ${res.revoked}`, "success");
      } else {
        toast.show("Public links are now forbidden for new shares", "success");
      }
      setRevokeDialogOpen(false);
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change link settings", "error");
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId) return;
    setInviting(true);
    try {
      const res = await api.post<{ acceptUrl: string; accountExists: boolean; reissued: boolean }>(`/orgs/${orgId}/invites`, {
        email: inviteEmail,
        role: inviteRole,
      });
      toast.show(
        res.accountExists
          ? "Invite sent. They will see it under Invites"
          : `Invite created. Send this link: ${res.acceptUrl}`,
        "success",
      );
      setInviteEmail("");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to create invite", "error");
    } finally {
      setInviting(false);
    }
  }

  async function handleChangeRole(userId: string, role: string) {
    if (!orgId) return;
    try {
      await api.patch(`/orgs/${orgId}/members/${userId}`, { role });
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change role", "error");
    }
  }

  async function handleRemoveMember() {
    if (!orgId || !confirmRemove) return;
    await api.delete(`/orgs/${orgId}/members/${confirmRemove.userId}`);
    toast.show("Member removed", "success");
    await load();
  }

  async function handleRevokeInvite(inviteId: string) {
    if (!orgId) return;
    try {
      await api.delete(`/orgs/${orgId}/invites/${inviteId}`);
      toast.show("Invite revoked", "info");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to revoke invite", "error");
    }
  }

  async function handleReissue(invite: OrgInvite) {
    try {
      const res = await api.post<{ acceptUrl: string }>(`/orgs/${orgId}/invites`, { email: invite.email, role: invite.role });
      toast.show(`New link: ${res.acceptUrl}`, "success");
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to reissue invite", "error");
    }
  }

  async function handleLeave() {
    if (!orgId) return;
    try {
      await api.delete(`/orgs/${orgId}/members/${me!.id}`);
      toast.show("You left the team", "info");
      await refresh();
      navigate("/teams");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to leave the team", "error");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="General" description={`Created ${formatDateTime(detail.createdAt)}`} />
        <form onSubmit={handleSaveName} className="flex flex-wrap items-end gap-3">
          <Field label="Name" className="min-w-52 flex-1">
            <Input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} disabled={!canManageTeam} required />
          </Field>
          {canManageTeam && (
            <Button type="submit" loading={savingName} disabled={nameDraft.trim() === detail.name}>
              Save
            </Button>
          )}
        </form>
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted">
          <Badge>slug: {detail.slug}</Badge>
          {detail.kind === "main" && <Badge variant="accent">Main workspace</Badge>}
          <Badge>{detail.memberCount} members</Badge>
          <Badge>{detail.artifactCount} artifacts</Badge>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Artifact lifetime"
          description={`The instance allows at most ${formatLifetime(detail.globalMaxArtifactLifetimeMinutes)}. Lowering it irreversibly shortens the lifetime of existing artifacts.`}
        />
        {detail.maxArtifactLifetimeMinutes === null ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted">
              Inherits the instance limit: <strong className="text-fg">{formatLifetime(detail.effectiveMaxArtifactLifetimeMinutes)}</strong>
            </p>
            {canManageTeam && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleSaveLifetime(detail.globalMaxArtifactLifetimeMinutes ?? 1440)}
              >
                Set a custom value
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <LifetimeSelect
              value={detail.maxArtifactLifetimeMinutes}
              maxMinutes={detail.globalMaxArtifactLifetimeMinutes}
              disabled={!canManageTeam}
              onChange={(minutes) => handleSaveLifetime(minutes ?? detail.globalMaxArtifactLifetimeMinutes)}
            />
            {canManageTeam && (
              <Button variant="ghost" size="sm" onClick={() => handleSaveLifetime(null)}>
                Inherit the instance limit
              </Button>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Storage" description={`Used: ${formatQuota(detail.usedBytes)}. Artifact sources and uploaded files are counted together.`} />
        <div className="flex flex-col gap-4 sm:flex-row sm:gap-8">
          <QuotaField
            label="Team quota"
            value={detail.storageQuotaBytes}
            globalValue={detail.globalOrgQuotaBytes}
            effectiveValue={detail.effectiveOrgQuotaBytes}
            canManage={false}
            onSave={(bytes) => handleSaveQuota("storageQuotaBytes", bytes)}
          />
          <QuotaField
            label="Per-artifact quota"
            value={detail.artifactQuotaBytes}
            globalValue={detail.globalArtifactQuotaBytes}
            effectiveValue={detail.effectiveArtifactQuotaBytes}
            canManage={canManageTeam}
            onSave={(bytes) => handleSaveQuota("artifactQuotaBytes", bytes)}
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Artifact links"
          description={`The instance ${detail.globalAllowPublicShares ? "allows" : "forbids"} public links; the instance default is "${label(DEFAULT_SHARE_MODE_LABELS, detail.globalDefaultShareMode)}".`}
        />
        <div className="flex flex-col gap-4">
          <div>
            <p className="mb-2 text-sm font-medium text-fg">Default link mode</p>
            {detail.defaultShareMode === null ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-muted">
                  Inherits the instance setting: <strong className="text-fg">{label(DEFAULT_SHARE_MODE_LABELS, detail.effectiveDefaultShareMode)}</strong>
                </p>
                {canManageTeam && (
                  <Button variant="secondary" size="sm" onClick={() => handleSaveSharePolicy({ defaultShareMode: detail.globalDefaultShareMode })}>
                    Set a custom value
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Select
                  value={detail.defaultShareMode}
                  disabled={!canManageTeam}
                  onChange={(e) => handleSaveSharePolicy({ defaultShareMode: e.target.value as DefaultShareMode })}
                  className="h-8 w-64"
                >
                  <option value="team">{DEFAULT_SHARE_MODE_LABELS.team}</option>
                  <option value="public" disabled={!detail.effectiveAllowPublicShares}>
                    {DEFAULT_SHARE_MODE_LABELS.public}
                  </option>
                </Select>
                {canManageTeam && (
                  <Button variant="ghost" size="sm" onClick={() => handleSaveSharePolicy({ defaultShareMode: null })}>
                    Inherit the instance setting
                  </Button>
                )}
              </div>
            )}
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-fg">Public links</p>
            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={detail.allowPublicShares ? "allow" : "forbid"}
                disabled={!canManageTeam || !detail.globalAllowPublicShares}
                onChange={(e) => handleTogglePublicShares(e.target.value === "allow")}
                className="h-8 w-64"
              >
                <option value="allow">Allowed</option>
                <option value="forbid">Forbidden</option>
              </Select>
              {!detail.globalAllowPublicShares && <span className="text-xs text-muted">Forbidden at the instance level</span>}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Artifact theme"
          description={`Team artifacts use this theme unless an artifact sets its own. The service theme is "${themeName(detail.globalTheme)}".`}
        />
        <ThemePicker
          value={detail.theme}
          onChange={handleSaveTheme}
          disabled={!canManageTeam}
          inheritLabel={`Currently: ${themeName(detail.globalTheme)}`}
        />
      </Card>

      <Card>
        <CardHeader title="Members" />
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Email</TH>
              <TH>Role</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {members.length === 0 && <TableEmptyRow colSpan={4}>No members</TableEmptyRow>}
            {members.map((m) => (
              <TR key={m.userId}>
                <TD>{m.name}</TD>
                <TD className="text-muted">{m.email}</TD>
                <TD>
                  {canManageTeam ? (
                    <Select value={m.role} onChange={(e) => handleChangeRole(m.userId, e.target.value)} className="h-8 w-36">
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {ORG_ROLE_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    label(ORG_ROLE_LABELS, m.role)
                  )}
                </TD>
                <TD className="text-right">
                  {canManageTeam && m.userId !== me?.id && (
                    <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(m)}>
                      Remove
                    </Button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      {canManageTeam && (
        <Card>
          <CardHeader title="Invites" description="The link is single-use: inviting the same email again reissues it." />
          <form onSubmit={handleInvite} className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Email" className="min-w-52 flex-1">
              <Input type="email" placeholder="email@example.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
            </Field>
            <Field label="Role">
              <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="w-36">
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {ORG_ROLE_LABELS[r]}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" loading={inviting}>
              Invite
            </Button>
          </form>
          <Table>
            <THead>
              <TR>
                <TH>Email</TH>
                <TH>Role</TH>
                <TH>Status</TH>
                <TH>Expires</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {invites.length === 0 && <TableEmptyRow colSpan={5}>No active invites</TableEmptyRow>}
              {invites.map((inv) => (
                <TR key={inv.id}>
                  <TD>{inv.email}</TD>
                  <TD>{label(ORG_ROLE_LABELS, inv.role)}</TD>
                  <TD>
                    <Badge variant={inv.expired ? "warning" : "neutral"}>{inv.expired ? "Expired" : label(INVITE_STATUS_LABELS, inv.status)}</Badge>
                  </TD>
                  <TD className="text-muted">{formatDateTime(inv.expiresAt)}</TD>
                  <TD className="flex justify-end gap-2">
                    <CopyButton value={`${window.location.origin}/invite/${inv.token}`} label="Link" />
                    <Button variant="ghost" size="sm" onClick={() => handleReissue(inv)}>
                      Reissue
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => handleRevokeInvite(inv.id)}>
                      Revoke
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}

      {detail.kind !== "main" && (
        <Card>
          <CardHeader title="Danger zone" />
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted">You will no longer see this team's artifacts or members.</p>
            <Button variant="danger" onClick={() => setConfirmLeave(true)}>
              Leave team
            </Button>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={!!confirmRemove}
        onClose={() => setConfirmRemove(null)}
        onConfirm={handleRemoveMember}
        title="Remove member"
        description={confirmRemove ? `${confirmRemove.name ?? confirmRemove.email} will lose access to this team.` : undefined}
        confirmLabel="Remove"
      />
      <ConfirmDialog
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        onConfirm={handleLeave}
        title="Leave team"
        description="You will lose access to this team's artifacts and members."
        confirmLabel="Leave"
      />

      <Dialog open={revokeDialogOpen} onClose={() => setRevokeDialogOpen(false)} title={`Found ${activePublicShares} active public links`}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            The ban applies to new links only. Existing public links keep working until you revoke them.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => handleForbidAndRevoke(false)}>
              Forbid new only
            </Button>
            <Button variant="danger" onClick={() => handleForbidAndRevoke(true)}>
              Forbid and revoke all
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

/**
 * Same "inherit / set your own" pattern as the lifetime card above, in bytes (shown/edited as MB).
 * `canManage` is passed separately from the surrounding page's `canManageTeam` because the two
 * quota fields have different edit permissions: the team-wide quota is superadmin-only (matches
 * `storageQuotaBytes`'s existing permission in routes/orgs.ts), the per-artifact one is owner/admin.
 */
function QuotaField({
  label,
  value,
  globalValue,
  effectiveValue,
  canManage,
  onSave,
}: {
  label: string;
  value: number | null;
  globalValue: number | null;
  effectiveValue: number | null;
  canManage: boolean;
  onSave: (bytes: number | null) => void;
}) {
  const [draftMb, setDraftMb] = useState(() => (value !== null ? String(Math.round(value / 1024 / 1024)) : ""));
  useEffect(() => setDraftMb(value !== null ? String(Math.round(value / 1024 / 1024)) : ""), [value]);

  return (
    <div className="flex-1">
      <p className="mb-2 text-sm font-medium text-fg">{label}</p>
      {value === null ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted">
            Inherited: <strong className="text-fg">{formatQuota(effectiveValue)}</strong>
          </p>
          {canManage && (
            <Button variant="secondary" size="sm" onClick={() => onSave(globalValue ?? 1024 * 1024 * 1024)}>
              Set a custom value
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Input type="number" min={1} className="w-28" value={draftMb} onChange={(e) => setDraftMb(e.target.value)} disabled={!canManage} />
          <span className="text-sm text-muted">MB</span>
          {canManage && (
            <>
              <Button variant="secondary" size="sm" disabled={!draftMb || Number(draftMb) * 1024 * 1024 === value} onClick={() => onSave(Math.round(Number(draftMb) * 1024 * 1024))}>
                Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onSave(null)}>
                Inherit
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
