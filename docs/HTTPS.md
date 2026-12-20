<!-- translated from HTTPS.de.md, sha256:18d1c062b59f -->
**English** · [Deutsch](HTTPS.de.md)

# HTTPS for Morfira

> **In short:** Run `scripts/enable-tls.sh`, give it a name, done. On a LAN, import the root
> certificate once on each workstation.

## Why this is not optional

Without TLS, operation costs you in two ways:

**1. Everything travels in plain text.** Credentials, session tokens, records — anyone listening on
the same network reads along. On a home network that may seem tolerable; on a customer instance it is
a finding, and under GDPR Art. 32 (encryption as state of the art) a hard one to defend.

**2. The browser blocks features.** A number of web APIs are restricted to **secure contexts** —
HTTPS or `localhost`, otherwise they simply do not exist. On 2026-08-12 this showed up in this suite:
on a LAN address without HTTPS (`http://<ip>:8081`), the flow editor threw an error on **every**
step added (`crypto.randomUUID is not a function`), actions and workflows could not be edited, and
four copy buttons silently did nothing. The fallbacks from PR #103 keep the interface working — but
they change nothing about point 1, and the next secure-context API brings the same problem back.

## Turning it on

```bash
scripts/enable-tls.sh
```

The script asks under which name the instance should be reachable, adjusts the settings that depend
on it (`APPS_CORS_ORIGIN`, `FRONTEND_URL`, `OIDC_REDIRECT_URI` if needed) and brings the stack up with
the TLS overlay. Afterwards the frontends' HTTP ports are **no longer** published — the proxy is the
only entry point, otherwise the open path would remain alongside it.

**The existing composition is preserved.** The script reads from the running containers which
Compose files the instance was started with and layers the TLS overlay on top. That is no detail: the
prod overlay sets `AUTH_PROVIDER` to `oidc` and blocks local login. If it were blindly added at TLS
start, you could no longer get into an instance without a configured identity provider — the startup
guard would even refuse to start.

Non-interactive:

```bash
scripts/enable-tls.sh --site morfira.example.com --email betrieb@example.com
```

## The two cases

### A — Domain name (customer instance with DNS)

`morfira.example.com` ⇒ Caddy obtains a certificate from **Let's Encrypt** and renews it on its own.
Prerequisite: the name points to the instance, and **ports 80 and 443 are reachable from outside**
(port 80 is needed for the ACME check, even if everything runs on 443 afterwards).

Nothing more to do — browsers trust the certificate from the first request.

### B — IP or internal name (LAN without a domain)

`192.168.0.10` or `morfira.internal` ⇒ no public CA issues certificates for such names. Caddy
therefore runs its **own CA** and signs with it itself.

> **Why `default_sni` appears in the Caddyfile for an IP address.** The TLS extension SNI, with which
> a browser tells the server which name it is looking for, does not allow IP addresses (RFC 6066). With
> `https://192.168.0.10` the request therefore arrives **without a name**, and Caddy would not know
> which certificate to present — it would abort the handshake with `tlsv1 alert internal error`. The
> line in the global block fixes the name that then applies. `scripts/check-caddyfile.sh` checks
> this with a real handshake without SNI, because a plain syntax check does not catch this case.

The connection is encrypted from now on. For the browser to also treat it **as trustworthy** — and
for the secure context to take effect — the root certificate must be imported once on every
workstation:

```bash
docker compose -f docker-compose.morfira.yml \
               -f docker-compose.morfira.tls.yml \
  cp tls-proxy:/data/caddy/pki/authorities/local/root.crt ./morfira-root.crt
```

> If the instance runs **with** the prod overlay, `-f docker-compose.morfira.prod.yml` belongs in the
> command. `scripts/enable-tls.sh` prints the matching composition when you turn TLS on.

Simpler: the instance offers the file itself — `https://<instance>/morfira-root.crt` (Apps ADR 0425;
the browser warns on the first request because it does not yet trust the CA). “My account → Agents”
links to it when you connect an agent.

Every device can also find the instructions on its own at `https://<instance>/geraet-einrichten`,
without signing in (Apps ADR 0585). The page detects the system, offers the file, and afterwards
checks whether the device trusts the instance. The sign-in page links to it.

> **The check port (Apps ADR 0587).** Whether a device trusts the instance is checked by the page with
> a request to `https://<instance>:8443/morfira-pruefung`. There the proxy presents the same
> certificate and answers nothing else. Firefox remembers a warning that was clicked away per address
> and port: the request succeeds only if the device truly trusts the root. The port must therefore be
> reachable like 443 (firewall). If 8443 is taken on the host, set `TLS_PRUEF_PORT` in the `.env` to
> a free one; the proxy tells the page the number itself. If the port does not answer correctly, the
> operations check warns.

The operations check (item “Root certificate for devices”, Apps ADR 0584) shows the fingerprint,
reports a change of the CA and offers a **notice** to print: address, QR code for the file and
fingerprint. New devices compare against the paper, not the screen, because the first time the file
arrives over a connection the device does not yet trust.

Distribute and import the `morfira-root.crt` file:

| System | How |
|---|---|
| **Windows** | Double-click → *Install Certificate* → *Local Machine* → *Place all certificates in the following store* → **Trusted Root Certification Authorities**. Then close the browser completely. Windows shows only the **SHA-1** fingerprint in the certificate; the notice therefore lists it too. |
| **macOS** | Double-click → *System* keychain → open the “Caddy Local Authority …” entry → *Trust* → **Always Trust** |
| **Linux, applications** (curl, Node, Python) | `sudo cp morfira-root.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates` |
| **Linux, Chrome/Chromium** | They do **not** read the system store but their own (NSS). `update-ca-certificates` alone leaves them warning: `certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n morfira -i morfira-root.crt` (package `libnss3-tools`), or in Chrome import it as a certificate authority under *Settings → Privacy and security → Security → Manage certificates*. Then close Chrome completely. |
| **Firefox** (desktop) | Own store: *Settings → Privacy & Security → View Certificates → Authorities → Import*, tick *Trust this CA to identify websites* |
| **Android** | *Settings* → search for “certificate”, or *Security → Encryption & credentials → Install a certificate* → **CA certificate** → confirm the warning → choose the file. The path is named slightly differently by each manufacturer. |
| **Firefox on Android** | In addition to the system certificate: *Settings → About Firefox* → tap the logo five times → back to *Settings → Secret Settings* → **Use third party CA certificates**. Set up this way on 2026-12-03 for spike V6. |
| **iPhone/iPad** | Load the file in Safari (if it ends up in *Downloads*: tap it in the *Files* app) → *Settings* app → *Profile Downloaded* at the top, after a few minutes only under *General → VPN & Device Management* → *Install*. Then **additionally** turn on the certificate under *General → About → Certificate Trust Settings*, otherwise it stays ineffective. For push, use only the app from the home screen (Safari → Share → *Add to Home Screen*). |

`https://<instance>/geraet-einrichten` shows the same steps matched to the device (Apps ADR 0585).
Verified on the device are Firefox on Android (2026-12-03, check port 2026-12-04), Chrome on Linux
(`certutil`, then restart Chrome completely) and the iPad with Safari 27.2 including push
(2026-12-04). The remaining menu paths follow the manufacturers' documentation; spike V2 checks
them on the device.

After that, the address is reachable without a warning and all secure-context APIs are available.

> **The certificate is tied to the `caddy_data` volume.** If it is deleted, Caddy generates a new CA,
> and the import must be repeated on every device. `scripts/backup.sh` backs up the CA **encrypted**
> with `BACKUP_GPG_RECIPIENT` (`tls_ca.tgz.gpg`, Apps ADR 0586), not at all without it: its private
> key issues certificates for any address the devices trust.
> Restore with `scripts/restore-ca.sh` (`docs/BACKUP-UPGRADE.md`).
> The operations check reports such a change as an open item until an admin confirms the new root.

## Back to HTTP

```bash
docker compose -f docker-compose.morfira.yml up -d   # if needed + -f docker-compose.morfira.prod.yml
```

Without the TLS overlay, the frontends publish their HTTP ports again. `APPS_CORS_ORIGIN` in the
`.env` must then be reset by hand — otherwise the browser rejects every API response as a foreign
origin.

## Operation

- **Renewal** is handled by Caddy itself (Let's Encrypt roughly every 60 days, internal CA on a
  regular schedule). No calendar entry needed — that is the reason for Caddy instead of
  hand-maintained certificates.
- **Ports:** 80 (redirect, ACME), 443 and the check port 8443 (`TLS_PRUEF_PORT`, Apps ADR 0587).
- **Logs:** `docker compose … logs tls-proxy --tail 50`. The most common failure in case A is an
  unreachable port 80 during the ACME check.
- **HSTS is deliberately not set.** With an internal CA, the header would lock the browser out for
  months if the instance ever falls back to HTTP. With a public domain you can add it in
  `caddy/Caddyfile` — but then deliberately and knowing the consequences.
- **Client addresses behind the proxy.** Under HTTPS there are two stages in front of the Apps backend
  (Caddy → nginx); the overlay therefore sets `TRUST_PROXY_HOPS=2`, otherwise the backend would take
  every client for Caddy and all would share **one** rate limit — a single client would lock everyone
  out of sign-in (that is how the instance ran until 2026-09-24, Apps ADR 0177). The `2` is only safe
  because Caddy discards a `X-Forwarded-For` sent along and the frontend ports are closed; Caddy is
  therefore pinned to version and digest. Morfira Core does not see the client address in any build
  (uvicorn trusts only `127.0.0.1`) — its limiter counts primarily per key.
- **Guards:** `scripts/check-compose-restart.sh` also checks the HTTPS path — the proxy is the entry
  point, and a host reboot must not leave it down. `scripts/check-compose-haertung.sh` checks the hop
  count, closed ports and the pinning.
