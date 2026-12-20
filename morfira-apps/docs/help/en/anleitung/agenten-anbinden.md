# Connect agents (`agenten-anbinden`)

> Connect an AI agent (Claude, Claude Code, ChatGPT, Copilot Studio) to Morfira — via sign-in (OAuth) or token, with the permissions of your own person.

## Overview

An agent works in Morfira **on behalf of a person**: it may do what the person may do, never more — their pages, their role, never as admin. What it does appears with the person’s name in the log and in **Oversight** (shield icon in the header); what needs consent, it puts to the person.

**Prerequisite:** An admin has allowed personal access (Administration → Connections → MCP access, “People may create access for their own agents”), and the app releases tools for agents (app variable `AGENT_TOOLS_ENABLED=true`).

**Two ways to the same access:**
- **Sign in (OAuth):** In the agent, enter only the address `https://<instanz>/mcp`. It opens the browser, you sign in, see who is asking, choose the duration and consent.
- **Token:** In “My account → Agents”, create an access and copy the token, which appears exactly once, into the agent’s configuration. For each client, the ready-made snippet is shown there.

Both ways end after the chosen duration (at most 90 days), with a locked account, and when you revoke the access in “My account → Agents”. After a revocation, some agents (such as claude.ai) ask again on their own; the consent page then mentions the revocation, and you can allow only after an explicit checkmark.

**Letting it build (admins only):** If the admin has switched on “Admins' agents may build”, “My account” or the consent page offers an instance admin the checkbox “may build” — for at most 7 days. The agent then creates and changes tables, pages, actions and workflows, with the build assistant’s tools. Every build runs with a checkpoint; **Oversight** shows what it changed, and “Back to before” resets the app. Data, permissions, connectors and deleting stay with the human.

**What runs without a human click, the agent does not arm:** A workflow with an event, schedule or scheduled poll and an action with a webhook are created **switched off** as soon as they act outward (send, delete, a writing operation, AI, tasks for humans — the same rule as for the level of an action; this includes reading a foreign system, and what the automation triggers). The agent never gets a webhook’s token — you generate it in the action editor. The agent does not accept new steps with an outward effect on a switched-on automation, including on an action that such a workflow calls. You switch on in the editor. A workflow the agent builds lies entirely within its app and uses only connectors the app may see. If an automation that an agent built or changed calls a connector, **Oversight** shows which agent built it when and who switched it on.

## Requirements & limits

- **Own certificate:** If the instance runs without a domain (IP or internal name), it uses its own certificate authority. Your computer must trust it — otherwise the connection fails, and Claude Code reports “unable to get local issuer certificate” in `/mcp` (when signing in, “SDK auth failed: unable to get local issuer certificate”). Remedy for both ways: download the file from `https://<instanz>/morfira-root.crt` and start Claude Code with `NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt`.
- **Cloud agents** (claude.ai, ChatGPT, Copilot Studio) call from their provider’s network. They reach only an instance that is reachable from the internet with a domain and a public certificate.
- What an agent reads goes to its provider. Whether that is acceptable in your operation is for the admin to decide with the switch.

## Examples

### Example 1: Claude Code — with sign-in

```bash
# only without a domain (own certificate authority):
export NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt
claude mcp add --transport http morfira https://<instanz>/mcp
claude
```

Then in Claude Code `/mcp` → `morfira` → Sign in; the browser opens the consent page.

### Example 2: Claude Code — with token and own certificate

```bash
export NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt
claude mcp add --transport http morfira https://<instanz>/mcp --header "Authorization: Bearer <DEIN-TOKEN>"
```

### Example 3: Other clients (mcp.json: Cursor, VS Code, MCP Inspector)

```json
{
  "mcpServers": {
    "morfira": { "type": "http", "url": "https://<instanz>/mcp" }
  }
}
```

## Tips & pitfalls

- **claude.ai / Claude Desktop:** Settings → Connectors → add custom connector, address `https://<instanz>/mcp`. Sign-in runs in the browser.
- **ChatGPT:** Turn on Developer Mode, create a connector with the address, sign-in via OAuth.
- **Copilot Studio:** Tool “MCP server”, authentication “API key” in the header `Authorization` with `Bearer <Token>` — or OAuth.
- “unable to get local issuer certificate”? The computer is missing the instance’s certificate — see above. A 401 means: token wrong, expired or revoked — or the admin has switched off personal access.
- **Servers from a `.mcp.json` in the project:** Claude Code asks on first start in this folder whether it may use it. If you choose “without”, `morfira` no longer shows as connected afterward; `claude mcp reset-project-choices` in the project folder asks the question again. The file applies only when Claude Code starts in this folder.
