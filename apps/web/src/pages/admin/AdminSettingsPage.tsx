import { useEffect, useState } from "react";
import { api, ApiError, type ArtifactThemeId, type DefaultShareMode } from "../../lib/api";
import { REGISTRATION_MODE_LABELS, DEFAULT_SHARE_MODE_LABELS, formatLifetime } from "../../lib/labels";
import { Card, CardHeader } from "../../components/ui/Card";
import { Field } from "../../components/ui/Field";
import { Select, Input } from "../../components/ui/Input";
import { Button, IconButton } from "../../components/ui/Button";
import { Spinner } from "../../components/ui/Spinner";
import { XIcon, PlusIcon } from "../../components/ui/icons";
import { useToast } from "../../components/ui/Toast";
import { LifetimeSelect } from "../../components/ui/LifetimeSelect";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { ThemePicker } from "../../components/ThemePicker";

interface InstanceSettings {
  registrationMode: "open" | "invite_only" | "closed";
  defaultKeyTtlDays: number;
  cdnAllowlist: string[];
  viewRetentionDays: number;
  maxArtifactSizeBytes: number;
  inviteTtlDays: number;
  /** Minutes; 0 = unlimited. Also the default lifetime for newly created artifacts. */
  maxArtifactLifetimeMinutes: number;
  /** Instance-wide kill switch for `public` share links. A team may be stricter, never looser. */
  allowPublicShares: boolean;
  /** Link mode used when a share is created without naming one, unless a team overrides it. */
  defaultShareMode: DefaultShareMode;
  /** Bytes; 0 = unlimited (the default). A team may set its own stricter override. */
  orgQuotaBytes: number;
  /** Bytes; 0 = unlimited (the default). A team may set its own stricter override. */
  artifactQuotaBytes: number;
  /** Service-wide artifact theme; always set. A team and an artifact may override it. */
  artifactTheme: ArtifactThemeId;
}

function bytesToMb(bytes: number): number {
  return Math.round(bytes / 1024 / 1024);
}

export function AdminSettingsPage() {
  const toast = useToast();
  const [settings, setSettings] = useState<InstanceSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [newCdnUrl, setNewCdnUrl] = useState("");
  const [pendingMaxLifetime, setPendingMaxLifetime] = useState<number | null>(null);
  const [pendingForbidPublicShares, setPendingForbidPublicShares] = useState(false);

  useEffect(() => {
    api.get<{ settings: InstanceSettings }>("/admin/settings").then((r) => setSettings(r.settings));
  }, []);

  async function save(patch: Partial<InstanceSettings>) {
    setSaving(true);
    try {
      const res = await api.patch<{ settings: InstanceSettings }>("/admin/settings", patch);
      setSettings(res.settings);
      toast.show("Settings saved", "success");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to save settings", "error");
    } finally {
      setSaving(false);
    }
  }

  async function saveMaxLifetime(minutes: number) {
    setSaving(true);
    try {
      const res = await api.patch<{ settings: InstanceSettings; shortenedArtifacts?: number }>("/admin/settings", {
        maxArtifactLifetimeMinutes: minutes,
      });
      setSettings(res.settings);
      toast.show(
        res.shortenedArtifacts ? `Settings saved. Lifetime shortened for ${res.shortenedArtifacts} ${res.shortenedArtifacts === 1 ? "artifact" : "artifacts"}.` : "Settings saved",
        "success",
      );
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "Failed to save settings", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!settings) return <Spinner />;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="Sign-up and invites" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6">
          <Field label="Sign-up mode" className="max-w-xs">
            <Select
              value={settings.registrationMode}
              onChange={(e) => save({ registrationMode: e.target.value as InstanceSettings["registrationMode"] })}
            >
              {Object.entries(REGISTRATION_MODE_LABELS).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Invite lifetime, days" className="max-w-40">
            <NumberField value={settings.inviteTtlDays} onSave={(n) => save({ inviteTtlDays: n })} />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Agent API keys" />
        <Field label="Default key lifetime, days" hint="0 = never expires" className="max-w-40">
          <NumberField value={settings.defaultKeyTtlDays} min={0} onSave={(n) => save({ defaultKeyTtlDays: n })} />
        </Field>
      </Card>

      <Card>
        <CardHeader title="Artifacts" />
        <Field label="Maximum artifact size, MB" className="max-w-40">
          <NumberField
            value={Math.round(settings.maxArtifactSizeBytes / 1024 / 1024)}
            onSave={(n) => save({ maxArtifactSizeBytes: Math.round(n * 1024 * 1024) })}
          />
        </Field>

        <Field
          label="Maximum artifact lifetime"
          hint="Also the default lifetime for new artifacts. Teams can set their own, but not above this value. Lowering it irreversibly shortens the lifetime of existing artifacts, counted from their creation date. Expired artifacts are permanently deleted."
          className="mt-4 max-w-md"
        >
          <LifetimeSelect
            value={settings.maxArtifactLifetimeMinutes === 0 ? null : settings.maxArtifactLifetimeMinutes}
            maxMinutes={null}
            disabled={saving}
            onChange={(minutes) => {
              const next = minutes ?? 0;
              const isLowering = next !== 0 && (settings.maxArtifactLifetimeMinutes === 0 || next < settings.maxArtifactLifetimeMinutes);
              if (isLowering) {
                setPendingMaxLifetime(next);
              } else {
                saveMaxLifetime(next);
              }
            }}
          />
        </Field>

        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:gap-6">
          <Field
            label="Storage quota per team, MB"
            hint="0 = unlimited (default). Artifact sources and uploaded files count together. A team can set its own value, but not above this."
            className="max-w-52"
          >
            <NumberField value={bytesToMb(settings.orgQuotaBytes)} onSave={(mb) => save({ orgQuotaBytes: Math.round(mb * 1024 * 1024) })} />
          </Field>
          <Field
            label="Storage quota per artifact, MB"
            hint="0 = unlimited (default). Limits the combined size of one artifact's source, files and datasets."
            className="max-w-52"
          >
            <NumberField value={bytesToMb(settings.artifactQuotaBytes)} onSave={(mb) => save({ artifactQuotaBytes: Math.round(mb * 1024 * 1024) })} />
          </Field>
        </div>

        <Field label="Allowed CDN domains for embedded scripts" className="mt-4">
          <div className="flex flex-col gap-2">
            {settings.cdnAllowlist.map((url) => (
              <div key={url} className="flex items-center gap-2">
                <code className="flex-1 rounded-control bg-panel-muted px-2.5 py-1.5 text-xs">{url}</code>
                <IconButton
                  label="Remove"
                  size="sm"
                  onClick={() => save({ cdnAllowlist: settings.cdnAllowlist.filter((u) => u !== url) })}
                >
                  <XIcon size={14} />
                </IconButton>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <Input
                placeholder="https://cdn.example.com"
                value={newCdnUrl}
                onChange={(e) => setNewCdnUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newCdnUrl) {
                    e.preventDefault();
                    save({ cdnAllowlist: [...settings.cdnAllowlist, newCdnUrl] });
                    setNewCdnUrl("");
                  }
                }}
              />
              <IconButton
                label="Add"
                onClick={() => {
                  if (!newCdnUrl) return;
                  save({ cdnAllowlist: [...settings.cdnAllowlist, newCdnUrl] });
                  setNewCdnUrl("");
                }}
              >
                <PlusIcon size={14} />
              </IconButton>
            </div>
          </div>
        </Field>
      </Card>

      <Card>
        <CardHeader
          title="Artifact theme"
          description="Default theme for the whole service. A team can pick its own, and an artifact can pick another at creation; if none is chosen, the theme one level up applies."
        />
        <ThemePicker value={settings.artifactTheme} onChange={(v) => v && save({ artifactTheme: v })} disabled={saving} />
      </Card>

      <Card>
        <CardHeader title="Links and access" description="Teams can only be stricter than these settings. They cannot allow what is forbidden here." />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6">
          <Field label="Default link mode" className="max-w-xs">
            <Select
              value={settings.defaultShareMode}
              onChange={(e) => save({ defaultShareMode: e.target.value as DefaultShareMode })}
            >
              {Object.entries(DEFAULT_SHARE_MODE_LABELS).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Public links" className="max-w-xs">
            <Select
              value={settings.allowPublicShares ? "allow" : "forbid"}
              onChange={(e) => {
                if (e.target.value === "allow") save({ allowPublicShares: true });
                else setPendingForbidPublicShares(true);
              }}
            >
              <option value="allow">Allowed instance-wide</option>
              <option value="forbid">Forbidden instance-wide</option>
            </Select>
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="View statistics retention" description="Not enforced yet. Nothing in the instance code deletes old records by this period." />
        <Field label="Keep for, days" className="max-w-40">
          <NumberField value={settings.viewRetentionDays} onSave={(n) => save({ viewRetentionDays: n })} />
        </Field>
      </Card>

      {saving && <p className="text-xs text-muted">Saving…</p>}

      <ConfirmDialog
        open={pendingMaxLifetime !== null}
        onClose={() => setPendingMaxLifetime(null)}
        onConfirm={() => {
          const minutes = pendingMaxLifetime!;
          setPendingMaxLifetime(null);
          saveMaxLifetime(minutes);
        }}
        title="Reduce the maximum artifact lifetime?"
        description={
          pendingMaxLifetime !== null
            ? `The new limit is ${formatLifetime(pendingMaxLifetime)}. Artifacts older than this (counted from creation) will be permanently deleted.`
            : undefined
        }
        confirmLabel="Reduce"
      />

      <ConfirmDialog
        open={pendingForbidPublicShares}
        onClose={() => setPendingForbidPublicShares(false)}
        onConfirm={() => {
          setPendingForbidPublicShares(false);
          save({ allowPublicShares: false });
        }}
        title="Forbid public links instance-wide?"
        description="Existing public links will keep working. Revoke them in each team's settings. Teams cannot re-enable public links while they are forbidden here."
        confirmLabel="Forbid"
      />
    </div>
  );
}

function NumberField({ value, min = 0, onSave }: { value: number; min?: number; onSave: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <div className="flex gap-2">
      <Input type="number" min={min} value={draft} onChange={(e) => setDraft(e.target.value)} />
      <Button
        variant="secondary"
        size="sm"
        disabled={Number(draft) === value || draft === ""}
        onClick={() => onSave(Number(draft))}
      >
        OK
      </Button>
    </div>
  );
}
