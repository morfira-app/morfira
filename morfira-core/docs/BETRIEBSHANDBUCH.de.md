[English](BETRIEBSHANDBUCH.md) · **Deutsch**

# Morfira Core — Betriebshandbuch

> Stand: 2026-06-11 (Phase 10). Zielgruppe: Betrieb/Administration.

## 1. Start & Stop

| Umgebung | Befehl |
|---|---|
| Infrastruktur (Dev) | `docker compose up -d postgres` (pgvector/pg16, Port 5432) |
| Backend (Dev) | `cd backend && uv run uvicorn app.main:app --reload` (Port 8000) |
| Frontend (Dev) | `cd frontend && npm run dev` (Port 5173, Proxy → 8000) |
| **Produktion** | `cp .env.production.example .env` (Pflichtwerte setzen!) → `docker compose -f docker-compose.prod.yml up -d --build` → Frontend auf `http://<host>:8080` |

**Produktions-Stack** (`docker-compose.prod.yml`): postgres (Volume `pgdata`) → backend (Multi-Stage-Image, Non-Root-User, führt Migrationen selbst aus, kein öffentlicher Port) → frontend (unprivilegiertes Nginx: SPA + Proxy für `/api`, `/v1`, `/health`; `proxy_buffering off` für SSE). Alle Services mit Healthchecks, Ressourcen-Limits und `no-new-privileges`. Compose liest die Pflichtwerte aus der Root-`.env` und bricht bei fehlenden Werten ab (`${VAR:?}`); zusätzlich greift der Backend-Startup-Guard. Release-Build inkl. Gates: `scripts/release.sh <version>`.

Startreihenfolge des Backends (Lifespan): Logging → **Startup-Guard** → Alembic-Migrationen (nur mit `AUTO_MIGRATE=true` — im Bündel migriert stattdessen der Einmal-Dienst `core-migrate` als Eigentümerrolle, ADR-045) → Settings-/Plugin-Seeds → Caches → Hintergrund-Tasks (Quellen-Sync, Heartbeats, Cleanup).

## 2. Konfiguration

**Bootstrap (`backend/.env`, erfordert Neustart):** `DATABASE_URL`, `ENCRYPTION_KEY` (+ `ENCRYPTION_KEY_PREVIOUS` während einer Rotation), `API_KEY`, `ADMIN_API_KEY`, `BOOTSTRAP_KEYS_ENABLED`, `SUITE_VERSION`, `API_HOST/PORT`, `ENVIRONMENT`, `AUTO_MIGRATE`, `PLUGINS_DIR`, `CORS_ORIGINS`, Pool-Größen. Vorlage: `backend/.env.example`.

**Runtime (DB-Tabelle `settings`, sofort wirksam):** alles andere — pflegbar im Frontend unter *Einstellungen* oder via `PUT /api/v1/admin/settings/{key}`. Kategorien: security (Rate-Limits, SSRF-Whitelist), llm, gateway, knowledge (Retriever, HNSW), tools, agents, autonomy (Heartbeat, SMTP, Genehmigungen), maintenance (Aufbewahrung), logging.

### Startup-Guard (Produktion)

Bei `ENVIRONMENT=production` verweigert das Backend den Start und listet **alle** Probleme gesammelt, wenn: `API_KEY`/`ADMIN_API_KEY` noch Dev-Defaults oder Platzhalter (`change-me…`) sind oder kürzer als 32 Zeichen, `ENCRYPTION_KEY` fehlt oder ein Platzhalter ist, `DATABASE_URL` auf SQLite zeigt oder `CORS_ORIGINS` ein `*` enthält.

## 3. Sicherheit im Betrieb

- **Genehmigungen:** Extern-schreibende Agent-Aktionen (z. B. `email_send`) warten als `pending` in der Genehmigungs-Inbox (Frontend → Autonomie). Ausführung erst nach Genehmigung — per Heartbeat des anfordernden Agenten oder sofort über „Genehmigte ausführen“. Ablauf nach `approval_ttl_hours`.
- **Audit-Trail:** Jede Genehmigungs-Statusänderung erscheint als JSON-Eintrag des Loggers `core.audit` im stdout-Log — Log-Aggregation sollte diesen Logger aufbewahren (die DB-Zeilen werden nach `approval_retention_days` bereinigt).
- **Auth-Monitoring:** Falsche (nicht fehlende) API-Keys werden mit Level **CRITICAL** geloggt (`auth failed: INVALID key …`) — Alarmierung darauf aufsetzen.
- **Secrets:** LLM-Keys/MCP-Headers liegen Fernet-verschlüsselt in der DB; Tool-Argumente werden in `tool_executions` redigiert (Maskierung von key/token/secret/password-Feldern). `ENCRYPTION_KEY` sicher verwahren — ohne ihn sind gespeicherte Secrets unbrauchbar.
- **Schlüssel wechseln (K6):** Beide Bootstrap-Schlüssel lassen sich ablösen, ohne die Instanz neu aufzusetzen.
  - *`ENCRYPTION_KEY`* — **dreistufig, und die Reihenfolge ist Pflicht:** (1) neuen Schlüssel als `ENCRYPTION_KEY` setzen, den alten als `ENCRYPTION_KEY_PREVIOUS`, neu starten; die Anlage liest dann beide und schreibt mit dem neuen. (2) `POST /api/v1/admin/operations/reencrypt` — schreibt den Bestand um; wiederholbar, ein abgebrochener Lauf wird einfach erneut gestartet. Meldet die Antwort `unreadable`-Einträge, ist dort ein Geheimnis mit einem dritten, unbekannten Schlüssel verschlüsselt — **dann nicht weitermachen**, sondern den Wert neu eintragen. (3) Erst wenn der Lauf sauber war: `ENCRYPTION_KEY_PREVIOUS` entfernen und neu starten. Die Betriebsauskunft (*Betrieb* in der Core Console) warnt, solange Stufe 3 aussteht.
  - *`ADMIN_API_KEY`/`API_KEY`* — in der Datenbank verwaltete Schlüssel (*Einstellungen → API-Schlüssel*) gewinnen in der Provider-Kette ohnehin. Sobald einer eingerichtet **und erprobt** ist, schaltet `BOOTSTRAP_KEYS_ENABLED=false` den Schlüssel aus der Umgebung ab. Der Schalter ist hart: Wer ihn ohne funktionierenden DB-Schlüssel umlegt, sperrt sich aus und muss die `.env` zurückstellen. Die Betriebsauskunft (Prüfung `keys`) zeigt vorher, wie viele verwaltete **Admin**-Schlüssel bestehen — nur einer davon ist ein Weg zurück (ADR-065).
- **E-Mail:** `email_send` versendet nur an Domains aus `email_domain_whitelist` (leer = blockiert) mit Stunden-Limit `email_max_per_hour`; SMTP über `smtp_host/port/from`.

## 4. Hintergrund-Jobs

| Job | Steuerung | Funktion |
|---|---|---|
| Heartbeats | `heartbeat_tick_s` (0=aus, wirkt ab der nächsten Runde ohne Neustart), `heartbeat_max_parallel`; Not-Aus für alle Agenten: `agents_enabled=false` (ADR-084); je Agent `heartbeat_enabled` + `heartbeat_cron` | 4-Phasen-Zyklus (Nachrichten/Dispatch → Tagesaufgaben → Aufgabe bearbeiten → Reflexion als **Vorschlag** in `playbook_suggestion`, ADR-085); Herzschlag nur mit Verantwortlichem (`responsible`); laufende Läufe: `GET /api/v1/admin/runs/active`, abbrechen: `POST /api/v1/admin/runs/{id}/cancel`, Not-Aus samt Abbruch: `POST /api/v1/admin/agents/emergency-stop`; manuell: Frontend „Heartbeat“ bzw. `POST /api/v1/admin/heartbeat/{agent}/run` |
| Quellen-Sync | `sync_scheduler_interval_s` (0=aus); je Quelle `sync_interval_minutes` | inkrementeller Import; manuell `POST /api/v1/sync/{id}` |
| Cleanup | `cleanup_interval_hours` (0=aus) | löscht nach Aufbewahrung: `chat_history_retention_days`, `log_retention_days` (api_log + tool_executions), `agent_run_retention_days`, `approval_retention_days` (nur entschiedene) |

## 5. Monitoring & Diagnose

- **Frontend:** Dashboard (24h-Kennzahlen), Monitoring → Agent-Runs (Pfad, Tokens, Status, Fehler) und Logs (In-Memory-Ringpuffer, letzte 1000 Einträge).
- **API:** `GET /health` (inkl. DB-Check, für Container-Healthchecks), `GET /api/v1/admin/stats|runs|logs`.
- **Logs:** JSON auf stdout — in Produktion an eine Log-Senke anbinden; der Ringpuffer ist flüchtig.
- **Token-Kosten:** `usage` in API-Antworten, `tokens_in/out` in `api_log` und `agent_runs`; Tagesbudget je Agent über `max_tokens_per_day` (429 `AGENT_BUDGET_EXCEEDED` bei Überschreitung).

## 6. Backup & Wiederherstellung

Einzige Persistenz ist PostgreSQL (Schema `core`):

```bash
pg_dump -Fc -n core "$DATABASE_URL_SYNC" > core_$(date +%F).dump   # Sicherung
pg_restore -d "$DATABASE_URL_SYNC" --clean core_<datum>.dump          # Wiederherstellung
```

Zusätzlich sichern: `backend/.env` (insbesondere `ENCRYPTION_KEY` — ohne ihn sind DB-Secrets verloren) und das `plugins/`-Verzeichnis bei Custom-Plugins. Vektor-Partitionstabellen (`chunk_vectors_*`) liegen im selben Schema und sind im Dump enthalten.

## 7. Typische Störungen

| Symptom | Prüfen |
|---|---|
| Start verweigert (production) | Meldungsliste des Startup-Guards abarbeiten |
| Plugin „Fehler“ im Frontend | `last_error` in der Plugin-Liste; nach Fix „Neu laden“ (Code-Änderungen brauchen Prozess-Neustart) |
| MCP-Tool „not available“ | Server-„Test“ im Frontend; `last_error` am Server; Transport-Plugin `mcp_<transport>` geladen? |
| Agent antwortet mit 429 | Token-Tagesbudget erschöpft (`max_tokens_per_day`) — agent_runs prüfen |
| Genehmigung wird nicht ausgeführt | Status `approved`? Dispatch via Heartbeat (Agent aktiv?) oder „Genehmigte ausführen“; Ergebnis/`failed`-Grund am Datensatz |
| Ingestion `failed` | Fehlertext am Dokument (Frontend → Wissen); Embedder-Plugin geladen? Dimension passend? |
| 503 PROVIDER/EMBEDDER_NOT_AVAILABLE | zugehöriges Plugin inaktiv oder Ladefehler |

## 8. Abhängigkeits-Audit

Regelmäßig ausführen (zuletzt 2026-06-11, keine bekannten Schwachstellen):

```bash
cd backend && uv export --no-hashes --no-emit-project -o /tmp/req.txt \
  && uvx pip-audit -r /tmp/req.txt --no-deps --disable-pip
cd frontend && npm audit
```
