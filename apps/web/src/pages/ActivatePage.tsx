import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PageContainer } from "../components/PageContainer";
import { Card } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Input, Select } from "../components/ui/Input";
import { Field } from "../components/ui/Field";
import { Badge } from "../components/ui/Badge";
import { Spinner } from "../components/ui/Spinner";

interface PendingRequest {
  agentName: string;
  scopes: string[];
  grantKind: "agent" | "user";
  expiresAt: string;
}

export function ActivatePage() {
  const { me, loading } = useAuth();
  const [params] = useSearchParams();
  const [code, setCode] = useState(params.get("code") ?? "");
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [orgId, setOrgId] = useState(me?.orgs[0]?.orgId ?? "");
  const [status, setStatus] = useState<"idle" | "done" | "denied">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (me && me.orgs.length > 0 && !orgId) setOrgId(me.orgs[0]!.orgId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function lookup() {
    setError(null);
    try {
      const data = await api.get<PendingRequest>(`/oauth/device/pending?code=${encodeURIComponent(code)}`);
      setPending(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Code not found or expired");
      setPending(null);
    }
  }

  useEffect(() => {
    if (code) lookup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function approve() {
    // A personal-key request isn't locked to one team — no orgId to send (see routes/oauth-device.ts).
    await api.post("/oauth/device/approve", pending?.grantKind === "user" ? { userCode: code } : { userCode: code, orgId });
    setStatus("done");
  }

  async function deny() {
    await api.post("/oauth/device/deny", { userCode: code });
    setStatus("denied");
  }

  if (loading) return <Spinner />;
  if (!me)
    return (
      <PageContainer>
        <p className="text-sm text-muted">
          <Link to="/login" className="underline">Sign in</Link> first to approve the agent.
        </p>
      </PageContainer>
    );

  if (status === "done")
    return (
      <PageContainer>
        <Card className="mx-auto max-w-md text-center">Done! The agent is authorized. Return to your CLI or agent.</Card>
      </PageContainer>
    );
  if (status === "denied")
    return (
      <PageContainer>
        <Card className="mx-auto max-w-md text-center">Request denied.</Card>
      </PageContainer>
    );

  return (
    <div className="mx-auto mt-[10vh] max-w-md px-4">
      <h2 className="mb-4 text-xl font-semibold text-fg">Approve agent</h2>
      <Card>
        <div className="flex flex-col gap-3">
          <Field label="Code from your terminal">
            <Input placeholder="e.g. WXYZ-1234" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </Field>
          <Button variant="secondary" onClick={lookup}>
            Find request
          </Button>
          {error && <p className="text-sm text-danger">{error}</p>}

          {pending && (
            <>
              <p className="text-sm text-fg">
                <strong>{pending.agentName}</strong> is requesting {pending.grantKind === "user" ? "personal access" : "access"}:
              </p>
              <div className="flex flex-wrap gap-1">
                {pending.scopes.map((s) => (
                  <Badge key={s}>{s}</Badge>
                ))}
              </div>
              {pending.grantKind === "user" ? (
                <p className="text-sm text-muted">
                  The key will work in all your teams (now and in the future) with your current role in each.
                  It has no access to admin functions.
                </p>
              ) : (
                <Field label="Team">
                  <Select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
                    {me.orgs.map((o) => (
                      <option key={o.orgId} value={o.orgId}>
                        {o.name || o.orgId.slice(0, 8)}
                        {o.role ? ` (${o.role})` : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="flex gap-2">
                <Button onClick={approve}>Approve</Button>
                <Button variant="danger" onClick={deny}>
                  Deny
                </Button>
              </div>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
