import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { api, ApiError, type InvitePreview } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ORG_ROLE_LABELS, INVITE_STATUS_LABELS, maskEmailClient } from "../lib/labels";
import { Card } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Input, PasswordInput } from "../components/ui/Input";
import { Field } from "../components/ui/Field";
import { Badge } from "../components/ui/Badge";
import { Spinner } from "../components/ui/Spinner";
import { useToast } from "../components/ui/Toast";
import { OrgIdentity } from "../components/OrgIdentity";

/**
 * The canonical landing page for an invite link (/invite/:token). Covers every state a visitor
 * can arrive in: signed out with or without an account yet, signed in as the invited person, or
 * signed in as someone else — plus a resolved (accepted/declined/revoked) or expired invite.
 * Old `/register?invite=TOKEN` (and `/?invite=TOKEN`) links redirect here (see pages/auth/AuthPage.tsx).
 */
export function InvitePage() {
  const { token } = useParams();
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [preview, setPreview] = useState<InvitePreview | null | undefined>(undefined); // undefined = loading, null = not found
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Registration form state, used only in the "signed out, no account yet" branch.
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [emailTakenToken, setEmailTakenToken] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    api
      .get<InvitePreview>(`/invites/${token}`)
      .then(setPreview)
      .catch(() => setPreview(null));
  }, [token]);

  if (!token) return null;

  if (preview === undefined) return <Spinner />;

  if (preview === null) {
    return (
      <Card className="mx-auto mt-16 max-w-md text-center">
        <p className="text-sm font-medium text-fg">Invite not found</p>
        <p className="mt-1 text-sm text-muted">Check that the link was copied in full.</p>
      </Card>
    );
  }

  const orgRef = { id: preview.orgId, name: preview.orgName, slug: "", kind: preview.orgKind };

  if (preview.status !== "pending") {
    return (
      <Card className="mx-auto mt-16 max-w-md">
        <div className="mb-4 flex justify-center">
          <OrgIdentity org={orgRef} secondary="none" />
        </div>
        <p className="text-center text-sm text-muted">
          This invite is {INVITE_STATUS_LABELS[preview.status]?.toLowerCase() ?? preview.status}.
          {preview.status === "accepted" && " If that was you, just sign in."}
        </p>
        <div className="mt-4 flex justify-center">
          <Link to="/login">
            <Button variant="secondary">Sign in</Button>
          </Link>
        </div>
      </Card>
    );
  }

  if (preview.expired) {
    return (
      <Card className="mx-auto mt-16 max-w-md text-center">
        <p className="text-sm font-medium text-fg">This invite has expired</p>
        <p className="mt-1 text-sm text-muted">Ask the person who invited you to send the link again.</p>
      </Card>
    );
  }

  const roleLabel = ORG_ROLE_LABELS[preview.role] ?? preview.role;

  async function handleAccept() {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/invites/${token}/accept`);
      await refresh();
      toast.show(`You joined the team "${preview!.orgName}"`, "success");
      navigate(`/t/${preview!.orgId}/artifacts`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to accept invite");
    } finally {
      setBusy(false);
    }
  }

  async function handleDecline() {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/invites/${token}/decline`);
      toast.show("Invite declined", "info");
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to decline invite");
    } finally {
      setBusy(false);
    }
  }

  // Signed in — decide whether it's the same person the invite was addressed to by comparing the
  // client-side mask of our own email against the server's masked value (see lib/labels.ts).
  if (me) {
    const isForMe = maskEmailClient(me.email) === preview.emailMasked;

    if (!isForMe) {
      return (
        <Card className="mx-auto mt-16 max-w-md text-center">
          <p className="text-sm font-medium text-fg">This invite was sent to a different address</p>
          <p className="mt-1 text-sm text-muted">
            You are signed in as <strong>{me.email}</strong>, but the invite was sent to {preview.emailMasked}.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Link to="/login">
              <Button variant="secondary">Sign out and sign in with another account</Button>
            </Link>
          </div>
        </Card>
      );
    }

    return (
      <Card className="mx-auto mt-16 max-w-md">
        <div className="mb-4 flex justify-center">
          <OrgIdentity org={orgRef} secondary="none" size="md" />
        </div>
        <p className="text-center text-sm text-muted">
          {preview.inviterName ?? "Someone"} invites you to join the team "{preview.orgName}" as{" "}
          <Badge variant="accent">{roleLabel}</Badge>
        </p>
        {error && <p className="mt-3 text-center text-sm text-danger">{error}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <Button variant="secondary" onClick={handleDecline} disabled={busy}>
            Decline
          </Button>
          <Button onClick={handleAccept} loading={busy}>
            Accept
          </Button>
        </div>
      </Card>
    );
  }

  // Signed out. We can't tell in advance whether an account already exists for this address (the
  // public preview deliberately doesn't say — see services/invites.ts) — so if registration comes
  // back 409 email_taken, we switch to "log in instead" using the inviteToken the server attaches.
  if (emailTakenToken) {
    return (
      <Card className="mx-auto mt-16 max-w-md text-center">
        <p className="text-sm font-medium text-fg">An account with this email already exists</p>
        <p className="mt-1 text-sm text-muted">Sign in to accept the invite.</p>
        <div className="mt-4 flex justify-center">
          <Link to={`/login?next=${encodeURIComponent(`/invite/${emailTakenToken}`)}`}>
            <Button>Sign in</Button>
          </Link>
        </div>
      </Card>
    );
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // No `email` field: the public preview only ever gives us the masked form (see
      // services/invites.ts), so the server derives the real address from the invite itself.
      const res = await api.post<{ mainOrgId: string; orgId: string }>(`/auth/register?invite=${token}`, { name, password });
      await refresh();
      toast.show(`You joined the team "${preview!.orgName}"`, "success");
      navigate(`/t/${res.orgId}/artifacts`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "email_taken") {
        const returnedToken = (err.body?.inviteToken as string | undefined) ?? token;
        setEmailTakenToken(returnedToken ?? null);
        return;
      }
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto mt-16 max-w-md">
      <div className="mb-4 flex justify-center">
        <OrgIdentity org={orgRef} secondary="none" />
      </div>
      <p className="text-center text-sm text-muted">
        {preview.inviterName ?? "Someone"} invites you to join the team "{preview.orgName}" ({preview.emailMasked}) as{" "}
        <Badge variant="accent">{roleLabel}</Badge>
      </p>

      <form onSubmit={handleRegister} className="mt-5 flex flex-col gap-3">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label="Password" hint="At least 8 characters" required>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <Button type="submit" loading={busy}>
          Create account and join
        </Button>
      </form>
      <p className="mt-3 text-center text-xs text-muted">
        Already have an account?{" "}
        <Link to={`/login?next=${encodeURIComponent(`/invite/${token}`)}`} className="underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
