<!-- translated from CONNECTOR-VORLAGEN.de.md, sha256:2044860112ef -->
**English** · [Deutsch](CONNECTOR-VORLAGEN.de.md)

# REST API from template: Jira Cloud and Microsoft Graph

> ## ⚠ Untested against the service
>
> **Neither template has ever run against Jira or Microsoft 365.** They are written from the public
> documentation of Atlassian and Microsoft (read from 2026-11-11 to 2026-11-13) and their
> OpenAPI descriptions, and tested against simulated test servers. What Microsoft or
> Atlassian actually accepts only shows with your first real call. **Before using any operation,
> check it with the test run** (Administration → Connections → REST API → Edit →
> Operations → Test run) and work through the list [Check on first real use](#check-on-first-real-use).
> Decision and technique: Apps ADR 0447.

The same content is available in the product’s help: the guide **“REST API from template”** (Help center,
or in the “From template” dialog → “Open the guide”).

## In short

1. Set up at the provider (sections below): account or app registration, key.
2. In Morfira, create the secret under **Administration → Connections → Secrets** (remember the name).
3. **Connections → Data sources → REST API → From template**, choose the template, enter the values, read the
   preview, **Create switched off**.
4. **Test**; for “with a connected account” click **Connect**, then **Activate** — the confirmation lists every
   operation with method, path and effect.
5. Check every operation you use once with the test run.

A connector from a template **always arrives switched off**, without a secret and without confirmation.
After that it belongs to you: an update of Morfira does not change it.

---

## Jira Cloud

**Base address:** `https://<site>.atlassian.net/rest/api/3` — you enter only `<site>`.
**Sign-in:** Basic with the email address of an Atlassian account and an API token
([Atlassian: Basic auth for REST APIs](https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/)).
**Test:** `GET /myself`.

### Set up at Atlassian

1. Create an Atlassian account for Morfira — **a dedicated service account is recommended**, not the account
   of an employee: every call runs with its permissions, and in Jira its name appears on every
   issue created.
2. Give the account in Jira only the projects and permissions the integration needs (table below).
3. With this account, create an API token at <https://id.atlassian.com/manage-profile/security/api-tokens>;
   note the expiry date — when it expires, every call fails with 401.
4. In the Atlassian profile, check the account’s **time zone**. JQL reads a date in quotation marks in
   that time zone. The operation “Issues changed since” avoids this (it sends milliseconds).

### Permissions per operation

| Operation (key)                                               | Method and path                        | Effect   | Jira project permission                                               |
| ------------------------------------------------------------- | -------------------------------------- | -------- | --------------------------------------------------------------------- |
| Search issues (`vorgaenge_suchen`)                            | `GET /search/jql`                      | reads    | Browse projects                                                       |
| Issues of a project (`vorgaenge_eines_projekts`)              | `GET /search/jql`                      | reads    | Browse projects                                                       |
| Issues changed since (`vorgaenge_geaendert_seit`)             | `GET /search/jql`                      | reads    | Browse projects                                                       |
| Read issue (`vorgang_lesen`)                                  | `GET /issue/{schluessel}`              | reads    | Browse projects                                                       |
| Create issue (`vorgang_anlegen`)                              | `POST /issue`                          | writes   | Browse projects, Create issues                                        |
| Edit issue (`vorgang_aendern`)                                | `PUT /issue/{schluessel}`              | writes   | Browse projects, Edit issues                                          |
| Create comment (`kommentar_anlegen`)                          | `POST /issue/{schluessel}/comment`     | writes   | Browse projects, Add comments                                         |
| Possible status transitions (`uebergaenge_lesen`)             | `GET /issue/{schluessel}/transitions`  | reads    | Browse projects; without “Transition issues” the list is empty        |
| Execute status transition (`uebergang_ausfuehren`)            | `POST /issue/{schluessel}/transitions` | writes   | Browse projects, Transition issues                                    |
| Read projects (`projekte_lesen`)                              | `GET /project/search`                  | reads    | Browse projects                                                       |
| Issue types of a project (`vorgangstypen_eines_projekts`)     | `GET /issuetype/project`               | reads    | Browse projects                                                       |
| Own account (`eigener_benutzer`)                              | `GET /myself`                          | reads    | Access to Jira                                                        |

Source of the permissions: the “Permissions required” sections of the OpenAPI description
(`swagger-v3.v3.json`, as of 2026-11-11). The search uses `search/jql`; the old search
`/rest/api/3/search` is “Currently being removed” according to Atlassian.

### What the template cannot do

- **Status by name** in one call — it takes two steps: read “Possible status transitions”, take the ID
  for the name, then “Execute status transition”.
- **Creating with key and name** — the documentation shows project ID and issue type ID; the IDs
  come from “Read projects” and “Issue types of a project”.
- **Formatted text** — description and comment go as a single paragraph; when read, the description
  comes back as an ADF object, not as text.
- **File attachments** (Jira requires `multipart`; the “HTTP request” step remains for that).
- **OAuth 2.0 or a service account with client credentials** (different base path via `api.atlassian.com`).

### Scheduled polling: changed issues

Operation “Issues changed since”, trigger **timestamp marker**: field `fields.updated`, parameter
`seit_ms`, identifier `key`, **overlap 600 s**. The JQL is
`project = "<project>" AND updated >= <milliseconds> ORDER BY updated ASC, key ASC`. JQL reads a number
without quotation marks as milliseconds since 1970 — independent of the account’s time zone and more
precise than the minutes of a date. According to Atlassian, the search may show new changes with a delay; the
overlap covers this, and duplicate delivery is possible (the flow must tolerate it).

---

## Microsoft Graph

**Base address:** `https://graph.microsoft.com/v1.0`.
**Two sign-in types** (choose when creating):

- **As an application** (client credentials) — for operations mailboxes such as `info@…`, without a signed-in
  person. Token address `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`, scope
  `https://graph.microsoft.com/.default`
  ([Microsoft: Client credentials flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow)).
- **With a connected account** (authorization code) — a person connects their account; all calls run with
  their permissions. Connect as described in [CONNECTOR-OAUTH2-KONTO.md](CONNECTOR-OAUTH2-KONTO.md).

**Test:** reads the inbox of the test mailbox (`GET /users/<mailbox>/mailFolders/inbox`).

### Set up in Microsoft Entra and Exchange Online

1. **Microsoft Entra admin center → App registrations → New registration.** Note down:
   application (client) ID and directory (tenant) ID.
2. **Certificates & secrets → New client secret.** Store the **value** in Morfira as a secret
   (suggested name `GRAPH_CLIENT_SECRET`) and note the expiry date.
3. **As an application — limit access to mailboxes (strongly recommended).** An application permission
   such as `Mail.Send` from Entra applies to **every** mailbox of the tenant: Morfira could send as any
   employee. Limit it with **RBAC for Applications in Exchange Online**
   ([Microsoft Learn](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac), as of
   2026-10-27):
   1. `New-ServicePrincipal -AppId <Client-ID> -ObjectId <object ID of the service principal> -DisplayName Morfira`
   2. `New-ManagementScope` with a filter on the permitted mailboxes (or an administrative unit)
   3. `New-ManagementRoleAssignment -App <Client-ID> -Role "Application Mail.Read" -CustomResourceScope <Scope>`
      — likewise `"Application Mail.Send"` and, for the calendar, `"Application Calendars.ReadWrite"`
   4. `Test-ServicePrincipalAuthorization -Identity <Client-ID> -Resource <mailbox>`

   **Then do not additionally grant these permissions in Entra.** Microsoft: an unrestricted
   permission from Entra and a restricted one from RBAC together result in “no effective resource scoping”.
   Changes take effect after 30 minutes to 2 hours.

4. **Only if you deliberately mean all mailboxes:** API permissions → Microsoft Graph →
   add application permissions (table below) and grant admin consent.
5. **With a connected account:** Authentication → platform “Web” → enter the callback address that
   Morfira shows under the connector; delegated permissions `offline_access`, `Mail.Read`,
   `Mail.Send`, `Calendars.ReadWrite`.

### Permissions per operation

| Operation (key)                                   | Method and path                                | Effect   | Application (smallest)                                                                                                                                                                    | Source                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Read mails (`mails_lesen`)                        | `GET /users/{postfach}/messages`               | reads    | `Mail.Read` — the default fields include `bodyPreview`, which `Mail.ReadBasic.All` does not cover according to the permissions reference (without `bodyPreview` in `$select`, `Mail.ReadBasic.All` is enough) | [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0)          |
| Mails from a sender (`mails_von_absender`)        | `GET /users/{postfach}/messages` with `$filter` | reads   | as above                                                                                                                                                                                  | as above                                                                                                     |
| Read mail (`mail_lesen`)                          | `GET /users/{postfach}/messages/{nachricht}`   | reads    | `Mail.Read`                                                                                                                                                                               | [Get message](https://learn.microsoft.com/en-us/graph/api/message-get?view=graph-rest-1.0)                   |
| Send mail (`mail_senden`)                         | `POST /users/{postfach}/sendMail`              | writes   | `Mail.Send`                                                                                                                                                                               | [sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)                    |
| Send mail with attachment (`mail_mit_anhang_senden`) | `POST /users/{postfach}/sendMail`           | writes   | `Mail.Send`                                                                                                                                                                               | as above                                                                                                     |
| Attachments of a mail (`anhaenge_lesen`)          | `GET …/messages/{nachricht}/attachments`       | reads    | `Mail.Read`                                                                                                                                                                               | [List attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments?view=graph-rest-1.0) |
| Read attachment (`anhang_lesen`)                  | `GET …/attachments/{anhang}`                   | reads    | `Mail.Read`                                                                                                                                                                               | [Get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0)             |
| Events in a time range (`termine_lesen`)          | `GET /users/{postfach}/calendarView`           | reads    | `Calendars.ReadBasic`                                                                                                                                                                     | [List calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0)  |
| Create event (`termin_anlegen`)                   | `POST /users/{postfach}/events`                | writes   | `Calendars.ReadWrite`                                                                                                                                                                     | [Create event](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0)             |
| Update event (`termin_aendern`)                   | `PATCH /users/{postfach}/events/{termin}`      | writes   | `Calendars.ReadWrite`                                                                                                                                                                     | [Update event](https://learn.microsoft.com/en-us/graph/api/event-update?view=graph-rest-1.0)                 |
| Delete event (`termin_loeschen`)                  | `DELETE /users/{postfach}/events/{termin}`     | deletes  | `Calendars.ReadWrite`                                                                                                                                                                     | [Delete event](https://learn.microsoft.com/en-us/graph/api/event-delete?view=graph-rest-1.0)                 |
| Mails of a folder (delta) (`mails_delta`)         | `GET …/mailFolders/{ordner}/messages/delta`    | reads    | `Mail.Read` (`bodyPreview` in the default fields)                                                                                                                                         | [message: delta](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0)              |
| Events in a time range (delta) (`termine_delta`)  | `GET /users/{postfach}/calendarView/delta`     | reads    | `Calendars.Read`                                                                                                                                                                          | [event: delta](https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0)                  |

With RBAC for Applications, the roles are named `Application Mail.Read`, `Application Mail.Send`,
`Application Calendars.ReadWrite` and so on.

### What the template cannot do

- **Not a replacement for “Send email”** and not for document intake (those stay with SMTP and IMAP,
  also with OAuth2: [MAIL-OAUTH2-M365.md](MAIL-OAUTH2-M365.md)).
- **No proof of delivery:** `sendMail` answers with `202 Accepted` without content — accepted does not mean
  delivered; non-delivery arrives as a message in the sender’s mailbox.
- **Attachments only under 3 MB and only one per mail**, as Base64 text (in the step `${vars.datei.base64}`).
  Larger ones need an upload session on another host — that does not work through an operation.
  Morfira does not check the size; Graph rejects ones that are too large.
- **Morfira does not limit mailbox permissions** — the tenant does (above, step 3).
- **Delta** applies to mails per folder (default inbox); deleted or moved mails arrive as an
  item with `@removed` — a flow must recognize and skip them. Delta for events applies only within the
  time range of the first call. If a delta marker expires, the scheduled poll stays in error until someone
  resets the state.
- **No on-premises Exchange server** — Graph exists only for Microsoft 365.

### Scheduled polling: new mails

Operation “New and changed mails of a folder (delta)”, trigger **follow-up address**, path
`@odata.deltaLink`, first call “from now on”. One run per new mail with `${vars.item}`
(`${vars.item.subject}`, `${vars.item.from.emailAddress.address}`). In the flow, first check whether
the item carries a field `@removed` (deleted or moved mail), and then skip it.

---

## Check on first real use

We could not clarify these points without access. Check each one your use touches, using the
test run:

**Microsoft Graph**

- [ ] Token: does a token come back with the tenant (GUID or domain) and scope `https://graph.microsoft.com/.default`, and is
      it sufficient for the operation (403 = permission or RBAC scope missing)?
- [ ] Mailbox in the path: does Graph accept the percent-encoded address (`info%40firma.de`) in the operations and
      the unencoded `@` in the test path?
- [ ] Query names: Morfira encodes `$select`, `$top`, `$filter` and a stored delta address with
      `$deltatoken` as `%24select` etc. — does Graph accept this?
- [ ] `mail_senden` sends `saveToSentItems` only if it is set (the docs: specify only for `false`).
- [ ] `$filter` with spaces: Morfira encodes spaces as `+`. Does Graph read that as a space?
- [ ] `sendMail`: is the mail accepted with `message`/`saveToSentItems` (spelling of the docs) —
      the OpenAPI description writes `Message`/`SaveToSentItems`? Does `202` come back?
- [ ] Attachment: does an attachment just under 3 MB go through in the `sendMail` body (the docs name no limit
      for the body)?
- [ ] Reading attachments: does the list carry `contentBytes`, or is “Read attachment” needed per attachment?
- [ ] Time zone: are events with `W. Europe Standard Time` handled correctly (daylight saving and standard time)?
- [ ] Delta: does the delta path accept the well-known folder name `inbox` (the delta page shows only IDs)? What
      does Graph answer to an expired marker (`syncStateNotFound`, `410 Gone`)?
- [ ] With a connected account: does connecting work (callback address, `offline_access`, PKCE), and does
      Microsoft send an issuer with the callback?

**Jira Cloud**

- [ ] Sign-in: does Basic with email and API token work (test “/myself”)?
- [ ] `search/jql`: with the default JQL, do your own open issues come back, with `fields` and paging via
      `nextPageToken`?
- [ ] “Issues changed since”: does the enhanced search accept `updated >= <milliseconds>` and return
      results sorted ascending?
- [ ] JQL escaping: does a project key with `"` or `\` remain a value (the rule is derived from an
      example, not documented as a rule)?
- [ ] Creating: do project ID and issue type ID work as text? What does Jira report for a required field
      of the project that the template does not know?
- [ ] Editing: does Jira accept a body with only the changed fields (response 204)? Without a
      field set, the operation sends nothing and says so (Jira reports a missing body as 400).
- [ ] **Reading after writing:** according to Atlassian, an issue just created may appear in the search only
      with a delay — a table then does not show it immediately; in the reviewer’s acceptance check
      it appeared only after a reload.
- [ ] “Read projects” with a search without hits: according to the description Jira answers with 404 (“no
      projects matching the search criteria”) — the operation then fails instead of returning an empty list.
      Paging runs via `nextPage`; Morfira does not ask beyond the last page.
- [ ] **CAPTCHA after failed sign-ins:** a wrong or expired token in a scheduled poll
      can trigger a CAPTCHA lock of the account after repeated failed sign-ins. When sign-in is rejected, the poll backs off
      (interval × 2ⁿ) and reports a fault in the operations check **immediately** —
      then check the token and switch the poll off until it is renewed.
- [ ] Throttling: does 429 with Retry-After come back on many calls, and does Morfira wait?

Whoever has checked a point: record the result in the template (`verification` with `on`/`against`) and
report it to development so the factory template is updated.

## Adopting a newer version of the template

A connector that has been created is not touched by updates. In the **From template** dialog,
“Compare with an existing REST API” shows which operations are new, changed or removed. To adopt:
create under a new name, check, switch pages, actions and workflows to the new connector, delete the
old one (deleting is refused as long as something still uses it) — or update individual operations in the
operations editor of the existing connector.

## Passing on your own template

In the list of REST APIs, **As template** first shows what goes into the file, then downloads it.
The rule (ADR 0447, correction round B2):

- **Replaced by placeholders:** every secret of the sign-in, user and client ID, every
  extra field of the sign-in (`tokenParams`, `authorizeParams`), the **host** of every address. If the
  REST API matches a factory template, its placeholders return (site, tenant, test mailbox), and its
  sources, setup and limits travel along.
- **Removed:** query and fragment of the addresses, the release for the internal network (`allowPrivateHosts`), every
  default header except `Accept`, `Accept-Language`, `Accept-Encoding`, `Content-Type`, `Prefer`,
  `Cache-Control`, a custom test path, the “reads via POST” confirmations.
- **Stays, please check:** every other value you entered — paths, labels,
  descriptions, presets and constants of the operations, values of retained headers, “forward
  user”. The list is generated from the finished file and names every such place; for a
  factory template, only what deviates from it — even if the address or sign-in has been redirected
  (according to the connector’s origin or, for older ones, if at least half the operations have the same names as the factory template).
  Technical details of an operation (fields, error paths, paging, names and types of the parameters, poll
  recommendation) appear as **one** entry per operation; free text (path, label, description,
  preset, choice values, query, body, headers) individually (Apps ADR 0449). The scope of the sign-in becomes a
  placeholder unless it is that of the factory template. Read the file before you pass it on.

Before passing it on, enter the test bench and sources. At the recipient, the file counts as **foreign**:
its test bench appears as “according to the file”, never with the badge of a verified factory template.

## For IT service providers: delivering a connector as a skill

A template can be passed on as a file (above) — or as a **skill**: versioned, installed with the
skill mechanism, optionally signed (Apps ADR 0449, skill model ADR 0032). The skill brings
**only the template**; it creates no connector and switches nothing on.

**What an IT service provider does:**

1. Build and check the connector at your own customer or on a test instance, then export it **As template**
   (or write the file by hand). Fill in the test bench (`verification`), sources, setup and
   limits; only addresses and sign-in carry placeholders, secrets only as
   secret placeholders. An example ships with the product: `morfira-apps/apps/backend/src/services/skills/
   beispiele/beispiel-konnektor.skill.json` (in the skill catalog as “Example: connector as a skill”).
2. Put the file into a skill manifest — **unchanged** as `content`:

   ```json
   {
     "meta": { "key": "acme-auftraege", "version": "1.0.0", "name": "Acme: Aufträge", "author": "Systemhaus Muster" },
     "provides": [{ "seam": "http-connector", "content": { "format": "morfira-connector-template", "…": "…" } }],
     "requires": ["seam:register:http-connector"]
   }
   ```

   At most **10** templates per skill, at most **256 KiB** per template, no identifier twice; the whole
   manifest at most 1 MB. A `net:http:…` capability is **not** needed: delivering a file is not network
   access — the network is only used once the connector that the operator creates and switches on exists.
3. Optionally sign (Ed25519 over the canonical form of the manifest); the operator stores the
   public key in `SKILL_TRUSTED_PUBLIC_KEYS`. The signature makes the skill “verified” — it changes nothing about the
   trust level of the template (see below).
4. A new version: same `meta.key`, higher `meta.version`.

**What the operator sees and does:**

- **Administration → Building blocks → Skills → “+ Skill (JSON)”** (or “Install” from the catalog): the skill is
  a draft. The details name, per template, the **hosts** it would contact (read from the addresses;
  “any” where the whole host is a placeholder), and how many operations read or
  write. A template that fails the check makes the installation fail, with the location of the problem.
- **Activate:** the confirmation names permissions and hosts. After that, the template appears under
  **Connections → Data sources → REST API → From template** — with the origin “from skill ⟨name⟩, version …
  — foreign”.
- **Create** as with any template: enter values, read the preview, create it **switched off**, test,
  switch it on (the confirmation names every operation). In the list, the connector shows what it was created from.

**Trust:** a template from a skill counts as **foreign** — like a file: no “verified” badge,
the test bench reads “according to the skill”, no confirmations, poll recommendations “according to the file”. The reason: the
skill mechanism currently checks no origin that would carry more weight (a signature is a feature, not a
condition).

**Lifecycle:** an **update** of the skill never changes connectors that have been created. If the new (or the
installed) version carries connector templates, Morfira asks **before** the update and before falling back to an
old version — with the hosts per template, “NEW host” first, effect before → after and changed
addresses; the audit log names the hosts before and after. Afterwards the list shows “skill now at version …”
and “Compare with the new version”: the comparison names a changed **connection** (base,
token, authorization address, sign-in type, headers, internal network, forwarding) at the top and clearly, then the
operations; adoption works as with a newer factory template (above). If the template is missing in the new
version, the connector says so instead of the comparison. If a skill is deleted and reinstalled, it counts
as a different one — the connector then shows “skill no longer installed”. **Switching off** or **deleting** the skill removes the template from the selection;
connectors that have been created remain — they belong to the operator — and show “skill deactivated” or “skill
no longer installed”. If a template no longer passes a stricter rule after an update of Morfira,
it does not appear in the selection but, with the reason, below the selection and in the skill view; the skill
can still be switched off and deleted.

**The assistant** does not offer skill templates and creates nothing from them — only from factory templates.
It can only save a skill as a draft; such a skill is marked **“drafted by the assistant”** in the skill list, in the confirmations,
in the “From template” selection and on the connector that was created.
The origin of a skill is set by the server, not by the submitted JSON; the mark stays as long as an
update adopts the assistant’s content unchanged. With two-person approval (`SKILL_REQUIRE_APPROVAL`),
activating after an update shows what has changed compared with the most recently active version.
