import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, ApiError, type ArtifactFontId, type ArtifactSummary, type ArtifactThemeId, type OrgDetail, type ShareMode } from "../lib/api";
import { ARTIFACT_WIDTH_LABELS, formatDateTime, formatBytes, formatQuota, formatExpiry, formatLifetime, label, SHARE_MODE_LABELS } from "../lib/labels";
import { ARTIFACT_FONTS, ARTIFACT_THEMES } from "../lib/artifactThemes.generated";
import { themeName } from "../components/ThemePicker";
import { PageHeader } from "../components/ui/PageHeader";
import { Card, CardHeader } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Input, Textarea, Select } from "../components/ui/Input";
import { Field } from "../components/ui/Field";
import { LifetimeSelect } from "../components/ui/LifetimeSelect";
import { Table, THead, TBody, TR, TH, TD, TableEmptyRow } from "../components/ui/Table";
import { Badge } from "../components/ui/Badge";
import { Dialog } from "../components/ui/Dialog";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { CopyButton } from "../components/ui/CopyButton";
import { Spinner } from "../components/ui/Spinner";
import { useToast } from "../components/ui/Toast";

interface Version {
  versionNo: number;
  contentHash: string;
  sizeBytes: number;
  message: string | null;
  createdAt: string;
}

interface Share {
  id: string;
  token: string;
  url: string;
  mode: ShareMode;
  label: string | null;
  expiresAt: string | null;
  viewCount: number;
  managerViewCount: number;
  revokedAt: string | null;
  createdAt: string;
}

interface ArtifactFile {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}

interface QuotaBucket {
  limitBytes: number | null;
  usedBytes: number;
}

interface QuotaSnapshot {
  storageEnabled: boolean;
  artifact?: QuotaBucket;
}

export function ArtifactDetailPage() {
  const { orgId, id } = useParams<{ orgId: string; id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const [artifact, setArtifact] = useState<ArtifactSummary | null>(null);
  const [orgDetail, setOrgDetail] = useState<OrgDetail | null>(null);
  const [content, setContent] = useState("");
  const [contentHash, setContentHash] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [canWrite, setCanWrite] = useState(false);
  const [files, setFiles] = useState<ArtifactFile[]>([]);
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState(0);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareMode, setShareMode] = useState<ShareMode>("team");
  const [shareLabel, setShareLabel] = useState("");
  const [sharePassword, setSharePassword] = useState("");
  const [creatingShare, setCreatingShare] = useState(false);
  const [revokingShareId, setRevokingShareId] = useState<string | null>(null);
  const [lastShareUrl, setLastShareUrl] = useState<string | null>(null);
  const [lifetimeDialogOpen, setLifetimeDialogOpen] = useState(false);
  const [lifetimeDraft, setLifetimeDraft] = useState<number | null>(null);

  async function load() {
    if (!id) return;
    const data = await api.get<{
      artifact: ArtifactSummary;
      content: string;
      contentHash: string;
      access: { read: boolean; write: boolean; delete: boolean };
    }>(`/artifacts/${id}`);
    setCanWrite(data.access.write);
    setArtifact(data.artifact);
    setContent(data.content);
    setContentHash(data.contentHash);
    const v = await api.get<{ versions: Version[] }>(`/artifacts/${id}/versions`);
    setVersions(v.versions);
    // Share management is write-gated server-side; a read-only teammate has no shares to see.
    if (data.access.write) {
      const s = await api.get<{ shares: Share[] }>(`/artifacts/${id}/shares`);
      setShares(s.shares);
    } else {
      setShares([]);
    }
    const f = await api.get<{ files: ArtifactFile[] }>(`/artifacts/${id}/files`);
    setFiles(f.files);
    setQuota(await api.get<QuotaSnapshot>(`/quota?artifactId=${id}`));
    if (orgId) setOrgDetail(await api.get<OrgDetail>(`/orgs/${orgId}`));
  }

  async function uploadFile(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      await api.postForm(`/artifacts/${id}/files`, form);
      await load();
      toast.show("File uploaded", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to upload file", "error");
    } finally {
      setUploading(false);
    }
  }

  async function deleteFile(fileId: string) {
    try {
      await api.delete(`/artifacts/${id}/files/${fileId}`);
      await load();
      toast.show("File deleted", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to delete file", "error");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function saveEdit() {
    setError(null);
    try {
      await api.patch(`/artifacts/${id}`, { content: draft }, { "If-Match": contentHash });
      setEditing(false);
      setPreviewKey((k) => k + 1);
      await load();
      toast.show("New version saved", "success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Save failed");
    }
  }

  async function restore(versionNo: number) {
    await api.post(`/artifacts/${id}/versions/${versionNo}/restore`);
    setPreviewKey((k) => k + 1);
    await load();
    toast.show(`Version ${versionNo} restored`, "success");
  }

  function openShareDialog() {
    setShareMode(orgDetail?.effectiveDefaultShareMode ?? "team");
    setShareLabel("");
    setSharePassword("");
    setShareDialogOpen(true);
  }

  async function createShare(e: React.FormEvent) {
    e.preventDefault();
    setCreatingShare(true);
    try {
      const res = await api.post<{ url: string }>(`/artifacts/${id}/shares`, {
        mode: shareMode,
        label: shareLabel || undefined,
        password: shareMode === "password" ? sharePassword : undefined,
      });
      await load();
      setLastShareUrl(res.url);
      setShareDialogOpen(false);
      setSharePassword("");
      setShareLabel("");
      toast.show("Link created", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to create link", "error");
    } finally {
      setCreatingShare(false);
    }
  }

  async function revokeShare(shareId: string) {
    setRevokingShareId(shareId);
    try {
      await api.delete(`/shares/${shareId}`);
      await load();
      toast.show("Link revoked", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to revoke link", "error");
    } finally {
      setRevokingShareId(null);
    }
  }

  async function remove() {
    await api.delete(`/artifacts/${id}`);
    navigate(`/t/${orgId}/artifacts`);
  }

  async function saveLifetime() {
    try {
      await api.patch(`/artifacts/${id}`, { lifetime: lifetimeDraft });
      setLifetimeDialogOpen(false);
      await load();
      toast.show("Lifetime updated", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change lifetime", "error");
    }
  }

  async function changeVisibility(visibility: "private" | "org") {
    try {
      await api.patch(`/artifacts/${id}`, { visibility });
      await load();
      toast.show(visibility === "org" ? "Artifact is visible to the team" : "Artifact is visible only to you", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change visibility", "error");
    }
  }

  async function changeAppearance(patch: { theme?: ArtifactThemeId | null; width?: string | null; font?: ArtifactFontId | null; lockAppearance?: boolean }) {
    try {
      await api.patch(`/artifacts/${id}`, patch);
      await load();
      setPreviewKey((k) => k + 1); // the preview is server-rendered with the theme, so re-fetch it
      toast.show("Appearance updated", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to change appearance", "error");
    }
  }

  const expiresSoon = artifact?.expiresAt ? new Date(artifact.expiresAt).getTime() - Date.now() < 24 * 60 * 60 * 1000 : false;

  if (!artifact) return <Spinner />;

  return (
    <>
      <PageHeader
        title={artifact.title}
        action={
          canWrite ? (
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setDraft(content);
                  setEditing((v) => !v);
                }}
              >
                {editing ? "Cancel" : "Edit"}
              </Button>
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.9375rem] text-muted">
        <span>Expires:</span>
        <Badge variant={expiresSoon ? "warning" : "neutral"}>{formatExpiry(artifact.expiresAt)}</Badge>
        {canWrite && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLifetimeDraft(artifact.expiresAt ? Math.round((new Date(artifact.expiresAt).getTime() - Date.now()) / 60_000) : null);
              setLifetimeDialogOpen(true);
            }}
          >
            Change lifetime
          </Button>
        )}
        <span className="sm:ml-4">Visibility:</span>
        {canWrite ? (
          <Select
            value={artifact.visibility}
            onChange={(e) => changeVisibility(e.target.value as "private" | "org")}
            className="w-auto!"
          >
            <option value="org">Team</option>
            <option value="private">Only me</option>
          </Select>
        ) : (
          <Badge variant="neutral">{artifact.visibility === "org" ? "Team" : "Owner only"}</Badge>
        )}
        <span className="sm:ml-4">Theme:</span>
        {canWrite ? (
          <Select
            aria-label="Theme"
            value={artifact.theme ?? ""}
            onChange={(e) => changeAppearance({ theme: (e.target.value || null) as ArtifactThemeId | null })}
            className="w-auto!"
          >
            <option value="">Inherit (currently: {themeName(orgDetail?.effectiveTheme ?? "sand")})</option>
            {ARTIFACT_THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        ) : (
          <Badge variant="neutral">{themeName(artifact.theme ?? orgDetail?.effectiveTheme ?? "sand")}</Badge>
        )}
        <span className="sm:ml-4">Font:</span>
        {canWrite ? (
          <Select
            aria-label="Font"
            value={artifact.font ?? ""}
            onChange={(e) => changeAppearance({ font: (e.target.value || null) as ArtifactFontId | null })}
            className="w-auto!"
          >
            <option value="">From theme</option>
            {ARTIFACT_FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        ) : (
          <Badge variant="neutral">{ARTIFACT_FONTS.find((f) => f.id === artifact.font)?.name ?? "From theme"}</Badge>
        )}
        <span className="sm:ml-4">Width:</span>
        {canWrite ? (
          <Select
            aria-label="Content width"
            value={artifact.width ?? ""}
            onChange={(e) => changeAppearance({ width: e.target.value || null })}
            className="w-auto!"
          >
            {Object.entries(ARTIFACT_WIDTH_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        ) : (
          <Badge variant="neutral">{ARTIFACT_WIDTH_LABELS[artifact.width ?? ""]}</Badge>
        )}
        <label className="flex items-center gap-2 sm:ml-4" title="Link viewers choose theme, mode and width for themselves only, in their own browser">
          <input
            type="checkbox"
            checked={!artifact.lockAppearance}
            disabled={!canWrite}
            onChange={(e) => changeAppearance({ lockAppearance: !e.target.checked })}
          />
          Viewers can change appearance
        </label>
      </div>

      {editing ? (
        <Card className="mb-8">
          <Textarea rows={14} value={draft} onChange={(e) => setDraft(e.target.value)} />
          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
          <Button className="mt-3" onClick={saveEdit}>
            Save new version
          </Button>
        </Card>
      ) : (
        <Card className="mb-8 h-[72vh] min-h-[420px] overflow-hidden p-0">
          <iframe
            key={previewKey}
            title="preview"
            src={`/api/v1/artifacts/${id}/preview`}
            sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
            className="h-full w-full border-0 bg-bg"
          />
        </Card>
      )}

      {canWrite && (
      <Card className="mb-6">
        <CardHeader title="Sharing" action={<Button onClick={openShareDialog}>Create link</Button>} />
        {lastShareUrl && (
          <div className="mb-3 flex items-center gap-2 rounded-control bg-panel-muted px-3 py-2 text-[0.9375rem]">
            <span className="flex-1 truncate">{lastShareUrl}</span>
            <CopyButton value={lastShareUrl} />
          </div>
        )}
        <Table>
          <THead>
            <TR>
              <TH>Link</TH>
              <TH>Mode</TH>
              <TH title="Views excluding members who can manage the artifact">Views</TH>
              <TH title="All views, including the owner and team admins">Total</TH>
              <TH>Expires</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {shares.filter((s) => !s.revokedAt).length === 0 && <TableEmptyRow colSpan={6}>No active links</TableEmptyRow>}
            {shares
              .filter((s) => !s.revokedAt)
              .map((s) => (
                <TR key={s.id}>
                  <TD className="max-w-xs">
                    <a href={s.url} target="_blank" rel="noreferrer" className="block truncate font-mono text-xs underline" title={s.url}>
                      /s/{s.token}
                    </a>
                    {s.label && <div className="truncate text-muted">{s.label}</div>}
                  </TD>
                  <TD>{label(SHARE_MODE_LABELS, s.mode)}</TD>
                  <TD>{s.viewCount}</TD>
                  <TD className="text-muted">{s.viewCount + s.managerViewCount}</TD>
                  <TD className="text-muted">{s.expiresAt ? formatDateTime(s.expiresAt) : "never"}</TD>
                  <TD className="flex justify-end gap-2">
                    <CopyButton value={s.url} label="Link" />
                    <Button variant="ghost" size="sm" loading={revokingShareId === s.id} onClick={() => revokeShare(s.id)}>
                      Revoke
                    </Button>
                  </TD>
                </TR>
              ))}
          </TBody>
        </Table>
      </Card>
      )}

      <Card className="mb-6">
        <CardHeader
          title="Files"
          description={
            quota && !quota.storageEnabled
              ? "Object storage is not configured on this instance, so file uploads are unavailable."
              : quota?.artifact
                ? `Used: ${formatQuota(quota.artifact.usedBytes)} of ${formatQuota(quota.artifact.limitBytes)}`
                : undefined
          }
        />
        {quota?.storageEnabled && (
          <>
            {canWrite && (
            <label className="mb-3 inline-block">
              <span className="sr-only">Upload file</span>
              <input
                type="file"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadFile(file);
                  e.target.value = "";
                }}
                className="block w-full max-w-sm cursor-pointer text-[0.9375rem] text-muted file:mr-3 file:cursor-pointer file:rounded-control file:border-0 file:bg-panel-muted file:px-3.5 file:py-2 file:text-[0.9375rem] file:font-medium file:text-fg file:transition-colors hover:file:bg-accent-soft"
              />
            </label>
            )}
            <Table>
              <THead>
                <TR>
                  <TH>Name</TH>
                  <TH>Type</TH>
                  <TH>Size</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {files.length === 0 && <TableEmptyRow colSpan={4}>No uploaded files</TableEmptyRow>}
                {files.map((f) => (
                  <TR key={f.id}>
                    <TD>{f.name}</TD>
                    <TD className="text-muted">{f.contentType}</TD>
                    <TD className="text-muted">{formatBytes(f.sizeBytes)}</TD>
                    <TD className="flex justify-end gap-2">
                      <CopyButton value={`${window.location.origin}${f.url}`} label="Link" />
                      {canWrite && (
                        <Button variant="ghost" size="sm" onClick={() => deleteFile(f.id)}>
                          Delete
                        </Button>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </>
        )}
      </Card>

      <Card>
        <CardHeader title="Version history" />
        <Table>
          <THead>
            <TR>
              <TH>#</TH>
              <TH>Message</TH>
              <TH>Size</TH>
              <TH>Created</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {versions.map((v) => (
              <TR key={v.versionNo}>
                <TD>{v.versionNo}</TD>
                <TD className="text-muted">{v.message ?? "—"}</TD>
                <TD className="text-muted">{formatBytes(v.sizeBytes)}</TD>
                <TD className="text-muted">{formatDateTime(v.createdAt)}</TD>
                <TD className="text-right">
                  {canWrite && v.versionNo !== versions[0]?.versionNo && (
                    <Button variant="ghost" size="sm" onClick={() => restore(v.versionNo)}>
                      Restore
                    </Button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      <Dialog open={shareDialogOpen} onClose={() => setShareDialogOpen(false)} title="Create link">
        <form onSubmit={createShare} className="flex flex-col gap-3">
          <Field label="Access mode" required>
            <Select value={shareMode} onChange={(e) => setShareMode(e.target.value as ShareMode)} autoFocus>
              <option value="team">{label(SHARE_MODE_LABELS, "team")}</option>
              <option value="password">{label(SHARE_MODE_LABELS, "password")}</option>
              <option value="public" disabled={orgDetail?.effectiveAllowPublicShares === false}>
                {label(SHARE_MODE_LABELS, "public")}
                {orgDetail?.effectiveAllowPublicShares === false ? " (forbidden by team settings)" : ""}
              </option>
            </Select>
          </Field>
          <Field label="Name" hint="Optional. Visible only to you, in the Sharing table.">
            <Input type="text" value={shareLabel} onChange={(e) => setShareLabel(e.target.value)} maxLength={100} />
          </Field>
          {shareMode === "password" && (
            <Field label="Password" required>
              <Input type="text" value={sharePassword} onChange={(e) => setSharePassword(e.target.value)} required minLength={4} />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setShareDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creatingShare}>
              Create
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title="Delete artifact"
        description={`"${artifact.title}" will be permanently deleted.`}
        confirmLabel="Delete"
      />

      <Dialog open={lifetimeDialogOpen} onClose={() => setLifetimeDialogOpen(false)} title="Artifact lifetime">
        <div className="flex flex-col gap-3">
          <Field
            label="Delete after"
            hint={`At most ${formatLifetime(orgDetail?.effectiveMaxArtifactLifetimeMinutes ?? null)} (team limit). Once it expires, the content is permanently deleted.`}
          >
            <LifetimeSelect
              value={lifetimeDraft}
              maxMinutes={orgDetail?.effectiveMaxArtifactLifetimeMinutes ?? null}
              onChange={setLifetimeDraft}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setLifetimeDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveLifetime}>Save</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
