# REST API from template (`konnektor-vorlagen`)

> Create a ready-made connection to Jira Cloud or Microsoft Graph (mail, calendar) from a template — or pass on your own REST API as a template file.

## Overview

A **template** is a REST API with its operations as a file: address, sign-in, what each operation does, and placeholders for what only you know (your Jira site, your Microsoft tenant, the **name** of the secret that holds the key). Morfira ships templates **factory-made**; a template from a **file** counts as foreign. An installed **skill** can also supply templates (e.g. from your IT service provider) — they appear in the selection with “from skill …” and also count as foreign.

**Creating:** Administration → Connections → Data sources → REST API → **From template** → search for and choose the template → choose the sign-in type (if there are several) → enter the values → read the preview (target, where the secret goes, every operation with method, path and effect) → **Create switched off**. After that: create the secret under Connections → Secrets, “Test”, for a connected account “Connect”, then **Activate** — the follow-up question names every operation once more.

**Not verified against the service:** The factory templates are written from the public documentation of Atlassian and Microsoft and checked against simulated test servers — **not** against Jira or Microsoft 365. Before you use an operation, check it with the test run in the operations editor. What to check on first real use is listed in the section “Check on first real use” below.

**Passing on:** In the list, **As template** on a REST API first shows what goes into the file, then downloads it. Credentials are removed; please check addresses and fixed values (rule below). Whoever passes the file on enters the test bench result and the sources.

**Newer version of a template:** A REST API you created belongs to you; an update from Morfira does not change it. In the “From template” dialog, “Compare with an existing REST API” shows which operations are new, changed or removed. Adopting means: create it under a new name, check it, switch pages and flows over, delete the old one — or update individual operations in the operations editor.

**Templates from skills:** Administration → Building blocks → Skills shows, in a skill’s details, its templates with the hosts they would contact; the follow-up question on activation names them too. The skill does not create a connector — only you do, via “From template”. In the list of REST APIs, the connector shows what it came from. An **update** of the skill does not change it; the list then shows “Skill now in version …” and offers the comparison. **Switching off or deleting** the skill removes the template from the selection — the connector stays and shows that the skill is missing.

## Requirements & limits

- It is **always** created switched off — even factory-made. A template never carries a secret and never a confirmation; a human provides both on this instance.
- Placeholders appear only in the address and the sign-in. A value in the host name is exactly one name part (letters, digits, hyphen), in the path exactly one segment — it cannot redirect the target to another host.
- A secret placeholder takes the **name** of a secret, never its value.
- Factory-made means only what ships with Morfira. A file stays foreign even if it carries the same identifier — its test bench result is then only a claim made by the file.
- A template from a skill is foreign like a file (“according to the skill”, no badge) — even if the skill is signed. A template that fails the check does not appear in the selection, but below it with the reason and in the skill’s details.
- Graph does not replace “Send email” here, nor the document inbox: no proof of delivery, attachments only under 3 MB.

## Examples

### Example 1: Jira: my issues

Template “Jira Cloud”, site `meinefirma`, email of the service account, secret `JIRA_API_TOKEN`. A table with the data source REST API → “Jira Cloud” → operation “Search issues (JQL)” shows the account’s open issues without further settings; columns `key`, `fields.summary`, `fields.status.name`. A button with an action “Connector operation → Create issue” (project ID and issue type ID from “Read projects” and “Issue types of a project”).

### Example 2: Inbox of a shared business mailbox

Template “Microsoft Graph”, sign-in “As application”, tenant, client ID, secret `GRAPH_CLIENT_SECRET`, test mailbox `info@firma.de`. Table: operation “Read mails” with `postfach = info@firma.de`; button: “Send mail” with To, Subject and Text. The tenant limits the application’s access to this mailbox (details below).

## Tips & pitfalls

- Changing a status by name (Jira) takes two steps: read “Possible status transitions”, take the ID for the name, then “Execute status transition”.
- The assistant can list factory templates and create a REST API from one (switched off); you switch it on. It does not offer templates from files and skills.
- Dialogs close with Escape; Tab stays inside the dialog. If you have entered something, Escape first asks “Discard changes?” — Enter discards nothing there; Escape or “Cancel” takes you back to the form.
- An update, or a rollback to an old version, of a skill with templates asks first — with the hosts the templates contact; a new host is listed first.
- “Drafted by the assistant” on a skill or connector means: the assistant proposed the content, nobody has confirmed it — read what it brings along. The mark stays as long as an update carries over assistant content unchanged.

## In depth

<details>
<summary>Jira Cloud: setup and permissions</summary>

1. Create a **separate Atlassian account** for Morfira (not an employee’s) and give it in Jira only the necessary project permissions: browse projects; for writing, create issues, edit issues, add comments, transition issues.
2. With this account, create a token under id.atlassian.com → Security → API token, and note the expiry date.
3. In Morfira, create a secret under Connections → Secrets (suggested name `JIRA_API_TOKEN`) with the token as its value.
4. From template “Jira Cloud”: choose the site (`https://meinefirma.atlassian.net` becomes `meinefirma`), the account’s email, and the secret. Test calls `/myself`.

| Operation | Effect | Jira permission |
|---|---|---|
| Search issues / of a project / changed since, read issue, projects, issue types | reads | Browse projects |
| Create issue | writes | Create issues |
| Change issue | writes | Edit issues |
| Create comment | writes | Add comments |
| Possible status transitions / Execute status transition | reads / writes | Transition issues (otherwise the list is empty) |

The search runs via `GET /rest/api/3/search/jql` — according to Atlassian, the old search is being removed. **Scheduled poll:** operation “Issues changed since”; the trigger adopts its recommendation (timestamp marker, field `fields.updated`, parameter `seit_ms`, identifier `key`, overlap 600 s). JQL reads a number without quotation marks as milliseconds since 1970 — regardless of the account’s time zone. According to Atlassian, new changes appear in the search with a delay; the overlap absorbs that, and the flow must tolerate duplicate deliveries.

</details>

<details>
<summary>Microsoft Graph: setup, limiting mailboxes, permissions</summary>

1. **Microsoft Entra admin center → App registrations → New registration.** Note the Application (client) ID and the Directory (tenant) ID.
2. **Certificates & secrets → New client secret.** Store the value in Morfira as a secret (suggested name `GRAPH_CLIENT_SECRET`) and note the expiry date.
3. **As application: limit access to mailboxes** (strongly recommended). An application permission from Entra applies to **every** mailbox of the tenant. Limit it with *RBAC for Applications* in Exchange Online: `New-ServicePrincipal`, `New-ManagementScope` (only the allowed mailboxes), `New-ManagementRoleAssignment -App <Client-ID> -Role "Application Mail.Read" -CustomResourceScope <Scope>` (likewise “Application Mail.Send”, “Application Calendars.ReadWrite”), verify with `Test-ServicePrincipalAuthorization`. Then do **not** additionally grant these permissions in Entra — otherwise the unlimited access applies. Changes take effect after 30 minutes to 2 hours.
4. Only if you deliberately mean all mailboxes: API permissions → Microsoft Graph → Application permissions and admin consent.
5. **With a connected account:** under Authentication, enter the redirect address that Morfira shows on the connector; delegated `offline_access`, `Mail.Read`, `Mail.Send`, `Calendars.ReadWrite`; then click “Connect” on the connector.

| Operation | Effect | Application permission (least) |
|---|---|---|
| Read mails, of a sender, read mail, attachments, delta mails | reads | `Mail.Read` (the default fields contain `bodyPreview`; `Mail.ReadBasic.All` does not cover that) |
| Send mail (also with attachment) | writes | `Mail.Send` |
| Events in a time range, delta events | reads | `Calendars.Read` (`Calendars.ReadBasic` without body text) |
| Create, change, delete event | writes / deletes | `Calendars.ReadWrite` |

**Not included:** no replacement for “Send email” and the document inbox; no proof of delivery (`202` means accepted, not delivered); attachments only one at a time and under 3 MB; delta for mails per folder, deleted ones come with `@removed`; if a delta marker expires, the poll stays in error until the state is reset.

</details>

<details>
<summary>Check on first real use</summary>

None of this has run against Jira or Microsoft 365. Use the test run (REST API → Edit → Operations) to check what your own usage touches:

- **Graph:** token with tenant and scope `https://graph.microsoft.com/.default`; the mailbox in the path percent-encoded (`info%40firma.de`, unencoded in the test path); `$filter` with spaces (Morfira encodes `+`); `$select`, `$top` and a delta token, which Morfira encodes as `%24select` etc.; `sendMail` with `message` in lowercase, response `202`; an attachment just under 3 MB; whether the attachment list carries `contentBytes`; time zone “W. Europe Standard Time” in summer and winter; whether the delta path accepts the folder name `inbox`; what Graph answers for an expired delta marker; connecting with a connected account.
- **Jira:** Basic with email and API token (test `/myself`); the default search with paging via `nextPageToken`; `updated >= <Millisekunden>` in the advanced search; escaping a project key with `"`; creating with project and issue type ID; changing only with the fields that are set (without a field the operation sends nothing); **Read after write:** an issue just created may appear in the search only after a delay; “Read projects” with a search that finds nothing answers with `404` instead of an empty list, according to its description; throttling `429` with `Retry-After`.
- **Sign-in on a schedule:** A wrong token in a scheduled poll can trigger a CAPTCHA lock on the account after repeated failed sign-ins. On a rejected sign-in the poll backs off and immediately reports a fault in the operations check — then check the token before the next tick.

</details>

<details>
<summary>What “As template” writes into the file</summary>

**As template** shows what is in the file before downloading. The rule:

- **Replaced by placeholders:** every secret of the sign-in, user and client identifier, every additional sign-in field, the **host** of every address. If the REST API comes from a factory template, that template’s placeholders return (site, tenant, test mailbox) together with sources, setup and limits.
- **Removed:** query and fragment of the addresses, the internal network permission, every default header except `Accept`, `Accept-Language`, `Accept-Encoding`, `Content-Type`, `Prefer`, `Cache-Control`, a custom test path, the confirmations “reads via POST”.
- **Stays, please check:** every other value you entered — paths, labels, descriptions, presets and constants of the operations, values of retained headers. The list names every such place (generated from the finished file); for a factory template, only what differs from it. The sign-in scope becomes a placeholder unless it is the factory template’s scope. Read the file before you pass it on.

At the recipient, the file counts as **foreign**: its test bench result is a claim made by the file.

</details>

## Related elements

- anleitung/abfrage-trigger – poll new mails or changed issues on a schedule
- connector_call – call an operation in an action or workflow
