[English](ARCHITEKTUR.md) · **Deutsch**

# Architektur von Morfira

Diese Übersicht richtet sich an Entwicklerinnen und Entwickler, die das Repository zum ersten Mal
sehen. Sie beschreibt die Bausteine, die Datenflüsse zwischen ihnen, die Grenzen und die Stellen, an
denen man Morfira erweitert. Führend ist immer der Code: Wo diese Übersicht und der Code
auseinandergehen, gilt der Code.

## 1. Was Morfira ist

Morfira ist eine selbst betriebene Plattform aus zwei Produkten, die als **ein Bündel** ausgeliefert
werden. **Morfira Apps** ist eine No-Code-Plattform: Seiten, Elemente, Aktionen, Workflows, Berichte
und Datenmodelle einer App werden als JSON in PostgreSQL gespeichert und in einem visuellen Editor
gebaut. **Morfira Core** ist eine KI-Plattform: ein OpenAI-kompatibles Gateway, komponierbare
„Setups“ (Modell, Prompts, Werkzeuge, Wissen), eine Wissensbasis mit Vektorsuche und ein
Agenten-System mit Genehmigungspflicht für schreibende Aktionen. Apps nutzt Core als KI-Backend;
beide laufen im eigenen Haus des Betreibers, eine Instanz je Organisation (Single-Tenant). Daten und
KI-Aufrufe verlassen die Umgebung nur, wenn ein Admin das ausdrücklich einrichtet — etwa eine
Verbindung zu einem Cloud-Modell. Was ab Werk nach außen geht, listet die [README](../README.de.md).

## 2. Teilprojekte und Dienste

### Teilprojekte im Repository

| Verzeichnis | Technik | Aufgabe |
|---|---|---|
| `morfira-apps/` | TypeScript; React 19 + Vite, Node.js 22 + Express; pnpm-Workspace mit Turborepo | No-Code-Plattform: Editor, Laufzeit, Aktions- und Workflow-Engine, Connectoren, Berichte, MCP-Server |
| `morfira-core/` | Python 3.12; FastAPI, SQLAlchemy 2 (async), Alembic, uv; Frontend React + Vite | KI-Plattform: Gateway, Setups, Wissensbasis (pgvector), Agenten, Genehmigungen, Plugins |
| `morfira-solver/` | Python 3.12; FastAPI, HiGHS (MILP), OR-Tools (CP-SAT) | Exakte Optimierungsverfahren als eigener Dienst — siehe [README des Solvers](../morfira-solver/README.de.md) |
| `morfira-einvoice-validator/` | Dockerfile um den KoSIT-Validator (Java) | Prüfdienst für E-Rechnungen (XRechnung, EN 16931) |
| `shared/` | JSON-Testfälle | Was Apps und Core gleich verstehen müssen, heute die PII-Erkennung und die Einstufung „lokal/extern“ einer Adresse — siehe [shared/pii/README.de.md](../shared/pii/README.de.md) |
| `scripts/` | Bash | Installation, Sicherung, Upgrade, Overlays einschalten, Compose-Prüfungen |
| `validation/` | Node.js, Playwright | Ende-zu-Ende-Prüfungen gegen ein laufendes Bündel — siehe [validation/README.de.md](../validation/README.de.md) |

### Dienste des Bündels (`docker-compose.morfira.yml`)

| Dienst | Technik | Aufgabe | Port intern | Netz |
|---|---|---|---|---|
| `db` | PostgreSQL 16 + pgvector | Eine Datenbank für alles, getrennte Schemas | 5432 | `apps-net`, `core-net` |
| `apps-migrate` | Node.js (Einmal-Dienst) | Wendet die SQL-Migrationen von Apps an, dann Ende | — | `apps-net` |
| `apps-backend` | Node.js + Express | API, Engines, MCP-Server von Apps | 3001 | `apps-net` (Alias `backend`), `core-net` |
| `apps-frontend` | nginx mit der React-SPA | Oberfläche von Apps; reicht `/api/`, `/mcp` und `/.well-known/` an das Backend weiter | 80 (Host: 8081) | `apps-net` |
| `solver` | Python + FastAPI | MILP und CP-SAT; ohne Port-Freigabe, optional | 8100 | `apps-net` |
| `core-migrate` | Python (Einmal-Dienst) | `alembic upgrade head` für das Schema `core` | — | `core-net` |
| `core-data-init` | Einmal-Dienst ohne Netz | Übergibt das Volume `core_data` an den Nutzer des Core | — | keins |
| `core-backend` | Python + FastAPI | Gateway, Verwaltungs-API, Wissen, Agenten, MCP-Server des Core | 8000 | `core-net` (Alias `backend`) |
| `core-frontend` | nginx-unprivileged mit der React-SPA | Klassische Verwaltungsoberfläche des Core unter `/core/` | 8080 (Host: 8091) | `core-net` |

Ohne Produktions-Overlay (`docker-compose.morfira.prod.yml`) binden die beiden Frontends nur an
`127.0.0.1`. Persistente Daten liegen auf benannten Volumes: `pgdata`, `apps_resources`,
`apps_backups`, `core_data`.

### Optionale Overlays

Jedes Overlay ist eine eigene Compose-Datei und wird mit einem Skript unter `scripts/enable-*.sh`
eingeschaltet. Fehlt ein Overlay, arbeitet das Bündel ohne die Fähigkeit weiter und sagt das.

| Overlay-Datei | Dienst | Technik | Aufgabe | Port intern | Netz |
|---|---|---|---|---|---|
| `docker-compose.morfira.tls.yml` | `tls-proxy` | Caddy | HTTPS vor beiden Frontends: `/` → Apps, `/core/*` → Core; schließt die HTTP-Ports der Frontends | Host 80/443 | `apps-net`, `core-net` |
| `docker-compose.morfira.einvoice.yml` | `einvoice-validator` | KoSIT-Validator (Java) | Prüft E-Rechnungen für das Apps-Backend | 8080 | `apps-net` |
| `docker-compose.morfira.embedder.yml` | `embedder` | text-embeddings-inference | Lokale Einbettungen für die Wissensbasis des Core | 80 | `core-net` |
| `docker-compose.morfira.blick.yml` | `blick` | Node.js + Headless-Chromium | Öffnet Seiten im Auftrag des Bau-Assistenten als der Mensch, der ihn gestartet hat | 8090 | `blick-net` (intern) |
| `docker-compose.morfira.diktat.yml` | `transkription` | speaches (Whisper, Sprachausgabe) | Diktat und Vorlesen im Notizbuch | 8000 | `diktat-net` (intern) |

Die Netze `blick-net` und `diktat-net` sind als `internal: true` angelegt: Diese Dienste haben keinen
Weg ins Internet. Die Konfigurationswerte stehen in [`.env.morfira.example`](../.env.morfira.example),
die Einrichtung von HTTPS in [docs/HTTPS.de.md](HTTPS.de.md), lokale Modelle und Einbettungen in
[docs/LOKALES-MODELL.de.md](LOKALES-MODELL.de.md).

## 3. Wie Apps und Core zusammenspielen

Apps und Core sind lose über HTTP gekoppelt. Keines der beiden importiert Code des anderen, und
keines liest das Schema des anderen.

```mermaid
flowchart LR
  Browser -->|":8081 bzw. HTTPS /"| AF[apps-frontend]
  Browser -->|":8091 bzw. HTTPS /core/"| CF[core-frontend]
  AF -->|"/api, /mcp"| AB[apps-backend]
  CF -->|"/core/api, /core/v1"| CB[core-backend]
  AB -->|"/v1 (OpenAI-kompatibel), /v1/morfira/…<br/>Schlüssel mit act_as + X-End-User"| CB
  AB -->|"HTTP-Connectoren der Bestandteile<br/>/api/v1/admin, /api/v1/notes"| CB
  CB -->|"MCP: Agenten rufen Apps-Aktionen"| AB
  AB -->|"POST /solve, Rückruf"| SV[solver]
  AB --> EV[einvoice-validator]
  AB --> BL[blick]
  AB --> TR[transkription]
  CB --> EM[embedder]
  CB --> MOD[(Sprachmodell<br/>lokal oder Cloud)]
  AB --> DB[(PostgreSQL<br/>Schemas app, je App eins, core)]
  CB --> DB
```

### Apps ruft Core als Sprachmodell

Für Apps ist Core zunächst ein OpenAI-kompatibler Anbieter. Im Bündel zeigt die Standard-Verbindung
auf `http://core-backend:8000/v1`; der LLM-Provider `openai-compatible` von Apps spricht diese
Schnittstelle. Statt eines Modellnamens kann Apps auch den Slug eines Core-**Setups** schicken —
dann antwortet Core mit dem Setup (Modell, Prompt, Werkzeuge, Wissen). Weil die Naht nur das
OpenAI-Format ist, lässt sich Apps auch ohne Core gegen einen anderen kompatiblen Anbieter betreiben.

Alle Modellaufrufe von Apps laufen durch eine Fassade (`services/ai/llm-client.ts`). Sie zählt den
Verbrauch, prüft das KI-Kontingent und die Freigabe einer Verbindung für eine App und schützt
personenbezogene Daten bei externen Verbindungen. Ein neuer Weg zum Modell an ihr vorbei ist nicht
vorgesehen.

### Schlüssel und Identität

Core kennt API-Schlüssel mit Bereichen (`admin`, `api`, `act_as`, `mcp`; Liste in
`morfira-core/backend/app/api/auth.py`). Apps spricht Core mit einem **eigenen Schlüssel mit
`act_as`** an. Nur bei einem solchen Schlüssel übernimmt Core die mitgeschickte Identität aus den
Kopfzeilen `X-End-User` und `X-End-User-Groups` — damit gelten in Core die Rechte des Menschen, der
in Apps arbeitet (etwa beim Zugriff auf Dokumente mit Zugriffsliste). Ohne `act_as` ignoriert Core
diese Kopfzeilen. Der Schlüssel wird bei der Installation von `scripts/core-einrichten.sh` angelegt.

Über denselben Weg holt Apps Kennzahlen und Ereignisse des Core ab (`/v1/morfira/usage`,
`/v1/morfira/events`) und startet Agenten des Core (`/v1/morfira/…`). Wer was darf, entscheidet
dabei Apps; Core hält fest, für wen gehandelt wurde.

### Bestandteile: „Core-Verwaltung“ und „Wissen“

Zwei Oberflächen von Morfira sind selbst Apps, gebaut mit Morfira Apps:

- **Core-Verwaltung** — die Verwaltung aller Core-Ressourcen (Modelle, Setups, Agenten,
  Wissensbasis, Schlüssel …), Bündel `morfira-apps/bundles/core-console/`.
- **Wissen** — Notizen, Tagesnotiz, Suche für Anwender, Bündel `morfira-apps/bundles/wissen/`.

Ein **Bündel** ist der JSON-Export einer App: Seiten, Aktionen, Datenmodelle, Connectoren,
Berichte. Diese beiden Bündel liegen im Abbild des Apps-Backends. Beim Start gleicht das Backend
sie ab (`services/werk-abgleich.ts`, eingeschaltet über `BESTANDTEILE_ABGLEICH`): Fehlt die App,
wird sie angelegt; weicht das Bündel vom zuletzt angewandten ab, wird sie an Ort und Stelle
angehoben. Die Core-Schlüssel (`CORE_ADMIN_KEY`, `CORE_API_KEY`) schreibt das Backend als
verschlüsselte Geheimnisse dieser Apps. Die Bestandteile tragen das Merkmal `system_key` und sind vor
Änderungen über die Verwaltung geschützt (`services/bestandteile.ts`).

Die Bestandteile sprechen Core ausschließlich über **HTTP-Connectoren** an — dasselbe Mittel, das
jede andere App für eine fremde REST-API nutzt. Die Connectoren verweisen auf die Schlüssel als
`${secret:db:CORE_ADMIN_KEY}` bzw. `${secret:db:CORE_API_KEY}` und reichen die Identität des
Anwenders weiter. Die Notizen und die Wissensbasis selbst liegen im Schema `core`; die App „Wissen“
ist eine Oberfläche darauf.

### Core ruft Apps: MCP in beide Richtungen

- **Apps als MCP-Server** (`POST /mcp`, Code in `apps/backend/src/mcp/`): Agenten — die des Core
  ebenso wie fremde MCP-Clients — lesen Daten und lösen kuratierte Aktionen aus. Zugänge sind in
  der Tabelle `mcp_client` hinterlegt (Token-Hash, Bereiche, erlaubte Apps).
- **Core als MCP-Server** (`POST /mcp` im Core, von außen `/core/mcp`): stellt aktive Setups als
  Werkzeuge bereit; ab Werk ausgeschaltet (Setting `mcp_server_enabled`).
- **Core als MCP-Client**: Agenten des Core nutzen MCP-Server über Transport-Plugins
  (`plugins/mcp_connectors/`).

### Weitere Wege

| Von → nach | Wie | Bemerkung |
|---|---|---|
| Apps → Solver | `POST /solve` mit Auftrag, Rückruf-Adresse und Einmal-Token; der Solver ruft `http://backend:3001` zurück | Kein Workflow wartet blockierend; ohne Solver nutzt der `solve`-Schritt die In-Prozess-Verfahren |
| Apps → Prüfdienst | `EINVOICE_VALIDATOR_URL` | Leer heißt „nicht geprüft“ |
| Apps → Blick | `BLICK_URL`; Blick erreicht nur das Apps-Frontend | Bricht jede Anfrage an einen anderen Ursprung ab |
| Apps → Transkription | `TRANSKRIPTION_URL` | Ton verlässt das Haus nicht |
| Core → Embedder | `http://embedder:80/v1` | Ohne Overlay andere Embedder-Plugins |

## 4. Datenmodell

**Eine Datenbank, mehrere Schemas.** Alles liegt in einer PostgreSQL-Instanz:

| Schema | Eigentümer | Inhalt |
|---|---|---|
| `app` | `app_owner` | Konfiguration aller Apps (JSONB), Benutzer- und Rollenzuordnung, Audit, Läufe, Geheimnisse, Connectoren, KI-Verbindungen |
| `<db_schema>` je App | `app_owner` | Die fachlichen Daten einer App: eine Tabelle je Collection, dazu gespeicherte Abfragen als Views |
| `core` | `core_owner` | Settings, Plugins, Modelle, Setups, Agenten, Genehmigungen, Wissensbasis (Dokumente, Abschnitte mit Vektoren, Notizen), Audit |

**Apps: JSON-first.** Die Konfiguration einer App (Seiten, Elemente, Aktionen, Workflows, Berichte)
steht in JSONB-Spalten; relationale Spalten gibt es nur für Indizes, Fremdschlüssel und
Zugriffskontrolle. Welche Eigenschaften ein Element-Typ hat, beschreibt die Tabelle `config_schema`;
der Editor baut seine Formulare daraus. Für Tabellennamen gilt eine Hierarchie: Jede untergeordnete
Tabelle heißt `<parent>_<child>`, ausgehend von der Wurzel `application` (etwa
`application_page_element`). Jeder Fremdschlüssel auf `application(id)` löscht mit der App
(`ON DELETE CASCADE`); Ausnahme sind Protokolle, die ihre App überleben sollen (`SET NULL`). Die
kommentierte Tabellenkarte steht in [morfira-apps/docs/STRUKTUR.de.md](../morfira-apps/docs/STRUKTUR.de.md).

**Je App ein Schema.** Beim Anlegen bekommt eine App ein eigenes Schema (`application.db_schema`).
Das Backend legt es über `services/app-schema.ts` als `app_owner` an, die Tabellen der Collections
folgen der Schema-Beschreibung (`application_record_schema`). Darf eine App ein fremdes App-Schema
lesen oder schreiben, ist das eine ausdrückliche Freigabe (`application_schema_grant`).

**Core.** Das Schema `core` folgt den SQLAlchemy-Modellen in `backend/app/db/models.py`. Die Vektoren
der Wissensbasis liegen mit pgvector in der Tabelle `chunks`. Laufzeit-Einstellungen stehen in der
Tabelle `settings`, nicht in der Umgebung. Versionierte Entitäten halten ihre früheren Fassungen in
`config_versions`.

**Rollen.** Kein Dienst meldet sich als Superuser an. Alle Rollen und Rechte stehen in einer
idempotenten Datei, [`scripts/db/rollen.sql`](../scripts/db/rollen.sql):

| Rolle | Wer | Darf |
|---|---|---|
| `app_owner` / `core_owner` | Migrations-Dienste, Anlegen von App-Schemas | Struktur ändern |
| `app_rt` / `core_rt` | Laufende Backends | Daten lesen und schreiben, keine Struktur |
| `<db_schema>__lesen` / `__schreiben` | Von Anwendern verfasstes SQL einer App | Nur das Schema der eigenen App (und freigegebene) |
| `app_reader` | Verfasstes SQL ohne App-Bezug | Lesen ohne Geheimnis-Tabellen |
| `morfira_backup` | Sicherung | Beide Schemas lesen |
| `morfira_monitor` | Betriebsüberwachung | Laufende Abfragen sehen, ohne Werte |

**Migrationen.**

| | Apps | Core |
|---|---|---|
| Ort | `morfira-apps/db/migrations/NNN_<name>.sql` | `morfira-core/backend/alembic/versions/` |
| Werkzeug | `db/migrate.ts` (`pnpm db:migrate`) | Alembic (`uv run alembic upgrade head`) |
| Im Bündel | Einmal-Dienst `apps-migrate` als `app_owner` | Einmal-Dienst `core-migrate` als `core_owner` |

Für beide gilt: Migrationen laufen nur vorwärts. Eine angewandte Migration wird nie geändert; jede
Änderung ist eine neue Datei mit der nächsthöheren Nummer. Die Backends starten erst, wenn ihr
Migrations-Dienst erfolgreich beendet ist.

## 5. Erweiterungspunkte

**Grundregel: Eine neue Fähigkeit ist ein Registry-Eintrag, nie ein Sonderfall im Kern.** Die
Engines und Renderer dispatchen ausschließlich über Registries. Ein `switch (x.type)` oder eine
`if (x.type === …)`-Kette in einem Engine-Kern, ein zweiter fest verdrahteter Anbieter neben einer
vorhandenen Registry oder ein Sonderfall für eine bestimmte App gelten als Fehler. Für die Kerne der
Aktions- und Workflow-Engine prüft das ein Test (`apps/backend/src/__tests__/engine-dispatch.test.ts`).

### Morfira Apps

Pfade relativ zu `morfira-apps/`. Welche Typen es jeweils schon gibt, zeigt die Registry selbst.

| Erweiterungspunkt | Registrierung | Wo |
|---|---|---|
| Element-Typ einer Seite | `registerElement` + `config_schema`-Zeilen per Migration | `apps/frontend/src/features/elements/registry.ts`; Komponente unter `features/elements/<typ>/` |
| Element-Typ ohne Neustart | Daten in `element_type_manifest` | Tabelle im Schema `app` |
| Aktions-Schritt | `registerStep` | `apps/backend/src/services/actions/registry.ts`, Handler in `steps-*.ts`; Schema in `packages/zod-schemas/src/action.ts`; Formular in `apps/frontend/src/features/admin/action-step-fields/index.ts` |
| Aktions-Schritt ohne Code | Makro in `action_step_type_manifest` | Tabelle im Schema `app` |
| Workflow-Schritt | `registerWorkflowStep` | `apps/backend/src/services/workflows/registry.ts`, Handler in `steps.ts`; Schema in `packages/zod-schemas/src/workflow.ts`; Formular in `features/admin/workflow-step-fields/index.ts` |
| Berichts-Block | je ein Eintrag für Editor und PDF-Renderer | `apps/frontend/src/features/admin/report-block-fields/index.ts` und `packages/report-renderer/src/blocks/index.ts`; Schema in `packages/zod-schemas/src/report.ts` |
| Datenquellen-Typ eines Elements | `registerDataSourceType` | `apps/backend/src/services/data-sources/registry.ts` |
| Datenbank-Treiber für Connectoren | `registerDriver` | `apps/backend/src/services/connectors/registry.ts`, Treiber in `connectors/drivers/` |
| LLM-Provider | `registerLlmProvider` | `apps/backend/src/services/ai/providers/registry.ts` |
| Geheimnis-Quelle | `registerSecretProvider` | `apps/backend/src/services/secrets/registry.ts` |
| Anmelde-Provider | `registerAuthProvider` | `apps/backend/src/services/auth/registry.ts` |
| Dateiformat für den Import | `registerFileParser` | `apps/backend/src/services/file-parsers/registry.ts` |
| Feldtyp einer Collection | `registerRecordFieldType` | `apps/backend/src/services/records/field-types/registry.ts`; Union in `packages/zod-schemas/src/record.ts` |
| Ablage für Dateien | `registerStorageProvider` | `apps/backend/src/services/storage/registry.ts` |
| Dokument-Eingangskanal | `registerIntakeProvider` | `apps/backend/src/services/intake/registry.ts` |
| Formel-Funktion der Tabellenkalkulation | `registerFormulaFunction` | `packages/builder-shared/src/formel.ts` |
| Standard-Aktion des Tabellen-Elements | `registerBuiltinTableAction` | `apps/frontend/src/features/elements/table/builtin-actions.ts` |
| Aufbewahrungs-Aktion | `registerRetentionAction` | `apps/backend/src/services/retention/actions.ts` |
| Icon-Set | `registerIconSet` | `apps/frontend/src/features/icons/registry.ts` |
| Optimierungsverfahren | `registerSolverEngine` | `apps/backend/src/services/solver/registry.ts` |
| Betriebs-Prüfung | `registerBetriebsCheck` | `apps/backend/src/services/betriebs-check/register.ts` |
| Skill-Seam (Fähigkeits-Bündel) | `registerSkillSeam` | `apps/backend/src/services/skills/seam-registry.ts` |
| Build-Zeit-Plugin | Umgebungsvariable `BACKEND_PLUGINS`, Modul mit `register(api)` | Loader `apps/backend/src/services/plugins/loader.ts`; Beispiel [examples/build-time-plugin](../morfira-apps/examples/build-time-plugin/README.de.md) |

Nicht jede Funktion namens `register…` ist ein Erweiterungspunkt. Die Werkzeug-Registrierungen des
MCP-Servers (`registerReadTools`, `registerActionTools` …), die Anmeldung der Berichtsschrift und die
Leser des Diagnose-Fensters hängen an genau einer Stelle und sind keine Stelle für neue
Anwendungsfälle.

**Fremder Code hat vier Stufen.** Je mehr Vertrauen ein Weg verlangt, desto später greift man zu ihm:

| Weg | Grenze | Neustart nötig |
|---|---|---|
| Deklarativ (Manifeste, Makros, Connector-Vorlagen) | Keine Code-Ausführung | nein |
| WASM-Transform, JS-Transform | Sandbox mit Grenzen | nein |
| Out-of-Process-Dienst (`remote_call`-Schritt, `remote`-Treiber) | Prozess- und Netzgrenze | nur der fremde Dienst — Beispiel [examples/plugin-service](../morfira-apps/examples/plugin-service/README.de.md) |
| Build-Zeit-Plugin | Keine — läuft im Backend-Prozess | ja |

Importierte App-Bündel kommen mit allem, was über Code oder Zugangsdaten nach außen wirken kann
(JS-Funktionen, Connectoren mit Freigabe ins Hausnetz oder Verweis auf fremde Geheimnisse),
**inaktiv** an. Ein Mensch prüft und schaltet sie ein (`services/import-vertrauen.ts`).

### Morfira Core

**Alles ist ein Plugin.** Auch die mitgelieferten Fähigkeiten laufen über den Plugin-Kernel. Die
Verträge stehen in `morfira-core/backend/app/pluginkernel/contracts.py`; der Kern löst Plugins nur
über die Registry auf. Die mitgelieferten Plugins liegen je in einem Ordner unter
`morfira-core/plugins/`.

| Vertrag | Methoden (Kern) | Referenz-Plugin |
|---|---|---|
| `ToolPlugin` | `spec()`, `run(args, ctx)` | `plugins/http_request_tool/` |
| `ParserPlugin` | `supports(…)`, `parse(…)` | `plugins/plaintext_parser/` |
| `LlmProviderPlugin` | `complete(…)`, `stream(…)` | `plugins/litellm_provider/` |
| `EmbedderPlugin` | `embed(texts, options)` | `plugins/litellm_embeddings/` |
| `DataSourcePlugin` | `discover(config)`, `fetch(item, config)` | `plugins/filesystem_scan/` |
| `McpConnectorPlugin` | `list_tools(…)`, `call_tool(…)`; Name `mcp_<transport>` | `plugins/mcp_connectors/` |
| `NotifierPlugin` | `send(event, payload, channel_config)` | `plugins/notifiers/` |
| `EventHandlerPlugin` | `handle(event, payload)` | — |
| `AuthProviderPlugin` | Kopfzeilen-basierte Anmeldung | — |

Ein neues Plugin entsteht in drei Schritten:

1. Paket `plugins/<name>/` mit einer Klasse, die einen Vertrag erfüllt, und einem `plugin.json` als
   Manifest.
2. Registrieren: mitgelieferte Plugins über `PLUGIN_SEED` in `backend/app/db/seed_data.py`, eigene
   über `POST /api/v1/admin/plugins`. Aktivieren und Konfigurieren wirkt ohne Neustart, geänderter
   Code braucht einen.
3. Konfigurieren: statische Werte im `config`-JSON des Registry-Eintrags, Laufzeitwerte über
   `ctx.settings` (neue Schlüssel in `SETTINGS_SEED`).

Plugins bekommen Ressourcen nur über den übergebenen Kontext und importieren aus dem Kern nur
`contracts.py`. Ein statischer Scan (`backend/app/pluginkernel/security_scan.py`) meldet bei jeder
Registrierung Verstöße und riskante Aufrufe.

Neben den Plugin-Verträgen gibt es interne Registries mit derselben Regel:

| Registry | Funktion | Datei |
|---|---|---|
| Betriebsmodi eines Setups | `register_execution_mode` | `backend/app/gateway/execution.py` (Built-ins in `execution_modes.py`) |
| Aktionen von Event-Regeln | `register_event_action` | `backend/app/autonomy/events.py` |
| Verarbeitungsregeln beim Einlesen | `register_rule_action` | `backend/app/knowledge/rules.py` |
| Variablen in Prompt-Vorlagen | `register_template_variable` | `backend/app/prompts/engine.py` |
| Bewerter der Evaluation | `register_evaluator` | `backend/app/eval/evaluators.py` |
| Ablage für Notiz-Anhänge | `register_attachment_store` | `backend/app/knowledge/attachment_store.py` |

Die Verwaltungsoberflächen für Plugins, Setups und Modi werden aus deren JSON-Schema erzeugt. Eine
neue Fähigkeit im Backend braucht darum keine eigene Seite im Frontend.

## 6. Sicherheitsrelevante Bauform

Dieser Abschnitt nennt die tragenden Entscheidungen. Wie man eine Lücke meldet und was als
unterstützt gilt, steht in [SECURITY.de.md](../SECURITY.de.md).

- **Rechte in Apps.** Instanz-Admins verwalten die Instanz; innerhalb einer App gibt es die Stufen
  `viewer`, `editor` und `admin`. Wer keine Rolle in einer App hat, kommt nicht hinein, auch nicht
  lesend. Jede Rollen-Entscheidung läuft durch eine Funktion (`apps/backend/src/middleware/rbac.ts`).
  Rechte-Flags werden je Anfrage beim Anmelde-Provider nachgefragt, nicht aus dem Token übernommen.
- **Rechte in Core.** Core kennt nur Schlüssel mit Bereichen. Jede Anfrage beginnt im
  restriktiven Zustand (anonym, nur öffentliche Dokumente); erst `admin` oder `act_as` mit
  Identität weiten ihn.
- **Freigaben.** Werkzeuge des Core tragen eine Kategorie (`read`, `internal_write`,
  `external_write`). Extern schreibende Aufrufe eines Agenten erzeugen eine Genehmigungsanfrage
  und werden erst nach Freigabe ausgeführt (`backend/app/autonomy/approvals.py`) — auch über MCP;
  ein MCP-Werkzeug ohne Angabe gilt als schreibend. Eine Freigabe-Regel kann vorab freigeben (ein
  Agent, ein Werkzeug, eine verantwortliche Person, Tageslimit). In Apps ist die Freigabe
  abgestuft: Die Risikostufe einer Aktion folgt aus ihren Schritten. Löschen und Außenwirkung
  verlangen von KI-Läufen einen Bestätigungscode, den der Mensch selbst schreibt; einfache Aktionen
  laufen sofort und lassen sich je Lauf zurücknehmen. Workflows haben einen Freigabe-Schritt, und
  der Editor meldet schreibende Schritte ohne vorgelagerte Freigabe. Grenzen: `SECURITY.de.md`.
- **Adressen prüfen.** Jeder ausgehende HTTP-Aufruf des Apps-Backends geht über
  `services/http-fetch.ts`: Ziele im Hausnetz sind gesperrt, sofern ein Connector sie nicht
  ausdrücklich erlaubt, und jede Weiterleitung wird erneut geprüft. Core prüft HTTP-Werkzeuge und
  Web-Quellen ebenso.
- **SQL nur lesend.** Verfasstes SQL gegen Connectoren und Datenquellen läuft in einer
  Nur-Lese-Transaktion und als eigene Datenbankrolle. Eine Abfrage, die der Server ausführt, kommt
  aus der gespeicherten Konfiguration, nie aus der Anfrage.
- **Geheimnisse.** Gespeichert wird nur ein Verweis (`secret_ref`, in Konfiguration
  `${secret:db:NAME}` oder `${secret:env:NAME}`). Apps verschlüsselt Werte mit AES-256-GCM
  (`SECRETS_KEY`), Core mit Fernet (`ENCRYPTION_KEY`). Ein `env:`-Verweis liest nur freigegebene
  Variablen, nie die Kernschlüssel der Instanz. Adressen und Fehlermeldungen werden getilgt, bevor
  sie in Protokolle oder Antworten gelangen.
- **Personenbezogene Daten und KI.** Verbindungen werden als lokal oder extern eingestuft. Bei
  externen Modellen verlassen erkannte Werte das Haus nur als Platzhalter. Die Erkennung ist
  deterministisch und folgt den gemeinsamen Testfällen in `shared/pii/`.
- **Sandbox.** Code aus Apps (JS-Transforms) läuft in einer QuickJS-Sandbox. Das
  `code_interpreter`-Plugin des Core ist ab Werk aus und läuft, wenn eingeschaltet, in einem
  gehärteten Subprozess.
- **Bündel-Härtung.** Jeder Dienst läuft mit `no-new-privileges` und Prozessgrenze; Dienste ohne
  root zusätzlich ohne Capabilities. Fremde Abbilder sind auf Version und Digest festgelegt. Die
  Datenbank hat keinen veröffentlichten Port.

## 7. Konventionen für Beitragende

Die Regeln unten sind meist durch Tests, Lint-Regeln oder CI-Schritte abgesichert. Ein roter Test
mit Namen wie `*-coverage.test.ts` oder `*-consistency.test.ts` ist in der Regel ein solcher Wächter
und erklärt in seinem Kopfkommentar, was er schützt.

### Für das ganze Repository

- **Ein Repository, eine CI.** Workflows liegen nur unter `.github/workflows/` an der Wurzel. Kein
  Teilprojekt bekommt ein eigenes `.github/`.
- **Keine Querimporte.** Apps und Core teilen keinen Code. Was beide gleich verstehen müssen, steht
  als Testfälle in `shared/`.
- **Migrationen nur vorwärts** (siehe Abschnitt 4).
- **Lizenzen.** Nur Abhängigkeiten mit freizügiger Lizenz (MIT, ISC, BSD, Apache-2.0); keine GPL,
  AGPL, BSL, SSPL oder Commons Clause. Für Apps wird jede Prüfung in
  [morfira-apps/docs/LICENSES.de.md](../morfira-apps/docs/LICENSES.de.md) festgehalten.
- **Sprache.** Bezeichner und Kommentare im Code englisch; Oberflächentexte in Deutsch und Englisch über i18n;
  öffentliche Dokumentation als Sprachpaar (`X.de.md` ist die Quelle, `X.md` die englische Fassung).
- **Tests gehören zum Feature.** Sicherheitsrelevante Pfade (Anmeldung, Adressprüfung, SQL-Grenzen)
  haben Pflicht-Tests.

### Morfira Apps

- **Tests neben dem Code** in `__tests__/` des jeweiligen Pakets (Vitest). Backend-Tests nutzen
  `createApp()` aus `app.ts` mit Supertest — `createApp()` ruft nie `listen()` auf. Tests, die eine
  echte Datenbank brauchen, heißen `*-pg.test.ts` und laufen mit `pnpm test:pg`.
- **Oberflächentexte über i18n.** Kein deutsches Textliteral in Komponenten: `t('key')` mit Eintrag
  in `apps/frontend/src/locales/de.json` **und** `en.json`.
- **Imports.** ESM-Importe immer mit `.js`-Endung. Paketübergreifend nur über die Workspace-Namen
  `@morfira/*`, nie relativ in ein anderes Paket. Die Laufzeit (`page-viewer`) importiert nie aus dem
  Editor (`page-editor`).
- **TypeScript.** Kein `any`, keine Enums; Typen werden aus den Zod-Schemas in
  `packages/zod-schemas` abgeleitet.
- **Backend.** Fehler nur als `AppError` mit einem Code aus `middleware/error-codes.ts`; Erfolg als
  `{ data }`. Keine Geschäftslogik in Routen, nur in `services/`. SQL nur parametrisiert.
  Umgebungswerte über `config.ts`, Geheimnisse über `resolveSecret`. Protokolle über den Logger,
  kein `console.log`. Jeder API-Pfad beginnt mit `/api`.
- **Frontend.** Neue Oberfläche unter `features/<bereich>/`. Gestaltung nur mit Tailwind, Dark Mode
  vollständig ([morfira-apps/docs/DARK-MODE.de.md](../morfira-apps/docs/DARK-MODE.de.md)). Sicherheitsabfragen
  über `useConfirm()`, nie `window.confirm`. Daten über `lib/api-client.ts`, nie mit rohem `fetch()`.
- **Hilfe je Bauteil.** Jeder Typ der Editoren hat eine Hilfe unter `morfira-apps/docs/help/`. Sie
  wird aus `db/help-content/` und `config_schema` erzeugt; man ändert die Quelle, nicht die `.md`.
- **Neue App-gebundene Tabelle** bekommt einen Fremdschlüssel mit `ON DELETE CASCADE` und folgt der
  Namenshierarchie.

### Morfira Core

- **Plugin zuerst.** Neue Fähigkeit = neues Plugin gegen einen bestehenden Vertrag. Den Kern fasst
  man nur an, wenn ein neuer Vertragstyp nötig ist.
- **Zweistufige Konfiguration.** In die Umgebung (`backend/app/core/config.py`) gehört nur, was vor
  der Datenbankverbindung gebraucht wird. Alles andere ist ein Eintrag in der Tabelle `settings`
  (registriert in `SETTINGS_SEED`). `os.environ` wird nur in `core/config.py` gelesen.
- **Async durchgängig**, kein blockierender Code in der Event-Schleife.
- **Fehler** nur als `ApiError`; keine Datenbankzugriffe in Routern (Ruff bannt `sqlalchemy` unter
  `app/api/routes/`).
- **Tests** mit pytest; die Suite läuft auf SQLite im Speicher. SQL, das nur PostgreSQL kann
  (Volltext, Trigramm, pgvector), bekommt ein eigenes Testmodul gegen `TEST_POSTGRES_URL`.
- **Frontend** nur aus den Bausteinen in `frontend/src/features/ui/` und den Theme-Tokens; HTTP nur
  über `frontend/src/lib/api.ts`.

### Betrieb und Compose

- Jeder Dauer-Dienst trägt `restart: unless-stopped`, Einmal-Dienste `restart: "no"`.
- Was ein Dienst auf die Platte schreibt, liegt auf einem benannten Volume und damit in der Sicherung.
- Ein neuer Dauer-Dienst gehört in die feste `NO_PROXY`-Liste im Basis-Compose.
- Skripte lesen die `.env` über `scripts/lib/env-file.sh`, nie per `source`.
- Diese Regeln prüfen `scripts/check-compose-*.sh` und `scripts/__tests__/` im CI-Job `bundle`.

### Quality-Gates vor einem Pull Request

```bash
# Apps (aus morfira-apps/)
pnpm check:imports && pnpm build && pnpm typecheck && pnpm lint && pnpm test

# Core-Backend (aus morfira-core/backend/)
uv run ruff check . ../plugins && uv run ruff format --check . ../plugins && uv run mypy app && uv run pytest

# Core-Frontend (aus morfira-core/frontend/)
npm run lint && npm run test && npm run build

# Solver (aus morfira-solver/)
uv run ruff check app tests && uv run ruff format --check app tests && uv run mypy app && uv run pytest
```

Die CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) fährt dieselben Ketten und nur
die der Teilprojekte, die ein Pull Request berührt. Ablauf und Grundregeln:
[CONTRIBUTING.de.md](../CONTRIBUTING.de.md).

## 8. Wo was liegt

### Wurzel

```
.
├── morfira-apps/                 No-Code-Plattform (siehe unten)
├── morfira-core/                 KI-Plattform (siehe unten)
├── morfira-solver/               Optimierungsdienst: app/ (FastAPI, Runner), tests/
├── morfira-einvoice-validator/   Dockerfile des E-Rechnungs-Prüfdienstes
├── shared/pii/                   Gemeinsame Testfälle von Apps und Core
├── caddy/Caddyfile               TLS-Proxy des HTTPS-Overlays
├── scripts/                      bootstrap, install, backup, restore, upgrade, enable-*; db/rollen.sql; lib/; __tests__/
├── validation/                   Ende-zu-Ende-Prüfungen gegen ein laufendes Bündel
├── docs/                         Betrieb und Einrichtung (HTTPS, Sicherung, Modelle, Connectoren …)
├── docker-compose.morfira.yml    Basis-Bündel; *.prod/tls/einvoice/embedder/blick/diktat.yml als Overlays
└── .env.morfira.example          Vorlage der Konfiguration
```

### `morfira-apps/`

```
apps/
├── backend/src/       app.ts (Express-Fabrik, Middleware, Router) · config.ts (Umgebung) · index.ts (Start)
│                      middleware/ · routes/ · services/ (eine Domäne je Ordner) · mcp/ (MCP-Server) · db/
├── frontend/src/      main.tsx · router.tsx · lib/ (api-client …) · stores/ · locales/ (de, en)
│                      features/ (elements, page-viewer, page-editor, admin, builder-shell, shell, …)
└── blick/             Dienst „Blick“ (Headless-Browser)
packages/
├── types/             Gemeinsame TypeScript-Typen
├── zod-schemas/       Zod-Schemas aller Datenmodelle — Quelle der Typen
├── token-resolver/    Auflösung von ${…}-Tokens, im Backend und im Browser
├── builder-shared/    Pure Helfer für Editor und Backend (Prüfungen, Formeln, Erscheinungsbild …)
└── report-renderer/   PDF-Berichte mit @react-pdf, im Backend und im Browser
bundles/               core-console/ und wissen/ — die Bündel der Bestandteile
db/                    migrations/ · migrate.ts · help-content/ (Quellen der Hilfe) · seed.sql
docs/                  STRUKTUR.md (Datei- und Tabellenkarte) · help/ · LICENSES.md · DARK-MODE.md
examples/              build-time-plugin/ · plugin-service/
e2e/                   Playwright-Smoke-Tests gegen den laufenden Dev-Stack
pruefstand/            Prüfstand für den Bau-Assistenten (Fälle, Daten, Bündel)
scripts/               Hilfsskripte (Postgres-Tests, Import-Prüfung, MCP-Probe …)
```

Die Datei-für-Datei-Karte von Backend und Frontend steht in
[morfira-apps/docs/STRUKTUR.de.md](../morfira-apps/docs/STRUKTUR.de.md), die Konfiguration für den
Betrieb ohne Bündel in [morfira-apps/DEPLOYMENT.de.md](../morfira-apps/DEPLOYMENT.de.md).

### `morfira-core/`

```
backend/
├── app/
│   ├── main.py         FastAPI-App, Router-Verdrahtung
│   ├── core/           Umgebung (config.py), Anmeldung, Protokoll, Verschlüsselung
│   ├── api/            auth.py, Middleware, routes/ (Gateway /v1, Verwaltung /api/v1/admin, Setups /api/v1/x, /mcp)
│   ├── db/             SQLAlchemy-Modelle, Services, seed_data.py (Settings und Plugins ab Werk)
│   ├── pluginkernel/   Verträge, Loader, Registry, Sicherheits-Scan
│   ├── llm/            Modell-Registry, LLM-Factory
│   ├── gateway/        OpenAI-kompatible Schicht, Setups, Betriebsmodi, Guardrails, PII-Erkennung
│   ├── knowledge/      Collections, Einlesen, Einbettung, Suche, Notizen, Vault-Austausch
│   ├── agents/         Agenten-Registry und -Ausführung, Gedächtnis
│   ├── tools/          ToolBinder, Werkzeug-Schleife, MCP-Anbindung
│   ├── autonomy/       Nachrichten, Aufgaben, Genehmigungen, Events, Heartbeats
│   ├── prompts/        Vorlagen-Engine
│   ├── eval/           Evaluation von Setups und Agenten
│   ├── maintenance/    Aufräum-Jobs
│   └── tracing/        Span-Tracing
├── alembic/versions/   Migrationen des Schemas core
└── tests/
frontend/src/           features/ (je Bereich ein Ordner, ui/ = Bausteine) · lib/ (api.ts, types.ts)
plugins/                Ein Ordner je Plugin (Werkzeuge, Parser, Datenquellen, Embedder, Provider, MCP, Notifier)
docs/                   BETRIEBSHANDBUCH.md · PERFORMANCE_TUNING.md · openapi.json …
```

Betrieb des Core: [morfira-core/docs/BETRIEBSHANDBUCH.de.md](../morfira-core/docs/BETRIEBSHANDBUCH.de.md).

## Weiterlesen

- Installation und Start: [README.de.md](../README.de.md)
- Sicherung, Wiederherstellung, Upgrade: [docs/BACKUP-UPGRADE.de.md](BACKUP-UPGRADE.de.md)
- Schlüsselwechsel: [docs/SECRETS-ROTATION.de.md](SECRETS-ROTATION.de.md)
- Lokale Modelle und Einbettung: [docs/LOKALES-MODELL.de.md](LOKALES-MODELL.de.md)
- Lokal oder Cloud je Anwendungsfall: [docs/ABGESTUFTE-SOUVERAENITAET.de.md](ABGESTUFTE-SOUVERAENITAET.de.md)
- REST-Connectoren aus Vorlagen: [docs/CONNECTOR-VORLAGEN.de.md](CONNECTOR-VORLAGEN.de.md)
