<!-- translated from SECURITY.de.md, sha256:ad12ae2273a0 -->
**English** · [Deutsch](SECURITY.de.md)

# Security policy

## Reporting vulnerabilities

Please report security vulnerabilities **privately**, not as a public issue:

1. **GitHub (preferred):** in the repository under *Security → Report a vulnerability*
   (private vulnerability reporting).
2. **Email:** `kontakt@morfira.de`, if you do not have a GitHub account. Please put “Security” in the subject.

Helpful details: the affected part (Apps, Core, Solver, bundle and scripts), version (release or commit), steps to
reproduce, possible impact. We aim to acknowledge receipt within five business days. Morfira is a **preview** and is
maintained by a single person; there are no guaranteed response times.

## Supported versions

Only the latest published state is supported. Fixes ship with the next state; older states do not get fixes of their
own.

This also applies to the ready-made images of a version. Besides Morfira they contain unchanged packages of their
Linux distribution (list per image under `/usr/share/doc/morfira/packages.tsv` and on the release). An image is
built once for the release and not rebuilt afterwards: a security fix of the distribution arrives only with the next
version of Morfira. The base images are pinned by digest, so your own build of the same state contains the same
packages. If you need a fix sooner, raise the pins with `scripts/base-images.sh --update` and build yourself
(`MORFIRA_IMAGES=build`, see [`docs/BACKUP-UPGRADE.md`](./docs/BACKUP-UPGRADE.md)).

## Trust levels

Who may do what determines how far a flaw reaches. Morfira distinguishes:

| Level | What it can do | Consequence |
|---|---|---|
| **Instance admin** | Set up plugins, code steps, SQL connections, models, MCP servers and accounts; grant permissions to agents | equivalent to **code execution on the server**: only people you would trust with the server |
| **App manager** | Build and oversee the pages, workflows, data and agents of their own app | can build agents, but cannot give them tools, knowledge, models or MCP servers; only the instance admin can do that |
| **User** | View and change what the pages of their roles offer | — |
| **Development mode** | The bundle's default (`ENVIRONMENT=development`): dev login, startup guards only warn, placeholder keys are accepted | **only on your own machine.** For production, use the overlay `docker-compose.morfira.prod.yml`: only with it are the startup guards hard and the dev login blocked |

## What Morfira secures, and how far

State of this preview, verified against the code. Every promise names its limit.

- **SQL connections are read-only.** Apps lets through only a single `SELECT`/`WITH` statement without blocked
  functions; Core additionally opens the transaction as `READ ONLY`.
- **Approvals for AI actions that write** (Core): actions that write to the outside go through an approval workflow.
  *Limit:* approval rules can pre-approve, and the protection can be bypassed via agent messages, events and the
  agent-wide memory (prompt injection, see below). An approval rule may be created without conditions and may
  pre-approve up to 1000 calls a day. If an external MCP server declares a tool as read-only (`readOnlyHint`), Core
  believes it; a writing tool would then run without approval. An admin can only tighten the classification.
- **Graded confirmation for AI actions** (Apps): deleting and actions with an external effect require a code that the
  human types themselves. In a new app this applies to every action out of the box. *Limit:* where it is switched off
  per app — and in apps created before this default —, the app's assistant, the build assistant and external agents
  with the right to trigger actions carry out simple actions immediately. Data changes can be rolled back per run, those of a workflow too — but not what went out
  externally.
- **Check of outgoing addresses** (Apps): HTTP steps, webhooks and plugin calls resolve the host and block private
  and internal networks. *Limit:* DNS rebinding (between the check and the request) remains open; in Core, webhook,
  MCP and model addresses are not checked.
- **Secrets are stored encrypted** (AES-256-GCM in Apps, Fernet in Core) or as a reference. *Exception:* the
  `database_url` of the Core tool `sql_query` is stored in plain text and appears in approvals, events and
  notifications.
- **Login:** Apps works with bearer tokens (JWT) and revocation, plus local accounts, OIDC or LDAP. Core has no JWT;
  it works with API keys.
- **Permissions per row** (Apps): a table can say that each person sees only their own rows and named roles see
  all. The database enforces it on every path (PostgreSQL row-level security) — page, search, selection list,
  history and hand-written SQL; without saying who is asking, a protected table shows nothing. The assistant,
  “Today”, routines and a person's agent see that person's rows, the agent never as manager; an MCP access without
  a person sees none until the instance admin gives it “All rows”. *Limit:* only with separate database roles. The
  app's managers, instance admins, workflows, schedules, webhooks and actions “with system view” see every row;
  what they pass on to people (tasks, notifications, emails) is their author's responsibility. A value in a
  unique field reveals that an invisible row exists, and a reference to an invisible row is accepted. Stored AI
  answers and run results outlive a change of permissions. There are no permissions per field.
- **Rate limiting** in process memory (lost on restart); in Core with gaps.
- **Protection of personal data from the model** (Core): can be switched on per setup. Patterns for email, IBAN,
  credit card, IP addresses and phone numbers are detected — **no names, no postal addresses**. Images and PDF scans
  are excluded, embeddings are unprotected.
- **Plugins** are statically examined at registration; the result is a report, not a block. Code execution (off by
  default) runs in a subprocess; the only boundary is a check of the syntax tree.
- **Security-relevant paths have mandatory tests** in the CI gate.

## Known limits of this preview

Deliberately not yet fixed. Anyone operating Morfira should know them.

| Severity | Limit |
|---|---|
| medium | The login token is stored in `localStorage` and is valid for at most 24 hours. This is a deliberate decision: it travels only as a header, never as a cookie, so that the browser does not attach it to foreign requests. A script that gets into the page could read it. Against that stand the sign-out after 60 minutes of inactivity (measured in the browser, adjustable) and a second factor for local accounts — which is voluntary and cannot be enforced. |
| medium | `scripts/enable-tls.sh` puts development mode with dev login into the local network; there the startup guards only warn. |
| medium | `install.sh` with the prod overlay ends up with HTTP on all interfaces; the Core frontend sends no Content Security Policy. |
| medium | The root key of the internal certificate authority is stored unencrypted in the volume. |
| medium | Prompt injection: see “Approvals” above. |
| medium | Approval rules without conditions and the trust in the `readOnlyHint` of external MCP servers: see “Approvals” above. |
| medium | Evidence in Core is time-limited: agent runs, tool calls and decided approvals are deleted after 90 days. Who decided an approval is kept permanently in Morfira's audit log — without the content of the action, and not for expired approvals. |
| medium | SSRF: see “Check of outgoing addresses” above. |
| medium | Plain-text `database_url` in Core: see “Secrets” above. |
| medium | No permissions per field (“cost rate only for the foreman”); until then a sensitive column belongs in a table of its own with a row rule. |
| low | Permissions per row: unique fields and references reveal invisible rows — see “Permissions per row” above. |
| low–medium | The identity is the username, the same across all login methods. Two providers with the same name mean the same person. |
| — | Code sandbox and plugin scan: see above. |
| — | Protection of personal data by patterns only: see above. |
| low | The Solver has no login by default and calls any callback address it is given; it is reachable only in the bundle's internal network. |
| — | Updates are built from source; the update source is not verified by a signature. |
| low | Minor leaks in operations scripts and backups, gaps in rate limiting in Core, an incomplete block list for the reader role, path tokens in the nginx log, small deviations in OIDC/OAuth. |

What Morfira sends to the outside by default (update check, language data for text recognition) is listed in the
README under “What goes out”.
