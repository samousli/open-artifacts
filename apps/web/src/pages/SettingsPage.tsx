import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PageContainer } from "../components/PageContainer";
import { PageHeader } from "../components/ui/PageHeader";
import { Card, CardHeader } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Input, PasswordInput } from "../components/ui/Input";
import { Field } from "../components/ui/Field";

export function SettingsPage() {
  const navigate = useNavigate();
  const { me, refresh } = useAuth();
  const [email, setEmail] = useState(me?.email || "");
  const [name, setName] = useState(me?.name || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!me) return null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);
    setBusy(true);

    try {
      await api.patch("/auth/me", {
        email: email !== me!.email ? email : undefined,
        name: name !== me!.name ? name : undefined,
        newPassword: newPassword || undefined,
        currentPassword,
      });
      await refresh();
      setCurrentPassword("");
      setNewPassword("");
      setSuccess(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageContainer>
      <PageHeader title="Account settings" />
      <Card className="max-w-xl">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <Field label="Email" required>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Name" required>
            <Input type="text" value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>

          <Field label="New password" hint="Leave blank to keep your current password">
            <PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </Field>
          <Field label="Current password" hint="Required to apply changes" required>
            <PasswordInput value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          </Field>

          {error && <p className="text-sm text-danger">{error}</p>}
          {success && <p className="text-sm text-success">Changes saved!</p>}

          <Button type="submit" loading={busy} className="self-start">
            Save
          </Button>
        </form>
      </Card>

      <Card className="mt-4 max-w-xl">
        <CardHeader title="Personal API keys" description="For CLI and MCP connections made on your behalf. They work in all your teams." />
        <Button variant="secondary" onClick={() => navigate("/settings/keys")}>
          Manage keys
        </Button>
      </Card>
    </PageContainer>
  );
}
