<!-- translated from MAIL-OAUTH2-M365.de.md, sha256:62b05cf41392 -->
**English** · [Deutsch](MAIL-OAUTH2-M365.de.md)

# E-mail with OAuth2 — Microsoft 365 (document intake via IMAP, sending via SMTP)

> **Compiled from Microsoft documentation, not tested against a real tenant.**
> The basis is spike V6 (planning document “Connectors spike”, section 4, sources retrieved
> on 2026-11-11). What has been tested is Morfira's side, against the RFC and against mail servers in
> tests that accept `XOAUTH2` — **not** against Exchange Online. What is stated here about Microsoft is
> their documentation, not our observation. If your tenant differs, your tenant wins.

> **In short:** An app registration with `IMAP.AccessAsApp` or `SMTP.SendAsApp` and
> admin consent, a service principal and mailbox permissions in Exchange Online, then enter the
> token address, client ID, client secret and the scope
> `https://outlook.office365.com/.default` in Morfira. Morfira fetches the access token itself (client
> credentials, Apps ADR 0435/0438) and signs in via SASL `XOAUTH2`.

## Why

| Path | Status in Exchange Online | Source |
|---|---|---|
| IMAP/POP with password | **switched off** — as of October 1, 2022, cannot be re-enabled (“Now no one (you or Microsoft support) can re-enable Basic authentication in your tenant.”) | [Q6] |
| SMTP AUTH with password | unchanged until December 2026; **at the end of December 2026** off by default for existing tenants (an admin can turn it back on), new tenants without it; a final end is announced for “the second half of 2027” | [Q5] |
| SMTP AUTH, where never used | “We also disabled SMTP AUTH in all tenants where it wasn't being used.” | [Q6] |
| OAuth for IMAP, POP, SMTP | available, also via **client credentials** (`IMAP.AccessAsApp`, `POP.AccessAsApp`, `SMTP.SendAsApp`), scope `https://outlook.office365.com/.default`, sign-in via SASL `XOAUTH2` | [Q7] |

Note that the sources contradict each other: the older announcement [Q4] carries the notice
“Update 1/27/2026: We have revised the timeline” at the top, but the text below still gives the old plan
(rejections from March 1, 2026, complete on April 30, 2026). [Q5] is authoritative. Under [Q5], a reader asked on
2026-11-09 whether the schedule still applies; no answer was visible when it was retrieved. The
Message Center of your tenant is the more binding source.

For Morfira this means: **document intake** via IMAP is usable for Microsoft 365 mailboxes only with
OAuth2; **sending** (`send_email`, operations alerts, test mail) needs OAuth2 at the latest
when SMTP with password is switched off in the tenant.

## Set up at Microsoft (admin with PowerShell)

Everything follows [Q7] unless stated otherwise.

1. Create an **app registration** in Microsoft Entra and give it the **application permission**
   `IMAP.AccessAsApp` (intake) or `SMTP.SendAsApp` (sending) — both if an instance
   does both.
2. Grant **admin consent** for these permissions.
3. **Client secret:** Morfira signs in at the token address with client ID and
   client secret (`client_secret_post` or `client_secret_basic`). How the secret is
   created in Entra and how long it is valid is not covered by the spike — see the Microsoft documentation
   on app registration. A secret with an expiry date belongs in your calendar: when it expires,
   the token request fails. **What Morfira shows of this is limited:** For sending, the operations item
   “Alerts reach you” turns red (`tokenGescheitert`) only once a send has failed because of it since the
   backend last started — an expiry without a send attempt goes unnoticed, and
   after a restart an earlier failure is forgotten. For intake there is no separate item: The failed
   request is shown as the last error on the channel and, as long as the channel is
   backed up, appears under “Active operations alerts” (with an alert e-mail, as far as sending works).
4. Register a **service principal in Exchange Online**: `New-ServicePrincipal` — with the
   **object ID of the enterprise application**, not that of the app registration.
5. **Mailbox permissions** per mailbox: `Add-MailboxPermission … -AccessRights FullAccess`.
6. **Sending as another sender:** additionally `Add-RecipientPermission`.

**Restrict to individual mailboxes** (optional, [Q12]): *RBAC for Applications in Exchange Online*
has the role `Application SMTP.SendAsApp`; with it the SMTP path can also be
restricted to mailboxes (service principal, scope via `New-ManagementScope` or an administrative unit,
`New-ManagementRoleAssignment -App … -CustomResourceScope …`, verify with
`Test-ServicePrincipalAuthorization`). Three pitfalls according to [Q12]: do **not** additionally grant the same permission
in Entra without restriction (the union removes the restriction); changes take effect
only after **30 minutes to 2 hours**; “Exclusive management scopes don't restrict app access.”
Whether and how the IMAP path (`IMAP.AccessAsApp`) can be restricted this way is not covered by the spike.

**What the spike does not cover** and what you take from [Q7] when setting up: the exact
**token address** of your tenant and the **IMAP host** of Exchange Online. For SMTP the spike names
`smtp.office365.com` (section 4.3, without a source of its own).

## Enter in Morfira

### Sending (SMTP) — operator, `.env`

```bash
APPS_SMTP_HOST=smtp.office365.com
APPS_SMTP_USER=versand@ihre-firma.de           # the mailbox sent as (XOAUTH2 user)
APPS_SMTP_FROM=versand@ihre-firma.de           # optional; empty = APPS_SMTP_USER
APPS_SMTP_OAUTH2_TOKEN_URL=<token address from Q7>
APPS_SMTP_OAUTH2_CLIENT_ID=<Application (client) ID of the app registration>
APPS_SMTP_OAUTH2_CLIENT_SECRET=<client secret>
APPS_SMTP_OAUTH2_SCOPE=https://outlook.office365.com/.default
# APPS_SMTP_OAUTH2_CLIENT_AUTH=client_secret_basic   # only if the token address requires it
```

Port and encryption (`APPS_SMTP_PORT`, `APPS_SMTP_SECURE`) as documented for this server;
`APPS_SMTP_PASS` stays empty — with the token address set it is not used. **With OAuth2, TLS is
mandatory** (with no switch to turn it off): either `APPS_SMTP_SECURE=true` (encrypted from the start)
or a server that offers STARTTLS — otherwise Morfira aborts before a token leaves the machine.
Then restart the bundle and send a **test mail** under **Administration → Operations**.
It fetches the token fresh and, on failure, names the stage:

- **“Token request failed — the mail server was not contacted”**: token address, client ID,
  secret (expired?) or scope. The text after it is the response of the token address
  (`error`, `error_description`). If a variable is missing, the message names it.
- **“The mail server rejected the sign-in”**: The token reached the mail server, but the server
  did not accept it (`535` or a `5.7.x` code). After it comes the server's response line; if
  a server sends an encoded `XOAUTH2` response beforehand, it is decoded (`status`, `scope`).
  *What Exchange Online answers here and what the cause is in an individual case, the spike does not cover.*
  Microsoft's example [Q7] shows for SMTP only `535 5.7.3 Authentication unsuccessful`; possible
  causes are steps 1–6 above — [Q7] explicitly states that the wrong
  object ID for the service principal leads to a sign-in failure.
- **“The sign-in at the mail server did not happen — not because of the token”**: no TLS, the server
  does not offer `AUTH XOAUTH2`, or it does not understand the command line. No token is discarded in this case.
- **“No connection to the mail server”**: The connection failed before any sign-in — the
  certificate of the mail server is not trusted (followed by the runtime's reason, e.g. `unable to
  verify the first certificate`), the server is unreachable, or it does not respond in time.
  This applies to every sign-in method, including password; the operations check shows it as a failure.

The client secret is **not** an allowed reference: No app configuration can read it via
`${secret:env:…}`, not even via `SECRET_ENV_ALLOW` (Apps ADR 0438).

### Document intake (IMAP) — app admin, user interface

1. Create the client secret under **Connections → Secrets** (e.g. `m365_client_secret`).
2. **Document intake → New channel**, type “E-mail mailbox (IMAP)”, host (from [Q7]), SSL on.
3. **Sign-in: OAuth2 (client credentials)**. User name = **address of the mailbox** that is
   fetched; token address; client ID (plain text or `${secret:db:…}`); client secret as
   `${secret:db:m365_client_secret}` — the form rejects plain text; scope
   `https://outlook.office365.com/.default`.
4. **Test** on the channel: the same three stages as with the test mail. With OAuth2, TLS is also
   mandatory here: SSL/TLS on the channel turned on, or the server offers STARTTLS.

A token address in the internal network (such as your own identity provider) needs the permission
“Allow a token address in the internal network” on the channel; for Microsoft this is not necessary.

## Mail server with a certificate from your own CA

Applies to every mail server and every sign-in method, not only Microsoft.

- **There is no setting for this in the product.** Morfira checks the mail server's certificate with the
  runtime's verification (Node.js, via `nodemailer` or `imapflow`); it cannot be turned off.
  A certificate that is not trusted reports “The certificate of the mail server is not trusted”.
- **Outside the bundle** (backend as its own process): Node.js takes additional
  root certificates from the file named in the environment variable `NODE_EXTRA_CA_CERTS`, read when
  the process starts. This is how it ran in acceptance testing against a Dovecot with its own CA.
- **In the bundle there is currently no intended way.** `apps-backend` gets only the environment variables
  listed in `docker-compose.morfira.yml` — `NODE_EXTRA_CA_CERTS` is not among them —
  and no volume of the service is meant for a CA file. A custom
  Compose addition would be an intervention outside the shipped Compose files; whether the operations scripts
  (`upgrade.sh`) preserve it has not been checked.

## What acceptance testing showed on other servers

> **Observed on Dovecot 2.3.21.1/2.4.1 (`passdb oauth2`) with Keycloak 26.8.2 — this says nothing
> about Microsoft.** It shows where to look when connecting your own mail server.

- **Who owns the mailbox?** With client credentials an application signs in, not a person. The
  mail server must map the mailbox via a claim in the token; there that was a fixed
  claim in the token plus the matching setting on the server.
- **Audience:** Some authorization servers require the verifying service to be in the audience of the
  token — otherwise the mail server rejects a valid token.
- **“Wrong mailbox” and “missing permission”** could not be told apart at the server; both
  arrived as the same rejection.
- **Failed sign-ins take time:** The server delays them by several seconds as protection — the “Test” button
  and the test mail then take correspondingly long too.
- **Line length:** A token of usual length does not fit into an SMTP command line; Dovecot rejected the
  single-line form with `500 5.5.2 Line too long`. Morfira therefore sends in two lines per RFC 4954
  (`AUTH XOAUTH2`, then the encoded sign-in on `334`) — as Microsoft's example for
  SMTP also shows [Q7].

## What Morfira does here — and what it does not

- The token is held in the server process and renewed before it expires, **never stored**; after a
  restart it is fetched anew. If the mail server rejects a token from memory, Morfira fetches
  a new one **once** and tries again; it does not replace a token that was just fetched and rejected
  (otherwise every attempt against a misconfigured permission would fetch a new one).
- Neither token nor secret appears in the log, a message or the audit — not even if a server repeats them in
  its response (raw or encoded).
- A bearer token leaves only over an encrypted connection, and with OAuth2 no mail goes
  out unauthenticated, even if the server does not require sign-in.
- If a mailbox is permanently rejected, intake signs in twice in vain per fetch and fetches
  a token (the quiet period of 60 s is shorter than the fetch interval).
- **Not supported:** signing in the app with a certificate instead of a secret; signing in on behalf of a
  person (authorization code); Microsoft Graph as a mail path (a separate cut).
- **One sender per instance** for sending (`APPS_SMTP_USER`), as before.

## Sources

Retrieved on 2026-11-11 (taken from the spike); [Q7] for the SMTP form retrieved again on 2026-11-12.

- **[Q4]** Microsoft Exchange Team: “Exchange Online to retire Basic auth for Client Submission (SMTP AUTH)” (2024-04-15, update notice 2026-01-27) — https://techcommunity.microsoft.com/blog/exchange/exchange-online-to-retire-basic-auth-for-client-submission-smtp-auth/4114750
- **[Q5]** Microsoft Exchange Team: “Updated Exchange Online SMTP AUTH Basic Authentication Deprecation Timeline” (2026-01-27, updated 2026-01-29) — https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835
- **[Q6]** Microsoft Learn: “Deprecation of Basic authentication in Exchange Online” (ms.date 2026-07-10, updated 2026-07-16) — https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online
- **[Q7]** Microsoft Learn: “Authenticate an IMAP, POP or SMTP connection using OAuth” (ms.date 2021-09-21, updated 2025-10-17) — https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
- **[Q12]** Microsoft Learn: “Role Based Access Control for Applications in Exchange Online” (ms.date 2025-11-25, updated 2026-10-27) — https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac
