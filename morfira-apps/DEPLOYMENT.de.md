[English](DEPLOYMENT.md) · **Deutsch**

# DEPLOYMENT.md

Produktions-Deployment von Morfira (G8). Dev-Betrieb (pnpm dev + Compose nur für die DB)
bleibt unverändert — siehe `CLAUDE.md` → _Commands_.

## Produktions-Stack (Docker Compose)

```bash
# 1. Pflicht-Env bereitstellen (z. B. .env neben docker-compose.prod.yml, siehe Matrix unten)
# 2. Stack bauen + starten
docker compose -f docker-compose.prod.yml up -d --build
# Frontend: http://<host>:${HTTP_PORT:-8080} — alle /api-Routen werden intern aufs Backend proxied
```

Bestandteile:

| Service    | Image/Quelle                                    | Aufgabe                                                                                                          |
| ---------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `db`       | `postgres:16-alpine` + named volume             | Datenbank (Healthcheck `pg_isready`)                                                                             |
| `migrate`  | `apps/backend/Dockerfile`, Stage **build**      | Einmaliger `pnpm db:migrate`-Lauf vor dem Backend-Start (`service_completed_successfully`)                       |
| `backend`  | `apps/backend/Dockerfile`, Stage **runtime**    | Express-API :3001, non-root, Healthcheck `GET /api/health`; Ressourcen-Ablage als Volume unter `/data/resources` |
| `frontend` | `apps/frontend/Dockerfile` (Vite-Build → nginx) | Statische SPA + `/api`-Proxy (eigener SSE-Block für `/api/stream`: `proxy_buffering off`, 1 h Read-Timeout)      |

**Reihenfolge/Readiness:** `db` healthy → `migrate` erfolgreich → `backend` healthy → `frontend`.

**Hilfe-Inhalte seeden:** Nach `pnpm db:migrate` einmalig `pnpm help:seed` ausführen — befüllt `app.help_doc` idempotent aus `docs/help/<kategorie>/<typ>.md` (legt nur fehlende Einträge an; `--force` überschreibt). Laufzeit-Admin-Edits der Hilfe persistieren in der DB (im `db`-Volume) und lassen sich via `pnpm help:export` in die versionierten `.md`-Dateien zurückschreiben.

Der **Startup-Guard** im Backend (`services/startup-checks.ts`, getestet) verweigert in
`NODE_ENV=production` den Start und listet **alle** Mängel, wenn Pflichtwerte fehlen oder auf
Dev-Defaults stehen.

**Hinter eigenem Reverse-Proxy/TLS:** den `frontend`-Port intern lassen und den eigenen Proxy
auf `frontend:80` zeigen lassen; `CORS_ORIGIN`/`FRONTEND_URL`/`OIDC_REDIRECT_URI` tragen dann
die öffentliche https-URL.

## Konfigurations-Matrix

**Pflicht in Produktion** (Startup-Guard bzw. `:?`-Check in compose):

| Variable                                                                                                              | Zweck                                                                              | Hinweis                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_PASSWORD`                                                                                                         | Postgres-Passwort                                                                  | compose erzwingt den Wert (`:?`); `DB_USER`/`DB_NAME` Default `morfira`                                                                                                                                                                             |
| `JWT_SECRET`                                                                                                          | Signatur des internen Session-JWT                                                  | Guard lehnt Dev-Defaults, Platzhalter (`change-me…`) und < 32 Zeichen ab (ADR 0311)                                                                                                                                                                 |
| `COOKIE_SECRET`                                                                                                       | Signierte Cookies (OIDC-Login-Transaktion)                                         | Guard lehnt Dev-Defaults, Platzhalter (`change-me…`) und < 32 Zeichen ab (ADR 0311)                                                                                                                                                                 |
| `CORS_ORIGIN`                                                                                                         | Öffentliche Frontend-Origin                                                        | z. B. `https://morfira.example.com`                                                                                                                                                                                                                 |
| `AUTH_PROVIDER`                                                                                                       | Identitätsquelle(n) (G3) — **kommagetrennte Liste** möglich (z. B. `konten,oidc`)  | `local` ist in Produktion verboten; produktiv: `konten` (lokale Konten, ADR 0280), `oidc` und/oder `ldap`. Mit `konten` das erste Konto per `scripts/konto-anlegen.sh <login> --admin` (Suite) anlegen — ohne Konto kommt niemand an die Verwaltung. Geteilte Baustellen-Tablets: in „Konten“ ein Konto der Art **Gerät** anlegen, Personen zuordnen, PINs setzen (ADR 0328) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`                                                                 | OIDC-Provider                                                                      | Pflicht, wenn `AUTH_PROVIDER` `oidc` enthält (sonst meldet der Guard den Provider als unkonfiguriert)                                                                                                                                               |
| `LDAP_URL`, `LDAP_BIND_DN`, `LDAP_BIND_PASSWORD`, `LDAP_SEARCH_BASE`                                                  | LDAP-/AD-Provider (Bind+Search+Bind)                                               | Pflicht, wenn `AUTH_PROVIDER` `ldap` enthält; `LDAP_BIND_PASSWORD` über den Secrets-Seam                                                                                                                                                            |
| `LDAP_USER_FILTER`, `LDAP_GROUPS_ATTR`, `LDAP_ADMIN_GROUPS`, `LDAP_DISPLAY_NAME_ATTR`, `LDAP_TLS_REJECT_UNAUTHORIZED` | optionale LDAP-Parameter                                                           | Filter-Default `(uid={{username}})`; `LDAP_ADMIN_GROUPS` → `isAdmin` (DN/CN-Match); `…REJECT_UNAUTHORIZED=false` erlaubt Self-Signed                                                                                                                |
| `AUTH_LABEL_<TYPE>`                                                                                                   | Anzeigename eines Providers in der Login-UI (z. B. `AUTH_LABEL_OIDC="Firmen-SSO"`) | Default-Label je Typ                                                                                                                                                                                                                                |

**Optional / featureabhängig:**

| Variable                                                                                                | Feature                                                                                                                                                                                                                                                                                                                                                                                        | Default                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HTTP_PORT`                                                                                             | Veröffentlichter Frontend-Port                                                                                                                                                                                                                                                                                                                                                                 | `8080`                                                                                                                                                                                         |
| `LOG_LEVEL`                                                                                             | Ausführlichkeit des strukturierten Logs (ADR 0140/0144: eine JSON-Zeile je Anfrage mit `requestId`, `route`, `status`, `durationMs`)                                                                                                                                                                                                                                                           | `info`; im Test `silent`. `debug` für die Fehlersuche, `warn` für Ruhe — Fehlschläge und langsame Quellen bleiben auch dann sichtbar. Die Log-Rotation setzt das Compose (10 MB × 3 je Dienst) |
| `FRONTEND_URL`                                                                                          | Ziel des OIDC-Callback-Redirects                                                                                                                                                                                                                                                                                                                                                               | `CORS_ORIGIN`                                                                                                                                                                                  |
| `SESSION_TTL_HOURS`                                                                                     | Laufzeit einer Anmeldung (Session-JWT) in Stunden, 1–8760 (ADR 0171/0179; im Bündel `APPS_SESSION_TTL_HOURS`). Nach Ablauf meldet sich der Nutzer neu an; eine Verlängerung im Hintergrund gibt es nicht. Admin-Rechte werden je Anfrage frisch bestimmt, und „Sitzungen beenden" (Rollen-Reiter) widerruft sofort — die Laufzeit begrenzt nur, wie lange ein unbemerkt entwendetes Token gilt | `24` (ein Tag; bis ADR 0179 `168`)                                                                                                                                                             |
| `DEFAULT_LOCALE` | Vorgabesprache der Instanz, zweibuchstabig (`de`, `en`; ADR 0589; im Bündel `MORFIRA_DEFAULT_LOCALE`). Sie gilt für Personen ohne eigene Wahl, deren Browser keine unterstützte Sprache spricht, und für Arbeit ohne Browser (Benachrichtigungen, E-Mail). Eine Wahl im Kontomenü wird je Person gespeichert und geht vor. Ein anderes Format verhindert den Start. Im Bündel schreibt `scripts/install.sh` den Wert (`--lang de\|en`, sonst aus der Spracheinstellung der Shell); `scripts/upgrade.sh` trägt in eine ältere `.env` `de` nach. Die Betriebsskripte sprechen dieselbe Sprache | `de` |
| `DEFAULT_REGION` | Region der Instanz als Ländercode (ISO 3166-1, z. B. `DE`, `AT`, `IE`; ADR 0590; im Bündel `MORFIRA_REGION`). Sie bestimmt, wie Datum und Zahlen aussehen — zusammen mit der Sprache der Person (`en` + `DE`: englische Wörter, deutsches Datum, Dezimalkomma). Im Bündel schreibt `scripts/install.sh` den Wert (`--region XX`, sonst das Land der Spracheinstellung der Shell) | `DE` |
| `DEFAULT_CURRENCY` | Währung der Instanz (ISO 4217, z. B. `EUR`, `CHF`; ADR 0590; im Bündel `MORFIRA_CURRENCY`) für Beträge ohne eigene Währung, auch im Bericht. Die KI-Kosten haben ihre eigene Einstellung (ADR 0182) | `EUR` |
| `TRUST_PROXY_HOPS`                                                                                      | Zahl der Proxy-Stufen vor dem Backend, die `X-Forwarded-For` ergänzen — daraus ermittelt Express die Client-Adresse, nach der die Rate-Limits zählen (ADR 0177). Zu klein: alle Clients teilen sich ein Limit; zu groß: die Adresse ist per Header fälschbar. Nur ganze Zahlen 0–10, sonst verweigert der Server den Start                                                                     | `1` (nginx des Frontends); das Suite-TLS-Overlay setzt `2` (Caddy → nginx), im Suite-Bündel über `APPS_TRUST_PROXY_HOPS`                                                                       |
| `OIDC_SCOPES` / `OIDC_USERNAME_CLAIM` / `OIDC_GROUPS_CLAIM` / `OIDC_ADMIN_GROUPS` / `OIDC_REDIRECT_URI` | OIDC-Feintuning (Gruppen→Admin-Mapping ist Konfiguration)                                                                                                                                                                                                                                                                                                                                      | `openid profile email` / `preferred_username` / `groups` / leer / aus Request abgeleitet                                                                                                       |
| `APP_DB_ROLE_SECRET`                                                                                    | Geheimnis (≥ 32 Zeichen), aus dem das Backend die Passwörter der Rollen je App `<schema>__lesen/__schreiben` ableitet (HMAC); damit läuft verfasstes SQL als Rolle seiner App (ADR 0216). Im Bündel von `bootstrap.sh`/`install.sh` bzw. `scripts/db-rollen-umstellen.sh` erzeugt                                                                                                              | leer → keine Rollen je App                                                                                                                                                                     |
| `APP_DB_ROLE_CONNECTIONS`                                                                               | Höchstzahl gleichzeitiger Verbindungen der Rollen je App, **über alle Apps** (ADR 0216). Wer darüber kommt, wartet bis 15 s; die Warnung `App role connection limit reached` erscheint höchstens einmal je Minute. Bemessen gegen `max_connections` (Standard 100: Core ≤ 30, Apps 32, 3 reserviert)                                                                                           | `20`                                                                                                                                                                                           |
| `DDL_DATABASE_URL`                                                                                      | Anmeldung als Eigentümer (`app_owner`) für Schemata und Tabellen je App (ADR 0210/0212). Im Bündel aus `APPS_MIGRATE_DB_*`. Prüfumgebung mit Superuser: dieselbe URL mit `?options=-c%20role%3Dapp_owner` — sonst gehören neue Tabellen dem Superuser, und der Start warnt (ADR 0497)                                                                                                          | leer → `DATABASE_URL`                                                                                                                                                                          |
| `READ_DATABASE_URL` / `BACKUP_DATABASE_URL`                                                             | Eigene Anmeldungen für verfasstes SQL (`app_reader`, Pool hinter `queryReadOnly`) und den `pg_dump` der Sicherung (`morfira_backup`) — ADR 0207. Im Bündel aus den Rollen der `.env` gesetzt                                                                                                                                                                                                   | leer → `DATABASE_URL`                                                                                                                                                                          |
| `SECRETS_KEY`                                                                                           | `db:`-Secrets (G1, AES-256-GCM at rest)                                                                                                                                                                                                                                                                                                                                                        | leer → nur `env:`-Secrets nutzbar                                                                                                                                                              |
| `SECRET_ENV_ALLOW`                                                                                      | Umgebungsvariablen, die ein `env:`-Verweis zusätzlich lesen darf (kommagetrennt). Ohne Eintrag lesbar: `APP_SECRET_*` und die Verweise des Produkts (`ANTHROPIC_API_KEY`, `AI_OPENAI_API_KEY`, `SMTP_PASS`); die Kernschlüssel (`JWT_SECRET`, `SECRETS_KEY`, `DATABASE_URL` …) nie (ADR 0164)                                                                                                  | leer                                                                                                                                                                                           |
| `AI_PROVIDER` / `ANTHROPIC_API_KEY` / `AI_MODEL`                                                        | KI-Features (G2-Registry)                                                                                                                                                                                                                                                                                                                                                                      | `anthropic` / leer → AI-Endpunkte antworten 503 / `claude-opus-4-8`                                                                                                                            |
| `AI_OPENAI_BASE_URL` / `AI_OPENAI_API_KEY`                                                              | OpenAI-kompatibler Treiber (`AI_PROVIDER=openai-compatible`, z. B. Morfira Core als souveränes Backend). **Zeigt der Treiber auf Morfira Core, braucht dieser Schlüssel dort den Berechtigungsumfang `act_as`** — siehe Kasten unten                                                                                                                                                           | leer → Treiber unkonfiguriert (503) / leer (kein Bearer)                                                                                                                                       |
| `AI_REQUEST_TIMEOUT_S`                                                                                  | Request-/Idle-Timeout der Naht zum OpenAI-kompatiblen Gateway (504 statt Endlos-Hang; großzügig für VRAM-Ladezeit lokaler Modelle)                                                                                                                                                                                                                                                             | `120`                                                                                                                                                                                          |
| `AI_AGENT_MAX_TOKENS` / `AI_MAX_TOKENS`                                                                 | `max_tokens` für Agent-Tool-Loop bzw. tool-losen Chat (OpenAI-kompatibler Treiber, nur Umgebungs-Verbindung; gespeicherte Verbindungen im Formular, ADR 0323)                                                                                                                                                                                                                                  | `16000` / `1024`                                                                                                                                                                               |
| `SMTP_HOST` (+ `SMTP_PORT/SECURE/USER/PASS/FROM`)                                                       | `send_email`-Step, Betriebsalarme und Test-Mail (ADR 0047/0377); im Bündel aus `APPS_SMTP_*`                                                                                                                                                                                                                                                                                                   | leer → Step meldet Fehler                                                                                                                                                                      |
| `SMTP_OAUTH2_TOKEN_URL` (+ `SMTP_OAUTH2_CLIENT_ID/CLIENT_SECRET/SCOPE/CLIENT_AUTH`)                     | Anmeldung am SMTP-Server per OAuth2 Client Credentials statt Passwort (SASL `XOAUTH2`, ADR 0438) — z. B. Microsoft 365, Einrichtung: `../docs/MAIL-OAUTH2-M365.de.md`. Mit gesetzter Token-Adresse meldet sich `SMTP_USER` (die Postfach-Adresse) mit dem Zugriffstoken an, `SMTP_PASS` wird nicht benutzt; `SMTP_OAUTH2_CLIENT_AUTH` = `client_secret_post` (Vorgabe) oder `client_secret_basic`. Der Host der Token-Adresse gilt als freigegeben (auch im Hausnetz). Das Client-Geheimnis ist **kein** Verweis des Produkts: Kein `env:`-Verweis einer App liest es, auch nicht über `SECRET_ENV_ALLOW`. Unvollständige Angaben meldet der Betriebs-Check| leer → Passwort wie bisher                                                                                                                                                                     |
| `STORAGE_PROVIDER`                                                                                      | Ablage-Backend der Ressourcen-Bytes (Seam, ADR 0035)                                                                                                                                                                                                                                                                                                                                           | `local` (Disk); `s3` für S3/MinIO-Objektspeicher                                                                                                                                               |
| `RESOURCES_DIR`                                                                                         | Disk-Ablage der Server-Ressourcen (R5, `STORAGE_PROVIDER=local`; NFS/SAN: auf den Mount zeigen lassen)                                                                                                                                                                                                                                                                                         | im Container `/data/resources` (Volume)                                                                                                                                                        |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`                                            | S3/MinIO-Ablage                                                                                                                                                                                                                                                                                                                                                                                | Pflicht, wenn `STORAGE_PROVIDER=s3` (Startup-Guard); `S3_SECRET_KEY` über den Secrets-Seam                                                                                                     |
| `S3_PORT`, `S3_USE_SSL`, `S3_REGION`, `S3_PATH_STYLE`                                                   | optionale S3-Verbindungsparameter                                                                                                                                                                                                                                                                                                                                                              | `S3_USE_SSL=false` für http (Dev-MinIO); `S3_PATH_STYLE=false` für AWS-Virtual-Host-Style                                                                                                      |
| `HTTP_STEP_ALLOW_PRIVATE`                                                                               | `http_request`-Step darf interne Ziele (Intranet-APIs) aufrufen — SSRF-Guard-Opt-out                                                                                                                                                                                                                                                                                                           | `false` (private/reservierte IP-Ranges blockiert)                                                                                                                                              |
| `SKILL_TRUSTED_PUBLIC_KEYS` / `SKILL_REQUIRE_APPROVAL`                                                  | Skill-Provenienz (Ed25519, AL4) bzw. Zwei-Personen-Freigabe-Gate                                                                                                                                                                                                                                                                                                                               | leer → jeder Skill „nicht verifiziert" / `false`                                                                                                                                               |
| `SANDBOX_MAX_WORKERS`                                                                                   | Gleichzeitig laufende Sandbox-Worker (JS-Funktionen, Funktions-Spalten, WASM) im ganzen Prozess; weitere warten bis zu 10 s, danach „sandbox busy" (ADR 0176)                                                                                                                                                                                                                                  | `4`                                                                                                                                                                                            |
| `SSE_MAX_CONNECTIONS_PER_USER`                                                                          | Offene `/api/stream`-Verbindungen je Nutzer; darüber wird die älteste geschlossen (ADR 0176)                                                                                                                                                                                                                                                                                                   | `10`                                                                                                                                                                                           |
| `BESTANDTEILE_ABGLEICH` | Core-Verwaltung und Wissen mit der Version (ADR 0451): beim Start die Bündel im Abbild abgleichen — anlegen, was fehlt, heben, was abweicht. Nur `true`/`1` schaltet ein; das Suite-Compose setzt es, `docker-compose.prod.yml` (Apps ohne Core) nicht | leer → aus |
| `BESTANDTEILE_DIR` | Wo die Bündel liegen — setzt das Abbild selbst (`/app/bundles`) | leer → Abgleich meldet einen Fehler im Betriebs-Check |
| `CORE_INTERNAL_URL` | Wie das Backend den Core im Compose-Netz erreicht; der Abgleich schreibt den Dev-Host der Bündel darauf um | `http://core-backend:8000` |
| `CORE_ADMIN_KEY` / `CORE_API_KEY` / `APPS_AI_BACKEND_KEY` / `APPS_AI_BACKEND_BASE_URL` | Core-Schlüssel, die der Abgleich als App-eigene `db:`-Geheimnisse der Bestandteile schreibt (vor `listen`); als `CORE_API_KEY` gilt `APPS_AI_BACKEND_KEY` (mit `act_as`), solange keine fremde Basis gesetzt ist. Nie per `env:`-Verweis lesbar (ADR 0164) | leer → Betriebs-Check meldet den fehlenden Schlüssel |
| `BACKEND_PLUGINS`                                                                                       | Build-Zeit-Plugins (Stufe C / AL7): kommagetrennte Modul-Specifier, beim Start in die Registries eingehängt (voller In-Process-Code, Redeploy)                                                                                                                                                                                                                                                 | leer → keine Plugins                                                                                                                                                                           |
| `JWT_EXPIRES_IN`                                                                                        | Token-Laufzeit                                                                                                                                                                                                                                                                                                                                                                                 | `7d`                                                                                                                                                                                           |

### Identität gegenüber Morfira Core (`act_as`)

Zeigt `AI_OPENAI_BASE_URL` auf Morfira Core, reicht Apps bei jedem Aufruf **den angemeldeten
Nutzer** mit (`X-End-User` + `X-End-User-Groups`, gesetzt aus dem Session-Token). Core entscheidet
damit pro Person, welche Dokumente ins Retrieval dürfen.

Core setzt diese Rechte seit ADR-018 **fail-closed** durch und akzeptiert eine behauptete Identität
nur von Schlüsseln mit dem Berechtigungsumfang **`act_as`** — sonst könnte jeder Schlüsselinhaber
eine beliebige Gruppenzugehörigkeit vorgeben. Der Apps→Core-Schlüssel braucht ihn deshalb.

**Im Bündel geschieht das von selbst** (ADR 0155): `scripts/core-einrichten.sh` (am Ende von
`install.sh`) und `scripts/upgrade.sh` legen über Cores Admin-API den Schlüssel `morfira-apps` mit
`api` + `act_as` an, schreiben ihn als `APPS_AI_BACKEND_KEY` in die `.env` und erstellen
`apps-backend` neu — das schreibt ihn beim Start als `CORE_API_KEY` in die Core-Verwaltung und
Wissen (ADR 0451). Ob es
geklappt hat, zeigt der Inbetriebnahme-Status (Schritt „Identität gegenüber Morfira Core“). Von Hand
— etwa außerhalb des Bündels — geht es so:

```bash
# in Core anlegen (Admin-Schlüssel), Klartext wird nur einmal angezeigt:
curl -X POST "$CORE_URL/api/v1/admin/api-keys" -H "X-Admin-Key: $CORE_ADMIN_KEY" \
     -H 'Content-Type: application/json' \
     -d '{"name":"morfira-apps","scopes":["api","act_as"]}'
# den zurückgegebenen Schlüssel als AI_OPENAI_API_KEY in Apps eintragen
```

**Ohne `act_as`** funktioniert vieles weiter — Core ignoriert dann aber die Identität: Endanwender
sehen ausschließlich Dokumente **ohne** Zugriffsbeschränkung, private Notizen scheitern mit
`IDENTITY_REQUIRED`, und selbst der Anhang einer eigenen Notiz ist nicht abrufbar (gemessen im Spike
Second Brain, 2026-09). Der Inbetriebnahme-Status führt das deshalb als offenen Punkt.

### KI-Kontingent (Tagesgrenzen, ADR 0181)

Apps zählt jeden Modellaufruf (`ai_usage`, ADR 0180) und prüft **vor** jedem Aufruf die Regeln unter
_Betrieb → KI-Verbrauch_: Tagesgrenzen in Tokens (optional Kosten) für die ganze Instanz, eine App,
einen Kostenträger oder eine Funktion (z. B. den Bau-Agenten); die strengste Regel greift. Eine Regel
warnt ab ihrer Schwelle (Betriebs-Alarm `ops:alert`, E-Mail an `ops.alertEmail`, Hinweis im
KI-Element) und sperrt nur mit „Bei 100 % sperren“ — dann antwortet der Aufruf mit `429
AI_BUDGET_EXHAUSTED`, und ein KI-Schritt in Aktion oder Workflow scheitert mit dieser Meldung. Der Tag
beginnt um Mitternacht in `ai.usage.timezone` (Vorgabe `Europe/Berlin`, im selben Reiter einstellbar).

Ausgeliefert wird **eine** Instanz-Regel, die nur warnt (10 Mio. Tokens je Tag) — eine bestehende
Installation verhält sich unverändert, bis der Betreiber Grenzen setzt. Mit `AI_DAILY_TOKEN_LIMIT`
(im Bündel: `APPS_AI_DAILY_TOKEN_LIMIT`, von `install.sh` abgefragt) setzt das Backend beim Start
diese Grenze auf der Instanz-Regel und lässt sie sperren; `0` lässt sie nur warnen. Das gilt, solange
niemand die Regel in der Verwaltung bearbeitet hat (ADR 0613). Der Verbindungstest der
Verwaltung wird gezählt, aber nie gesperrt. Globale Admins zählen mit, fallen aber nicht unter eine
Regel für einzelne Kostenträger.

**Das Tagesbudget des Anwender-Assistenten ist eine dieser Regeln** (ADR 0183): „Funktion
Anwender-Assistent, je Kostenträger" — jeder Nutzer hat seine eigene Grenze, standardmäßig 1 Mio. Tokens
je Tag, sperrend, und sie gilt auch für globale Admins. Das Update (Migration 156) hat die frühere
Einstellung `assistant.daily_turns` umgeschrieben (5 000 Tokens je Turn; `0` ergibt eine abgeschaltete
Regel) und entfernt. **Diese Einstellung wirkt nicht mehr** — wer sie per SQL wieder setzt, bekommt im
Reiter „KI-Verbrauch" einen Hinweis; die Grenze wird an der Regel gepflegt. Ein Assistent-Nutzer an
der Grenze erhält „Ihr heutiges Kontingent für den Assistenten ist erschöpft" (`429
AI_BUDGET_EXHAUSTED`).

**Ein Aufruf über `@env/…` (Morfira Core) kann an zwei Grenzen scheitern:** an Apps' Kontingent
(`429 AI_BUDGET_EXHAUSTED`, vor dem Aufruf) und an Cores eigenem Tagesbudget (Core ADR-013, dort je
Agent, MCP-Zugang oder Council). Das ist keine Doppelbuchung — jede Seite führt ihr eigenes Budget:
Apps begrenzt, was seine Nutzer und Apps auslösen; Core begrenzt, was es insgesamt beantwortet, auch
für direkte Nutzer und fremde MCP-Zugänge. Unterscheiden lassen sich beide an der Meldung: Apps'
Sperre kommt als `429 AI_BUDGET_EXHAUSTED` mit Bereich und Stand, Cores Sperre als Fehler des Anbieters
(`502`, „OpenAI-compatible provider returned 429 …“ mit Cores Begründung).

### KI-Kosten in Euro (Preise und Kurse, ADR 0182)

Kosten erscheinen, wo der Anbieter sie meldet (OpenRouter, in US-Dollar). Für alle anderen Wege —
`@env/…` über Core, Anthropic direkt, lokale Modelle — pflegt der Betreiber unter _Betrieb →
KI-Verbrauch → Preise und Kurse_ einen Preis je 1 Mio. Tokens (je Verbindung und Modell, `@verbindung`
allein als Rückfall; ein lokales Modell darf 0 kosten). Der Betrag wird beim Aufruf gespeichert; eine
spätere Preisänderung ändert keine vergangenen Zahlen. Für Aufrufe von vor der Preispflege gibt es die
Aktion „Kosten nachberechnen" (Vorschau, Rückfrage, Audit-Eintrag).

Ausgewertet und begrenzt wird in der **Instanz-Währung** (Vorgabe EUR, im selben Reiter umstellbar).
**Umrechnungskurse pflegt der Betreiber von Hand** (z. B. monatlich aus der Rechnung oder dem
EZB-Referenzkurs) — die Instanz fragt bewusst keinen Kursdienst im Internet ab. **Solange für eine
Währung kein Kurs gepflegt ist, zählen deren Kosten gegen keine Kostengrenze in Euro**; der Reiter und
die Regel sagen das ausdrücklich. Wer eine Euro-Grenze setzt und über OpenRouter arbeitet, trägt also
zuerst den Kurs USD → EUR ein.

## Health-/Readiness-Checks

- `GET /api/health` → `{ status, db, timestamp }` — prüft auch die DB-Verbindung; von Docker-
  Healthcheck (Backend) und Orchestrierung nutzbar.
- nginx liefert `/` statisch; Frontend gilt als ready, sobald der Container läuft und das
  Backend healthy ist (compose-`depends_on`).

## Out-of-Process-Plugin-Services (Agentic Low Code, Stufe C / AL6)

Ein **Skill** kann über den `remote-step`-Seam einen Step bereitstellen, dessen Logik in einem
**eigenen Service** läuft (voller, sprach-agnostischer Code, prozess-isoliert). Diese Plugin-Services
sind **nicht** Teil des Morfira-Kern-Stacks — der Betreiber stellt sie selbst bereit (Single-Tenant-
Philosophie: eigene Plugin-Services). Morfira delegiert zur Laufzeit über den `remote_call`-Step an
die im Skill deklarierte `serviceUrl`, gegatet durch die Capability `net:plugin:<host>`.

- **Contract + Referenz-Implementierung:** `examples/plugin-service/` (`server.mjs`, reines Node,
  keine Dependencies) — `GET /health` + `POST /` mit `{ step, input, params } → { output }`, optional
  Bearer-Auth (Token via Secrets-Seam aus `skill_remote_step.secret_ref`).
- **Compose (optionaler Zusatz-Service neben dem Kern-Stack):**
  ```yaml
  plugin-service:
    image: my-org/morfira-plugin-geocode:1.0.0   # eigener Service-Container des Betreibers
    environment: { PLUGIN_TOKEN: ${PLUGIN_TOKEN:?} }   # im apps-backend derselbe Wert als APP_SECRET_PLUGIN_TOKEN
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:8080/health"]
      interval: 10s
  ```
  Der Skill deklariert dann `serviceUrl: http://plugin-service:8080/` + `secretRef: env:APP_SECRET_PLUGIN_TOKEN` (ein `env:`-Verweis liest nur freigegebene Variablen, ADR 0164) — oder, besser, `db:PLUGIN_TOKEN` aus dem verschlüsselten Store.
- **Sicherheit:** die Prozessgrenze ist die Sicherheitsgrenze — Crash/Timeout des Plugin-Services
  degradiert nur den Step (Morfira-seitiges Timeout 15 s), nie das Backend. Interne Hosts (Docker-Netz)
  sind erlaubt; die Ziel-Beschränkung ist die `net:plugin:<host>`-Capability (Betreiber-Zustimmung
  bei der Skill-Aktivierung), zusätzlich blockt der Adapter immer die Link-Local-/Metadaten-Range.

## Build-Zeit-Plugins (Agentic Low Code, Stufe C / AL7, optional)

Die **Eskalationsstufe** für selbst-hostende Betreiber, die ihrem **eigenen** Code vertrauen: ein
klassisches In-Process-npm-Package (oder lokales ESM-Modul), das beim Backend-Start in die
bestehenden Registries (`registerStep`/`registerFileParser`/`registerDriver`/…) eingehängt wird.
Anders als die WASM-Sandbox (AL5) und der Out-of-Process-Service (AL6) läuft dieser Code **voll im
Backend-Hauptprozess ohne Sandbox-Schutz** und braucht einen Redeploy — daher bewusst nicht der
Standardweg.

- **Aktivierung:** `BACKEND_PLUGINS` = kommagetrennte Modul-Specifier (npm-Paketname oder absoluter
  Pfad). Sie werden beim Start dynamisch importiert; ein fehlerhaftes/ungültiges Plugin **stoppt den
  Start** (fail-fast, wie der Startup-Guard). Erfolgreich geladene Plugins erscheinen im Log.
  ```bash
  BACKEND_PLUGINS="/data/plugins/geocode/index.mjs,@acme/morfira-tsv-import"
  ```
- **Contract + Referenz:** `examples/build-time-plugin/` — ein Modul mit Default-Export
  `{ key, version, register(api) }`; `register` bekommt die kuratierte Registrierungs-API gereicht.
- **Skill-Bezug (optional):** ein Skill kann die Abhängigkeit über den `build-time-plugin`-Seam
  deklarieren (Diagnose/Audit/Capability-Konsens, `compute:native`); seine Aktivierung scheitert, wenn
  das referenzierte Plugin nicht geladen ist. Das Plugin selbst wirkt bereits durch das Laden — ein
  Skill ist dafür nicht erforderlich.

## Mandantenfähigkeit (verbindliche Entscheidung, G8)

**Morfira ist single-tenant pro Deployment.** Eine Instanz (Stack aus DB + Backend + Frontend)
bedient genau **einen** Mandanten; die Trennung zwischen Mandanten erfolgt über **separate
Deployments** (eigene DB, eigene Secrets, eigene Auth-Provider-Konfiguration). Apps innerhalb
einer Instanz werden wie bisher über `app_id` + RBAC (Zugriff nur mit Rolle, ADR 0299) getrennt — das ist
App-Scoping, keine Mandanten-Trennung.

Leitplanke für neue Tabellen bleibt: so schneiden, dass eine spätere additive
`tenant_id`-Ebene oberhalb von `application` möglich wäre (keine global-eindeutigen
Naturschlüssel verdrahten, wo ein Tenant-Präfix nötig würde). Eine echte Multi-Tenant-Ebene
ist **bewusst nicht** Teil des Produkts, bis ein konkreter Bedarf sie rechtfertigt.
