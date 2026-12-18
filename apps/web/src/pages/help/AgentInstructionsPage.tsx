import { Link } from "react-router-dom";
import { PageContainer } from "../../components/PageContainer";
import { PageHeader } from "../../components/ui/PageHeader";
import { Card, CardHeader } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Table, THead, TBody, TR, TH, TD } from "../../components/ui/Table";

// Moved out of /admin — connecting an agent is something every user does for their own team, not
// a superadmin-only concern. /admin/instructions redirects here for old links/bookmarks.
export function AgentInstructionsPage() {
  const origin = window.location.origin;

  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        "open-artifacts": {
          // ?orgId= sets the default team for this project — omit it if the key only belongs to one team.
          url: `${origin}/mcp?orgId=<team-id>`,
          headers: { Authorization: "Bearer oa_live_xxxxxxxxxxxxxxxxxxxxxxxx" },
        },
      },
    },
    null,
    2,
  );

  return (
    <PageContainer>
      <PageHeader title="Connect agents" description="Skill installation, authorization, and a command cheat sheet for AI agents." />

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader title="1. Install the skill via skills.sh" />
          <p className="mb-3 text-sm text-muted">
            The skill teaches any AI agent (Claude Code, Cursor, Codex, Windsurf, Antigravity, and others) to work with your
            Open Artifacts instance: install the <code>@emaxe/oa</code> CLI, sign in, publish artifacts, and return links to the chat.
            It ships with four ready-made design systems (dashboards, reports, promo/presentations, diagrams). The agent
            picks the right one before publishing, so artifacts look consistent.
          </p>

          <div className="mb-3.5">
            <strong className="text-sm text-fg">Install in the current project (recommended):</strong>
            <CodeBlock text="npx skills add emaxe/open-artifacts" />
          </div>
          <div>
            <strong className="text-sm text-fg">Install globally (for all projects on this computer):</strong>
            <CodeBlock text="npx skills add emaxe/open-artifacts -g" />
          </div>
        </Card>

        <Card>
          <CardHeader title="2. Authorize the agent on the server" description="Personal access fits most cases. Use an agent key for CI and narrow permissions." />

          <div className="mb-4">
            <strong className="text-sm text-fg">Option A: personal access (recommended)</strong>
            <p className="my-1 text-sm text-muted">1. The agent runs this in a terminal:</p>
            <CodeBlock text={`oa login --server ${origin}`} />
            <p className="my-1 text-sm text-muted">
              2. The agent prints a one-time code (for example, <code>ABCD-1234</code>) and a confirmation link.
            </p>
            <p className="my-1 text-sm text-muted">
              3. Open the{" "}
              <Link to="/activate" className="font-medium text-fg underline">
                confirmation page (/activate)
              </Link>{" "}
              and click "Allow".
            </p>
            <p className="my-1 text-sm text-muted">
              4. The key is saved to <code>~/.config/open-artifacts/credentials.json</code> and works in all your
              teams, with your current role in each. Pick a team for a specific project:
            </p>
            <CodeBlock text={"oa orgs\noa use <team-slug>"} />
            <p className="my-1 text-sm text-muted">
              The choice is saved in <code>.oa.json</code> next to the project (no secrets, safe to commit), not globally on
              the computer.
            </p>
          </div>

          <div>
            <strong className="text-sm text-fg">Option B: agent key locked to one team (for CI)</strong>
            <p className="my-1 text-sm text-muted">
              Interactive: <code>oa login --agent</code>. On the{" "}
              <Link to="/activate" className="font-medium text-fg underline">
                /activate
              </Link>{" "}
              page you must choose a team explicitly. Or create a key manually in the web UI: pick a team in the sidebar,
              open the "Agents" tab, and click "Create key". Then pass the agent these variables:
            </p>
            <CodeBlock text={`export OA_SERVER="${origin}"\nexport OA_TOKEN="oa_live_xxxxxxxxxxxxxxxxxxxxxxxx"`} />
          </div>
        </Card>

        <Card>
          <CardHeader title="3. CLI command cheat sheet for agents" description={<>Commands via the installed CLI <code>@emaxe/oa</code>.</>} />
          <Table>
            <THead>
              <TR>
                <TH className="w-2/5">Command</TH>
                <TH>Description</TH>
              </TR>
            </THead>
            <TBody>
              <TR>
                <TD><code>oa whoami</code></TD>
                <TD className="text-muted">Check token validity, server, key type, and the selected team</TD>
              </TR>
              <TR>
                <TD><code>oa orgs</code></TD>
                <TD className="text-muted">List teams available to the personal key, with the current one marked</TD>
              </TR>
              <TR>
                <TD><code>oa use &lt;team-slug&gt;</code></TD>
                <TD className="text-muted">Set the default team for the current project (or <code>--global</code> for the whole computer)</TD>
              </TR>
              <TR>
                <TD><code>oa push report.html --title "Report" --share</code></TD>
                <TD className="text-muted">Publish HTML/Markdown/SVG/Mermaid and generate a public link right away</TD>
              </TR>
              <TR>
                <TD><code>{`oa push report.html --id <id> --message "v2"`}</code></TD>
                <TD className="text-muted">Update an existing artifact (keeps version history)</TD>
              </TR>
              <TR>
                <TD><code>{`oa share <id> --password "123" --expires 7d`}</code></TD>
                <TD className="text-muted">Share an artifact with password protection or an expiry</TD>
              </TR>
              <TR>
                <TD><code>oa list</code></TD>
                <TD className="text-muted">List all published artifacts in the current team</TD>
              </TR>
              <TR>
                <TD><code>{`oa get <id> -o local.html`}</code></TD>
                <TD className="text-muted">Download the artifact's current content from the instance</TD>
              </TR>
            </TBody>
          </Table>
        </Card>

        <Card>
          <CardHeader
            title="4. Connect via MCP (Model Context Protocol)"
            description={<>Built-in MCP server at <code>{origin}/mcp</code>. Connect it directly in Cursor, Claude Desktop, or Claude Code without the CLI.</>}
          />
          <CodeBlock text={mcpConfig} />
          <p className="mt-3 text-sm text-muted">
            A personal key sees all your teams. The <code>?orgId=</code> URL parameter sets the default team for this
            project config (usually <code>.mcp.json</code> next to the project). If the key has only one team, the parameter is not
            needed. If there are several teams and <code>orgId</code> is not set, the tools return the list of teams and ask you to choose.
            An agent key (Option B) always works in its single team, so it needs no parameter.
          </p>
          <p className="mt-2 text-sm text-muted">
            <b>Available MCP tools:</b> <code>whoami</code>, <code>list_orgs</code>, <code>list_artifacts</code>,{" "}
            <code>get_artifact</code>, <code>create_artifact</code>, <code>update_artifact</code>, <code>delete_artifact</code>,{" "}
            <code>create_share</code>, <code>list_shares</code>, <code>revoke_share</code>.
          </p>
        </Card>
      </div>
    </PageContainer>
  );
}

