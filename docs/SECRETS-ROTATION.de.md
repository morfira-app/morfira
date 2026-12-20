[English](SECRETS-ROTATION.md) · **Deutsch**

# Secrets- & Key-Rotation (On-Prem)

> ROADMAP Block 3.5. On-Prem heißt: Secrets altern und müssen rotierbar sein. Dieses Runbook deckt
> **alle** Geheimnisse des Bündels ab. **Vor jeder Rotation ein Backup:** [`scripts/backup.sh`](../scripts/backup.sh).

Neue Werte erzeugen (wie `bootstrap.sh`/`install.sh`):

```bash
openssl rand -hex 32                       # JWT_SECRET, COOKIE_SECRET, SECRETS_KEY, CORE_API_KEY, CORE_ADMIN_KEY
openssl rand -base64 32 | tr '+/' '-_'     # CORE_ENCRYPTION_KEY (Fernet)
```

Ein geänderter Wert wird angewandt, indem der betroffene Dienst mit der neuen `.env` neu erzeugt wird:

```bash
# Dev:  -f docker-compose.morfira.yml      Prod: zusätzlich -f docker-compose.morfira.prod.yml
docker compose -f docker-compose.morfira.yml [-f docker-compose.morfira.prod.yml] --env-file .env up -d <dienst>
```

---

## Klasse A — Betriebs-/Auth-Keys (kein Re-Encrypt)

Wert in der `.env` ersetzen → Dienst neu erzeugen. Kein verschlüsselter Bestand betroffen.

| Key | Dienst neu | Effekt / Kaskade |
|---|---|---|
| `JWT_SECRET` (Apps) | `apps-backend` | **Alle Sessions werden ungültig** → Nutzer müssen sich neu anmelden. |
| `COOKIE_SECRET` (Apps) | `apps-backend` | Nur in-flight OIDC-Login-Transaktionen brechen ab (kurzlebig). |
| `CORE_API_KEY` (Core Gateway) | `core-backend` **+** `apps-backend` | apps-backend nutzt ihn als Gateway-Bearer (`AI_OPENAI_API_KEY`); **Kaskade:** Core-Verwaltung und Wissen halten ihn als App-Secret — der Neustart von `apps-backend` schreibt den neuen Wert selbst hinein (vor `listen`, Apps ADR 0451). Ist ein Schlüssel mit `act_as` (`APPS_AI_BACKEND_KEY`) gesetzt, gilt **er** als `CORE_API_KEY` der Bestandteile. |
| `CORE_ADMIN_KEY` (Core Admin) | `core-backend` **+** `apps-backend` | **Kaskade:** die Core-Verwaltung hält ihn verschlüsselt — der Neustart von `apps-backend` schreibt den neuen Wert selbst hinein (Apps ADR 0451). |
| `APPS_SMTP_OAUTH2_CLIENT_SECRET` (Mail-Versand per OAuth2, Apps ADR 0438) | `apps-backend` | Erst das neue Geheimnis beim Identitätsanbieter anlegen, dann tauschen; der nächste Versand holt mit ihm einen neuen Token (der Speicher-Schlüssel enthält den Abdruck des Geheimnisses). Ein **abgelaufenes** Geheimnis zeigt der Betriebs-Check erst, wenn seit dem letzten Start ein Versand daran scheiterte (`tokenGescheitert`) — vorher und nach einem Neustart nicht; also Ablaufdatum im Kalender führen. Einrichtung: [`MAIL-OAUTH2-M365.de.md`](./MAIL-OAUTH2-M365.de.md). |

> Beispiel-Kaskade nach `CORE_ADMIN_KEY`/`CORE_API_KEY`-Rotation (kein Admin-Token nötig):
> ```bash
> docker compose … --env-file .env up -d core-backend apps-backend
> scripts/core-einrichten.sh   # wartet auf den Abgleich und nennt, ob ein Schlüssel fehlt
> ```
>
> Das Backend vergleicht den Wert vor dem Schreiben: Ein Neustart ohne Rotation ändert nichts und
> hinterlässt keinen Audit-Eintrag; die Seiten bleiben unberührt. Fehlt ein Schlüssel in der `.env`,
> meldet es der Betriebs-Check („Core-Verwaltung und Wissen auf dem Stand der Version“).

## Klasse B — Verschlüsselungs-Keys (Re-Encrypt nötig)

Beide Hälften verschlüsseln gespeicherte Geheimnisse mit **einem** Master-Key. Wird der Key rotiert,
**ohne** den Bestand neu zu verschlüsseln, ist der Bestand unlesbar. Sicheres Verfahren (kein Code,
kein Risiko): **Key rotieren → die betroffenen Geheimnisse neu setzen** (das verschlüsselt sie mit dem
neuen Key). Die Klartexte kennt der Betreiber ohnehin (API-Keys etc.).

### `SECRETS_KEY` (Apps, AES-256-GCM → `application_secret`)

Betroffen: alle verschlüsselten App-Secrets (u. a. die Core-Keys der Core-Admin-App).

1. `SECRETS_KEY` in der `.env` ersetzen → `apps-backend` neu erzeugen.
2. Jedes App-Secret neu setzen: Core-Admin → `scripts/seed-core-admin.sh`; übrige über **Admin – App →
   Verbindungen → Secrets** (bzw. `POST /api/admin/apps/:id/secrets`).

> Bis Schritt 2 abgeschlossen ist, schlägt das **Entschlüsseln** der Alt-Secrets fehl (die App-Funktion,
> die das Secret nutzt, läuft auf Fehler) — die Daten selbst bleiben unberührt.

Ebenfalls mit `SECRETS_KEY` verschlüsselt: die Erneuerungstokens **verbundener Konten** von REST-APIs
(„OAuth2 mit verbundenem Konto“, Apps ADR 0442). Sie lassen sich nicht neu setzen, nur neu holen: Nach
dem Wechsel meldet jede solche REST-API „Neu verbinden nötig“ (auch im Betriebs-Check) — in der Liste
der REST-APIs je einmal **Neu verbinden** (`docs/CONNECTOR-OAUTH2-KONTO.de.md`).

### `CORE_ENCRYPTION_KEY` (Core, Fernet → `llm_models.api_key_encrypted`, `mcp_servers.auth_encrypted`, `api_keys`)

Betroffen: LLM-Provider-Keys, MCP-Auth, gehashte/verschlüsselte API-Keys. Ein Modell **ohne** entschlüsselbaren
Key bleibt nutzbar (nur der Cloud-Call scheitert) — eine kontrollierte Degradation, kein Datenverlust.

1. `CORE_ENCRYPTION_KEY` in der `.env` ersetzen → `core-backend` neu erzeugen.
2. Die betroffenen Keys neu eintragen: **Modelle**-Seite (`api_key`, write-only) / **MCP** / **API-Keys** —
   über die Core-Admin-App oder Cores Admin-API.

> **Zero-Downtime-Alternative (nicht gebaut, Option):** Fernet unterstützt `MultiFernet` (mit altem +
> neuem Key entschlüsseln, mit neuem verschlüsseln). Das wäre eine Code-Erweiterung des `CryptoService`
> plus ein einmaliger Re-Encrypt-Lauf über die o. g. Spalten — nur nötig, wenn die „neu eintragen"-
> Prozedur (oben) nicht praktikabel ist.

## Cloud-/Provider-Keys (z. B. OpenAI)

Diese liegen als Wert beim **externen** Anbieter — Rotation = **dort widerrufen** (Betreiber-Aktion,
nicht im Bündel automatisierbar), dann den Wert hier ersetzen:

1. Key beim Anbieter (z. B. OpenAI-Dashboard) **widerrufen/neu erzeugen**.
2. `CORE_OPENAI_API_KEY` in der `.env` ersetzen (oder leeren, wenn auf ein lokales Modell umgestellt wird,
   siehe [`LOKALES-MODELL.de.md`](./LOKALES-MODELL.de.md)) → `core-backend` neu erzeugen.

Mit einem lokalen Modell entfällt das Risiko eines Cloud-Schlüssels ganz.

## Checkliste

1. `scripts/backup.sh` (Rollback-Punkt).
2. Neuen Wert erzeugen, in `.env` ersetzen.
3. Betroffene Dienste neu erzeugen (`… up -d <dienst>`).
4. Klasse B / Kaskaden: Geheimnisse neu setzen (`seed-core-admin.sh`, Secrets-/Modelle-Seite).
5. Funktion prüfen (`validation/smoke.mjs`; Core-Admin-Seite zieht Daten; LLM-Aufruf klappt).
