<!-- translated from CONNECTOR-OAUTH2-KONTO.de.md, sha256:0222849c6162 -->
**English** · [Deutsch](CONNECTOR-OAUTH2-KONTO.de.md)

# REST API with a connected account (OAuth2 authorization code)

> **Tested against Keycloak 26.8.2, not against any of the big providers.** What this page says about
> Microsoft, Google and Atlassian comes from their public documentation (read on 2026-11-12), not from
> our own observation. If your tenant differs, your tenant wins. Decision and technique:
> Apps ADR 0442.

> **In short:** Create an application at the provider (“app registration”, “OAuth client”), then in
> Morfira create a connector under **Connections → Data sources → REST API** with the sign-in type
> **“OAuth2 with a connected account (authorization code)”** and save it, copy the **callback address of this connector**
> from the list (`<address of your instance>/oauth/connector-callback/<key>`) and register it at the
> provider, then click **Connect** in the list and sign in at the provider with the account Morfira
> should work under.

## When to use this sign-in type

- The interface gives access only to a **user account** (mailbox, calendar, tickets with the permissions
  of one person). An admin connects an account **once**; **all** calls through this connector — from
  pages, actions, workflows, the assistant — run under that account.
- If Morfira works as an **application** (operations mailbox with application permissions), “OAuth2
  (client credentials)” is simpler: no callback address, no connecting (ADR 0435).
- A connection per Morfira user (“everyone gets their own mailbox”) does not exist.

## What to set up at the provider

1. **Create an application** of type “web application” (a confidential client with a secret). A public
   client without a secret also works — then PKCE alone protects the code; the “Client secret” field stays empty.
2. **Register the callback address** (redirect URI) exactly as Morfira shows it in the list under **the
   connector** (“Copy” button): `https://<your instance>/oauth/connector-callback/<key>`.
   **Every connector has its own** — register at the provider only the one of the connector that belongs
   to that provider, **exactly like that, without wildcards** (`…/connector-callback/*` or similar
   patterns are forbidden: the provider would then also accept the flow of another connector). This is a protection: another
   connector (for example from an imported bundle) then cannot intercept a code from this provider.
   Scheme, upper/lower case and slashes must match. The address comes from `FRONTEND_URL` (otherwise
   `CORS_ORIGIN`) of the instance, not from the browser’s address bar; the key is kept when an
   app version is restored, while an import into another app or instance gets a new one.
3. **Grant the permissions/scopes** of the interface, plus the one for a **refresh token**
   (see the table) and `openid profile` (then Morfira shows which account is connected).
4. Note the client ID and store the client secret in Morfira under **Secrets**.

### Callback addresses: what the providers accept

The callback runs through the admin’s browser — the instance does **not** have to be reachable from the
internet. But it must have an address that the provider accepts:

| Provider | Requires | Instance on the office network | Source |
|---|---|---|---|
| Microsoft Entra ID | `https`, except `localhost` (`http://localhost` allowed, port ignored in the comparison; `127.0.0.1` recommended instead of `localhost`; `[::1]` not) | with a name and HTTPS (`https://morfira.firma.lan`, certificate of the instance) not ruled out by the documentation; private IP addresses are not covered there — **untested** | learn.microsoft.com/en-us/entra/identity-platform/reply-url |
| Google | `https`, except localhost; **no IP addresses** as host (localhost IP excepted) | `https://192.168.…` does **not** work; a name does — **untested** | developers.google.com/identity/protocols/oauth2/web-server (“Redirect URI validation rules”) |
| Atlassian (Jira Cloud, 3LO) | nothing specific documented (“any URL that is accessible by the app”) | **untested** | developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/ |

An instance that is reachable only via `http://<IP>` is ruled out with Microsoft and Google — enable
HTTPS first (`scripts/enable-tls.sh`, `docs/HTTPS.md`).

### Settings per provider (per the documentation, untested)

> The addresses in this table are the endpoints generally documented by the providers; for this guide
> only the rules on the callback address and the refresh token were looked up (sources above).
> Check before entering them at the provider.

| | Microsoft Entra ID | Google | Atlassian |
|---|---|---|---|
| Authorization address | `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize` | `https://accounts.google.com/o/oauth2/v2/auth` | `https://auth.atlassian.com/authorize` |
| Token address | `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token` | `https://oauth2.googleapis.com/token` | `https://auth.atlassian.com/oauth/token` |
| Scope | `openid profile offline_access` + those of the interface (e.g. `Mail.Read`) | `openid email` + those of the interface | those of the interface + `offline_access` |
| Extra authorization parameters | — | `{ "access_type": "offline", "prompt": "consent" }` | `{ "audience": "api.atlassian.com", "prompt": "consent" }` |
| Refresh token | only with `offline_access` | only with `access_type=offline` (a new one only with `prompt=consent`) | only with `offline_access`; rotated, 10-minute grace period |
| Revocation address | not mentioned in the documentation read — leave empty | `https://oauth2.googleapis.com/revoke` (not read verbatim) | not mentioned — leave empty |
| Account shown | yes (`id_token`) | yes (`id_token`) | no — “account unknown” (no `id_token`) |

The base address of the connector is that of the interface (`https://graph.microsoft.com/v1.0`,
`https://api.atlassian.com/ex/jira/<cloudId>` …), not that of the sign-in service.

## In Morfira

1. **Add a REST API**, sign-in type “OAuth2 with a connected account (authorization code)”, fill in the fields. In
   authorization address, client ID, scope and extra parameters only `${app.…}` placeholders are
   allowed — they end up in the browser. In **all addresses** scheme, host and port are written out
   literally; placeholders only in the path (`https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token`). The
   client secret only as `${secret:db:…}`. The **revocation address must be on the same host as
   the token address** (that is where the refresh token and secret go on disconnect). When connecting, Morfira records
   the token address, client ID, revocation address and the **reference** to the secret;
   anyone who changes the token address, client ID or secret reference must reconnect. If the provider sends `iss` with the callback (RFC 9207 —
   Keycloak does, observed; whether Microsoft, Google and Atlassian do is not checked here),
   the **expected issuer** is worthwhile: Morfira then accepts only callbacks from that issuer. Without
   a declaration, an `iss` that is sent along must be on the same host as the authorization address
   (this is the case with Google, Microsoft and Keycloak); if it is elsewhere at your provider, enter
   the issuer.
2. **Save.** In the list, the connector now shows “No account connected yet” and the
   callback address.
3. Click **Connect**. Beforehand, Morfira asks which provider it is going to, where the code is redeemed,
   where it will revoke on disconnect and which issuer is expected — only continue if everything
   is right. Sign in at the provider and consent. You land on
   “Connect account” —
   “Connected as …” or a message saying what went wrong. Only the person who started can complete it; the
   sign-in is valid for ten minutes.
4. **Switch on** (imported connectors of this type always arrive switched off) and check with **Test**.

Afterwards the list shows: connected as …, since …, by …. Who connected and disconnected, and when, is
recorded in the audit log.

## When something goes wrong

| Message | Cause, remedy |
|---|---|
| The provider shows an error about the callback address (Microsoft `AADSTS50011`, Google `redirect_uri_mismatch`) | The registered callback address differs — copy exactly the one from the list. If it arrives with the wrong host, the instance’s `FRONTEND_URL` is wrong. |
| “The code could not be redeemed … invalid_grant” | The callback address does not match exactly, the code was already used, or signing in took too long. Connect again. |
| “The sign-in expired” / “… is unknown” / “… was already completed” | Click “Connect” again. |
| “The callback arrived via another connector’s address” | The callback address of another connector is registered at the provider — register the one of the right connector. |
| “… named no issuer” / “… a different issuer” | The expected issuer does not match the provider — check it; if the provider sends no `iss`, leave the field empty. |
| “… another user started …” | Only the admin who started can complete it. |
| “Reconnect required: The provider ended the connection” | Revoked, expired, password changed or session ended at the provider. “Reconnect”. Until then Morfira no longer queries the token address. |
| “… issued no refresh token” | The scope `offline_access` or `access_type=offline` is missing (table above). Add it, reconnect. |
| “The token address or client ID changed since connecting” | Intended? Then reconnect. The refresh token never goes to an address other than the one from connecting. |
| Operations check “Connected accounts of REST APIs” open | An active REST API of this kind is not (or no longer) connected — the item leads to the list. |

## Disconnecting

“Disconnect” deletes the refresh token in Morfira and discards the access token. If a revocation address
was entered when **connecting**, Morfira also revokes the token at the provider; otherwise (and if
the revocation fails) withdraw the permission at the provider by hand. Morfira revokes
**only at the address that applied when connecting**: a revocation address changed afterwards applies
only after “Reconnect” — the list says so. Morfira likewise revokes the old token on **reconnecting**,
on **deleting** the connector and when switching to another sign-in type. If the revocation does not
succeed (the provider does not answer within 5 seconds, refuses, or no revocation address is
entered), Morfira says so: access is then still valid at the provider — withdraw it there.

## Backup and moving

The refresh token is stored encrypted in the database (`SECRETS_KEY`) and is part of every backup —
without the key from the `.env` it is worthless. It **never** travels in an app export; after an
import an admin must reconnect. When an **app version is restored**, when a build run is undone and
on a factory reset, the connection stays if the connector of the same name afterwards matches the
binding recorded when connecting (token address, client ID, secret reference); otherwise it ends (with
revocation, if a revocation address was recorded). The message after restoring lists ended and
retained accounts.
