<!-- translated from ARCHITEKTUR.de.md, sha256:3fdecc23ff08 -->
**English** · [Deutsch](ARCHITEKTUR.de.md)

# Morfira architecture

This overview is aimed at developers who are seeing the repository for the first time. It describes the
building blocks, the data flows between them, the boundaries, and the places where you extend Morfira. The code
is always authoritative: where this overview and the code disagree, the code wins.

## 1. What Morfira is

Morfira is a self-hosted platform made of two products that ship as **one bundle**. **Morfira Apps** is a
no-code platform: the pages, elements, actions, workflows, reports and data models of an app are stored as JSON
in PostgreSQL and built in a visual editor. **Morfira Core** is an AI platform: an OpenAI-compatible gateway,
composable “setups” (model, prompts, tools, knowledge), a knowledge base with vector search, and an agent system
that requires approval for write actions. Apps uses Core as its AI backend; both run in the operator's own
premises, one instance per organization (single-tenant). Data and AI calls leave the environment only if an admin
explicitly sets that up — for example a connection to a cloud model. What goes out by default is listed in the
[README](../README.md).

## 2. Subprojects and services

### Subprojects in the repository

| Directory | Technology | Purpose |
|---|---|---|
| `morfira-apps/` | TypeScript; React 19 + Vite, Node.js 22 + Express; pnpm workspace with Turborepo | No-code platform: editor, runtime, action and workflow engine, connectors, reports, MCP server |
| `morfira-core/` | Python 3.12; FastAPI, SQLAlchemy 2 (async), Alembic, uv; frontend React + Vite | AI platform: gateway, setups, knowledge base (pgvector), agents, approvals, plugins |
| `morfira-solver/` | Python 3.12; FastAPI, HiGHS (MILP), OR-Tools (CP-SAT) | Exact optimization methods as a separate service — see the [solver README](../morfira-solver/README.md) |
| `morfira-einvoice-validator/` | Dockerfile around the KoSIT validator (Java) | Validation service for e-invoices (XRechnung, EN 16931) |
| `shared/` | JSON test cases | What Apps and Core must understand in the same way, today the PII detection and the “local/external” classification of an address — see [shared/pii/README.md](../shared/pii/README.md) |
| `scripts/` | Bash | Installation, backup, upgrade, enabling overlays, Compose checks |
| `validation/` | Node.js, Playwright | End-to-end checks against a running bundle — see [validation/README.md](../validation/README.md) |

### Services of the bundle (`docker-compose.morfira.yml`)

| Service | Technology | Purpose | Internal port | Network |
|---|---|---|---|---|
| `db` | PostgreSQL 16 + pgvector | One database for everything, separate schemas | 5432 | `apps-net`, `core-net` |
| `apps-migrate` | Node.js (one-off service) | Applies the SQL migrations of Apps, then exits | — | `apps-net` |
| `apps-backend` | Node.js + Express | API, engines, MCP server of Apps | 3001 | `apps-net` (alias `backend`), `core-net` |
| `apps-frontend` | nginx with the React SPA | User interface of Apps; forwards `/api/`, `/mcp` and `/.well-known/` to the backend | 80 (host: 8081) | `apps-net` |
| `solver` | Python + FastAPI | MILP and CP-SAT; no published port, optional | 8100 | `apps-net` |
| `core-migrate` | Python (one-off service) | `alembic upgrade head` for the `core` schema | — | `core-net` |
| `core-data-init` | One-off service without network | Hands the `core_data` volume over to the Core user | — | none |
| `core-backend` | Python + FastAPI | Gateway, administration API, knowledge, agents, MCP server of Core | 8000 | `core-net` (alias `backend`) |
| `core-frontend` | nginx-unprivileged with the React SPA | Classic administration interface of Core under `/core/` | 8080 (host: 8091) | `core-net` |

Without the production overlay (`docker-compose.morfira.prod.yml`), the two frontends bind only to `127.0.0.1`.
Persistent data lives on named volumes: `pgdata`, `apps_resources`, `apps_backups`, `core_data`.

### Optional overlays

Each overlay is its own Compose file and is switched on with a script under `scripts/enable-*.sh`. If an overlay
is missing, the bundle keeps working without the capability and says so.

| Overlay file | Service | Technology | Purpose | Internal port | Network |
|---|---|---|---|---|---|
| `docker-compose.morfira.tls.yml` | `tls-proxy` | Caddy | HTTPS in front of both frontends: `/` → Apps, `/core/*` → Core; closes the HTTP ports of the frontends | Host 80/443 | `apps-net`, `core-net` |
| `docker-compose.morfira.einvoice.yml` | `einvoice-validator` | KoSIT validator (Java) | Validates e-invoices for the Apps backend | 8080 | `apps-net` |
| `docker-compose.morfira.embedder.yml` | `embedder` | text-embeddings-inference | Local embeddings for the knowledge base of Core | 80 | `core-net` |
| `docker-compose.morfira.blick.yml` | `blick` | Node.js + headless Chromium | Opens pages on behalf of the build assistant as the person who started it | 8090 | `blick-net` (internal) |
| `docker-compose.morfira.diktat.yml` | `transkription` | speaches (Whisper, speech output) | Dictation and read aloud in the notebook | 8000 | `diktat-net` (internal) |

The networks `blick-net` and `diktat-net` are created as `internal: true`: these services have no route to the
internet. The configuration values are in [`.env.morfira.example`](../.env.morfira.example), the setup of HTTPS
in [docs/HTTPS.md](HTTPS.md), local models and embeddings in
[docs/LOKALES-MODELL.md](LOKALES-MODELL.md).

## 3. How Apps and Core work together

Apps and Core are loosely coupled over HTTP. Neither imports code from the other, and neither reads the other's
schema.

```mermaid
flowchart LR
  Browser -->|":8081 or HTTPS /"| AF[apps-frontend]
  Browser -->|":8091 or HTTPS /core/"| CF[core-frontend]
  AF -->|"/api, /mcp"| AB[apps-backend]
  CF -->|"/core/api, /core/v1"| CB[core-backend]
  AB -->|"/v1 (OpenAI-compatible), /v1/morfira/…<br/>key with act_as + X-End-User"| CB
  AB -->|"HTTP connectors of the built-in parts<br/>/api/v1/admin, /api/v1/notes"| CB
  CB -->|"MCP: agents call Apps actions"| AB
  AB -->|"POST /solve, callback"| SV[solver]
  AB --> EV[einvoice-validator]
  AB --> BL[blick]
  AB --> TR[transkription]
  CB --> EM[embedder]
  CB --> MOD[(Language model<br/>local or cloud)]
  AB --> DB[(PostgreSQL<br/>schemas app, one per app, core)]
  CB --> DB
```

### Apps calls Core as a language model

For Apps, Core is first of all an OpenAI-compatible provider. In the bundle, the default connection points to
`http://core-backend:8000/v1`; the `openai-compatible` LLM provider of Apps speaks this interface. Instead of a
model name, Apps can also send the slug of a Core **setup** — Core then answers with the setup (model, prompt,
tools, knowledge). Because the seam is only the OpenAI format, Apps can also be run without Core against another
compatible provider.

All model calls from Apps go through a facade (`services/ai/llm-client.ts`). It counts usage, checks the AI
quota and the release of a connection for an app, and protects personal data on external connections. A new path
to the model that bypasses it is not intended.

### Keys and identity

Core knows API keys with scopes (`admin`, `api`, `act_as`, `mcp`; list in
`morfira-core/backend/app/api/auth.py`). Apps addresses Core with **its own key with `act_as`**. Only with such
a key does Core accept the identity sent along in the headers `X-End-User` and `X-End-User-Groups` — so the
permissions of the person working in Apps apply in Core (for example when accessing documents with an access
list). Without `act_as`, Core ignores these headers. The key is created at installation by
`scripts/core-einrichten.sh`.

Over the same path, Apps fetches Core's metrics and events (`/v1/morfira/usage`, `/v1/morfira/events`) and
starts Core agents (`/v1/morfira/…`). Apps decides who may do what; Core records on whose behalf it acted.

### Built-in parts: “Core administration” and “Knowledge”

Two interfaces of Morfira are themselves apps, built with Morfira Apps:

- **Core administration** — the administration of all Core resources (models, setups, agents, knowledge base,
  keys …), bundle `morfira-apps/bundles/core-console/`.
- **Knowledge** — notes, daily note, search for users, bundle `morfira-apps/bundles/wissen/`.

A **bundle** is the JSON export of an app: pages, actions, data models, connectors, reports. These two bundles
live in the image of the Apps backend. At startup the backend reconciles them (`services/werk-abgleich.ts`,
switched on via `BESTANDTEILE_ABGLEICH`): if the app is missing, it is created; if the bundle differs from the
one applied last, the app is upgraded in place. The backend writes the Core keys (`CORE_ADMIN_KEY`,
`CORE_API_KEY`) as encrypted secrets of these apps. The built-in parts carry the marker `system_key` and are
protected against changes through the administration (`services/bestandteile.ts`).

The built-in parts talk to Core exclusively through **HTTP connectors** — the same means that every other app
uses for a third-party REST API. The connectors refer to the keys as `${secret:db:CORE_ADMIN_KEY}` and
`${secret:db:CORE_API_KEY}` and pass the user's identity along. The notes and the knowledge base themselves live
in the `core` schema; the “Knowledge” app is a user interface on top of them.

### Core calls Apps: MCP in both directions

- **Apps as an MCP server** (`POST /mcp`, code in `apps/backend/src/mcp/`): agents — those of Core as well as
  third-party MCP clients — read data and trigger curated actions. Access is stored in the `mcp_client` table
  (token hash, scopes, allowed apps).
- **Core as an MCP server** (`POST /mcp` in Core, `/core/mcp` from outside): provides active setups as tools;
  off by default (setting `mcp_server_enabled`).
- **Core as an MCP client**: Core agents use MCP servers through transport plugins
  (`plugins/mcp_connectors/`).

### Other paths

| From → to | How | Note |
|---|---|---|
| Apps → Solver | `POST /solve` with a job, callback address and one-time token; the solver calls back `http://backend:3001` | No workflow waits in a blocking way; without a solver, the `solve` step uses the in-process methods |
| Apps → validation service | `EINVOICE_VALIDATOR_URL` | Empty means “not validated” |
| Apps → Blick | `BLICK_URL`; Blick only reaches the Apps frontend | Aborts every request to any other origin |
| Apps → transcription | `TRANSKRIPTION_URL` | Audio does not leave the premises |
| Core → Embedder | `http://embedder:80/v1` | Without the overlay, other embedder plugins |

## 4. Data model

**One database, several schemas.** Everything lives in one PostgreSQL instance:

| Schema | Owner | Content |
|---|---|---|
| `app` | `app_owner` | Configuration of all apps (JSONB), user and role assignment, audit, runs, secrets, connectors, AI connections |
| `<db_schema>` per app | `app_owner` | The business data of an app: one table per collection, plus saved queries as views |
| `core` | `core_owner` | Settings, plugins, models, setups, agents, approvals, knowledge base (documents, sections with vectors, notes), audit |

**Apps: JSON-first.** The configuration of an app (pages, elements, actions, workflows, reports) is stored in
JSONB columns; relational columns exist only for indexes, foreign keys and access control. Which properties an
element type has is described by the `config_schema` table; the editor builds its forms from it. A hierarchy
applies to table names: every subordinate table is called `<parent>_<child>`, starting from the root
`application` (for example `application_page_element`). Every foreign key to `application(id)` is deleted along
with the app (`ON DELETE CASCADE`); the exception is logs, which are meant to outlive their app (`SET NULL`).
The annotated table map is in [morfira-apps/docs/STRUKTUR.md](../morfira-apps/docs/STRUKTUR.md).

**One schema per app.** When an app is created, it gets its own schema (`application.db_schema`). The backend
creates it as `app_owner` via `services/app-schema.ts`; the tables of the collections follow the schema
description (`application_record_schema`). If an app may read or write another app's schema, that is an explicit
grant (`application_schema_grant`).

**Core.** The `core` schema follows the SQLAlchemy models in `backend/app/db/models.py`. The vectors of the
knowledge base live in the `chunks` table using pgvector. Runtime settings are in the `settings` table, not in
the environment. Versioned entities keep their earlier versions in `config_versions`.

**Roles.** No service signs in as a superuser. All roles and permissions are in one idempotent file,
[`scripts/db/rollen.sql`](../scripts/db/rollen.sql):

| Role | Who | May |
|---|---|---|
| `app_owner` / `core_owner` | Migration services, creating app schemas | Change structure |
| `app_rt` / `core_rt` | Running backends | Read and write data, no structure |
| `<db_schema>__lesen` / `__schreiben` | SQL written by users of an app | Only the schema of their own app (and shared ones) |
| `app_reader` | Written SQL without app context | Read without secrets tables |
| `morfira_backup` | Backup | Read both schemas |
| `morfira_monitor` | Operations monitoring | See running queries, without values |

**Migrations.**

| | Apps | Core |
|---|---|---|
| Location | `morfira-apps/db/migrations/NNN_<name>.sql` | `morfira-core/backend/alembic/versions/` |
| Tool | `db/migrate.ts` (`pnpm db:migrate`) | Alembic (`uv run alembic upgrade head`) |
| In the bundle | One-off service `apps-migrate` as `app_owner` | One-off service `core-migrate` as `core_owner` |

For both: migrations only run forward. An applied migration is never changed; every change is a new file with the
next higher number. The backends start only after their migration service has finished successfully.

## 5. Extension points

**Ground rule: a new capability is a registry entry, never a special case in the core.** The engines and
renderers dispatch exclusively through registries. A `switch (x.type)` or an `if (x.type === …)` chain in an
engine core, a second hard-wired provider next to an existing registry, or a special case for a particular app
counts as a bug. For the cores of the action and workflow engines, a test checks this
(`apps/backend/src/__tests__/engine-dispatch.test.ts`).

### Morfira Apps

Paths relative to `morfira-apps/`. Which types already exist is shown by the registry itself.

| Extension point | Registration | Where |
|---|---|---|
| Element type of a page | `registerElement` + `config_schema` rows via migration | `apps/frontend/src/features/elements/registry.ts`; component under `features/elements/<type>/` |
| Element type without restart | Data in `element_type_manifest` | Table in the `app` schema |
| Action step | `registerStep` | `apps/backend/src/services/actions/registry.ts`, handler in `steps-*.ts`; schema in `packages/zod-schemas/src/action.ts`; form in `apps/frontend/src/features/admin/action-step-fields/index.ts` |
| Action step without code | Macro in `action_step_type_manifest` | Table in the `app` schema |
| Workflow step | `registerWorkflowStep` | `apps/backend/src/services/workflows/registry.ts`, handler in `steps.ts`; schema in `packages/zod-schemas/src/workflow.ts`; form in `features/admin/workflow-step-fields/index.ts` |
| Report block | One entry each for the editor and the PDF renderer | `apps/frontend/src/features/admin/report-block-fields/index.ts` and `packages/report-renderer/src/blocks/index.ts`; schema in `packages/zod-schemas/src/report.ts` |
| Data source type of an element | `registerDataSourceType` | `apps/backend/src/services/data-sources/registry.ts` |
| Database driver for connectors | `registerDriver` | `apps/backend/src/services/connectors/registry.ts`, drivers in `connectors/drivers/` |
| LLM provider | `registerLlmProvider` | `apps/backend/src/services/ai/providers/registry.ts` |
| Secret source | `registerSecretProvider` | `apps/backend/src/services/secrets/registry.ts` |
| Sign-in provider | `registerAuthProvider` | `apps/backend/src/services/auth/registry.ts` |
| File format for import | `registerFileParser` | `apps/backend/src/services/file-parsers/registry.ts` |
| Field type of a collection | `registerRecordFieldType` | `apps/backend/src/services/records/field-types/registry.ts`; union in `packages/zod-schemas/src/record.ts` |
| Storage for files | `registerStorageProvider` | `apps/backend/src/services/storage/registry.ts` |
| Document intake channel | `registerIntakeProvider` | `apps/backend/src/services/intake/registry.ts` |
| Formula function of the spreadsheet | `registerFormulaFunction` | `packages/builder-shared/src/formel.ts` |
| Built-in action of the table element | `registerBuiltinTableAction` | `apps/frontend/src/features/elements/table/builtin-actions.ts` |
| Retention action | `registerRetentionAction` | `apps/backend/src/services/retention/actions.ts` |
| Icon set | `registerIconSet` | `apps/frontend/src/features/icons/registry.ts` |
| Optimization method | `registerSolverEngine` | `apps/backend/src/services/solver/registry.ts` |
| Operations check | `registerBetriebsCheck` | `apps/backend/src/services/betriebs-check/register.ts` |
| Skill seam (capability bundle) | `registerSkillSeam` | `apps/backend/src/services/skills/seam-registry.ts` |
| Build-time plugin | Environment variable `BACKEND_PLUGINS`, module with `register(api)` | Loader `apps/backend/src/services/plugins/loader.ts`; example [examples/build-time-plugin](../morfira-apps/examples/build-time-plugin/README.md) |

Not every function named `register…` is an extension point. The tool registrations of the MCP server
(`registerReadTools`, `registerActionTools` …), the registration of the report font, and the readers of the
diagnostics window are attached at exactly one place and are not a place for new use cases.

**Third-party code has four levels.** The more trust a path requires, the later you reach for it:

| Path | Boundary | Restart required |
|---|---|---|
| Declarative (manifests, macros, connector templates) | No code execution | no |
| WASM transform, JS transform | Sandbox with limits | no |
| Out-of-process service (`remote_call` step, `remote` driver) | Process and network boundary | only the third-party service — example [examples/plugin-service](../morfira-apps/examples/plugin-service/README.md) |
| Build-time plugin | None — runs in the backend process | yes |

Imported app bundles arrive **inactive** with everything that can act outward through code or credentials
(JS functions, connectors with a release to the internal network or a reference to third-party secrets). A human
reviews and switches them on (`services/import-vertrauen.ts`).

### Morfira Core

**Everything is a plugin.** Even the bundled capabilities run through the plugin kernel. The contracts are in
`morfira-core/backend/app/pluginkernel/contracts.py`; the kernel resolves plugins only through the registry. The
bundled plugins each live in a folder under `morfira-core/plugins/`.

| Contract | Methods (core) | Reference plugin |
|---|---|---|
| `ToolPlugin` | `spec()`, `run(args, ctx)` | `plugins/http_request_tool/` |
| `ParserPlugin` | `supports(…)`, `parse(…)` | `plugins/plaintext_parser/` |
| `LlmProviderPlugin` | `complete(…)`, `stream(…)` | `plugins/litellm_provider/` |
| `EmbedderPlugin` | `embed(texts, options)` | `plugins/litellm_embeddings/` |
| `DataSourcePlugin` | `discover(config)`, `fetch(item, config)` | `plugins/filesystem_scan/` |
| `McpConnectorPlugin` | `list_tools(…)`, `call_tool(…)`; name `mcp_<transport>` | `plugins/mcp_connectors/` |
| `NotifierPlugin` | `send(event, payload, channel_config)` | `plugins/notifiers/` |
| `EventHandlerPlugin` | `handle(event, payload)` | — |
| `AuthProviderPlugin` | Header-based sign-in | — |

A new plugin is created in three steps:

1. A package `plugins/<name>/` with a class that fulfills a contract, and a `plugin.json` as manifest.
2. Register it: bundled plugins via `PLUGIN_SEED` in `backend/app/db/seed_data.py`, your own via
   `POST /api/v1/admin/plugins`. Enabling and configuring take effect without a restart; changed code needs one.
3. Configure it: static values in the `config` JSON of the registry entry, runtime values via `ctx.settings`
   (new keys in `SETTINGS_SEED`).

Plugins get resources only through the context passed to them and import only `contracts.py` from the core. A
static scan (`backend/app/pluginkernel/security_scan.py`) reports violations and risky calls on every
registration.

Besides the plugin contracts there are internal registries with the same rule:

| Registry | Function | File |
|---|---|---|
| Operating modes of a setup | `register_execution_mode` | `backend/app/gateway/execution.py` (built-ins in `execution_modes.py`) |
| Actions of event rules | `register_event_action` | `backend/app/autonomy/events.py` |
| Processing rules on ingestion | `register_rule_action` | `backend/app/knowledge/rules.py` |
| Variables in prompt templates | `register_template_variable` | `backend/app/prompts/engine.py` |
| Evaluators of the evaluation | `register_evaluator` | `backend/app/eval/evaluators.py` |
| Storage for note attachments | `register_attachment_store` | `backend/app/knowledge/attachment_store.py` |

The administration interfaces for plugins, setups and modes are generated from their JSON schema. A new
capability in the backend therefore does not need a page of its own in the frontend.

## 6. Security-relevant design

This section lists the load-bearing decisions. How to report a vulnerability and what counts as supported is in
[SECURITY.md](../SECURITY.md).

- **Permissions in Apps.** Instance admins manage the instance; within an app there are the levels `viewer`,
  `editor` and `admin`. Whoever has no role in an app does not get in, not even read-only. Every role decision
  goes through one function (`apps/backend/src/middleware/rbac.ts`). Permission flags are queried from the
  sign-in provider on each request, not taken from the token.
- **Permissions in Core.** Core knows only keys with scopes. Every request starts in the restrictive state
  (anonymous, public documents only); only `admin` or `act_as` with an identity widen it.
- **Approvals.** Core tools carry a category (`read`, `internal_write`, `external_write`). Calls by an agent that
  write externally create an approval request and are executed only after approval
  (`backend/app/autonomy/approvals.py`) — also via MCP; an MCP tool without a declaration counts as writing. An
  approval rule can pre-approve (one agent, one tool, a responsible person, a daily limit). In Apps, approval is
  graded: an action's risk level follows from its steps. Deleting and external effects require AI runs to present a
  confirmation code that the human types themselves; simple actions run immediately and can be rolled back per run.
  Workflows have an approval step, and the editor flags writing steps without a preceding approval. Limits:
  `SECURITY.md`.
- **Checking addresses.** Every outgoing HTTP call of the Apps backend goes through `services/http-fetch.ts`:
  targets in the internal network are blocked unless a connector explicitly allows them, and every redirect is
  checked again. Core checks HTTP tools and web sources in the same way.
- **SQL read-only.** Written SQL against connectors and data sources runs in a read-only transaction and as a
  dedicated database role. A query that the server executes comes from the stored configuration, never from the
  request.
- **Secrets.** Only a reference is stored (`secret_ref`, in configuration `${secret:db:NAME}` or
  `${secret:env:NAME}`). Apps encrypts values with AES-256-GCM (`SECRETS_KEY`), Core with Fernet
  (`ENCRYPTION_KEY`). An `env:` reference reads only allowed variables, never the instance's core keys. Addresses
  and error messages are scrubbed before they reach logs or responses.
- **Personal data and AI.** Connections are classified as local or external. With external models, detected
  values leave the premises only as placeholders. The detection is deterministic and follows the shared test
  cases in `shared/pii/`.
- **Sandbox.** Code from apps (JS transforms) runs in a QuickJS sandbox. Core's `code_interpreter` plugin is off
  by default and, when switched on, runs in a hardened subprocess.
- **Bundle hardening.** Every service runs with `no-new-privileges` and a process limit; services without root
  additionally run without capabilities. Third-party images are pinned to version and digest. The database has no
  published port.

## 7. Conventions for contributors

The rules below are mostly backed by tests, lint rules or CI steps. A red test with a name like
`*-coverage.test.ts` or `*-consistency.test.ts` is usually such a guard and explains in its header comment what
it protects.

### For the whole repository

- **One repository, one CI.** Workflows live only under `.github/workflows/` at the root. No subproject gets its
  own `.github/`.
- **No cross imports.** Apps and Core share no code. What both must understand in the same way is stored as test
  cases in `shared/`.
- **Migrations only forward** (see section 4).
- **Licenses.** Only dependencies with a permissive license (MIT, ISC, BSD, Apache-2.0); no GPL, AGPL, BSL, SSPL
  or Commons Clause. For Apps, every check is recorded in
  [morfira-apps/docs/LICENSES.md](../morfira-apps/docs/LICENSES.md).
- **Language.** Identifiers and comments in code in English; UI texts in German and English via i18n; public
  documentation as a language pair (`X.de.md` is the source, `X.md` the English version).
- **Tests belong to the feature.** Security-relevant paths (sign-in, address checks, SQL boundaries) have
  mandatory tests.

### Morfira Apps

- **Tests next to the code** in `__tests__/` of the respective package (Vitest). Backend tests use `createApp()`
  from `app.ts` with Supertest — `createApp()` never calls `listen()`. Tests that need a real database are named
  `*-pg.test.ts` and run with `pnpm test:pg`.
- **UI texts via i18n.** No German text literal in components: `t('key')` with an entry in
  `apps/frontend/src/locales/de.json` **and** `en.json`.
- **Imports.** ESM imports always with the `.js` extension. Across packages only via the workspace names
  `@morfira/*`, never relative into another package. The runtime (`page-viewer`) never imports from the editor
  (`page-editor`).
- **TypeScript.** No `any`, no enums; types are derived from the Zod schemas in `packages/zod-schemas`.
- **Backend.** Errors only as `AppError` with a code from `middleware/error-codes.ts`; success as `{ data }`. No
  business logic in routes, only in `services/`. SQL only parameterized. Environment values via `config.ts`,
  secrets via `resolveSecret`. Logging through the logger, no `console.log`. Every API path begins with `/api`.
- **Frontend.** New UI under `features/<area>/`. Styling only with Tailwind, dark mode complete
  ([morfira-apps/docs/DARK-MODE.md](../morfira-apps/docs/DARK-MODE.md)). Safety prompts via `useConfirm()`, never
  `window.confirm`. Data via `lib/api-client.ts`, never with a raw `fetch()`.
- **Help per building block.** Every type of the editors has a help page under `morfira-apps/docs/help/`. It is
  generated from `db/help-content/` and `config_schema`; you change the source, not the `.md`.
- **A new app-bound table** gets a foreign key with `ON DELETE CASCADE` and follows the naming hierarchy.

### Morfira Core

- **Plugin first.** A new capability = a new plugin against an existing contract. You touch the core only when a
  new contract type is needed.
- **Two-tier configuration.** Only what is needed before the database connection belongs in the environment
  (`backend/app/core/config.py`). Everything else is an entry in the `settings` table (registered in
  `SETTINGS_SEED`). `os.environ` is read only in `core/config.py`.
- **Async throughout**, no blocking code in the event loop.
- **Errors** only as `ApiError`; no database access in routers (Ruff bans `sqlalchemy` under
  `app/api/routes/`).
- **Tests** with pytest; the suite runs on in-memory SQLite. SQL that only PostgreSQL can do (full text,
  trigram, pgvector) gets its own test module against `TEST_POSTGRES_URL`.
- **Frontend** only from the building blocks in `frontend/src/features/ui/` and the theme tokens; HTTP only via
  `frontend/src/lib/api.ts`.

### Operations and Compose

- Every long-running service carries `restart: unless-stopped`, one-off services `restart: "no"`.
- What a service writes to disk lives on a named volume and is therefore included in the backup.
- A new long-running service belongs in the fixed `NO_PROXY` list in the base Compose file.
- Scripts read the `.env` via `scripts/lib/env-file.sh`, never via `source`.
- These rules are checked by `scripts/check-compose-*.sh` and `scripts/__tests__/` in the CI job `bundle`.

### Quality gates before a pull request

```bash
# Apps (from morfira-apps/)
pnpm check:imports && pnpm build && pnpm typecheck && pnpm lint && pnpm test

# Core backend (from morfira-core/backend/)
uv run ruff check . ../plugins && uv run ruff format --check . ../plugins && uv run mypy app && uv run pytest

# Core frontend (from morfira-core/frontend/)
npm run lint && npm run test && npm run build

# Solver (from morfira-solver/)
uv run ruff check app tests && uv run ruff format --check app tests && uv run mypy app && uv run pytest
```

CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs the same chains, and only those of the
subprojects that a pull request touches. Workflow and ground rules:
[CONTRIBUTING.md](../CONTRIBUTING.md).

## 8. Where things are

### Root

```
.
├── morfira-apps/                 No-code platform (see below)
├── morfira-core/                 AI platform (see below)
├── morfira-solver/               Optimization service: app/ (FastAPI, runner), tests/
├── morfira-einvoice-validator/   Dockerfile of the e-invoice validation service
├── shared/pii/                   Shared test cases of Apps and Core
├── caddy/Caddyfile               TLS proxy of the HTTPS overlay
├── scripts/                      bootstrap, install, backup, restore, upgrade, enable-*; db/rollen.sql; lib/; __tests__/
├── validation/                   End-to-end checks against a running bundle
├── docs/                         Operations and setup (HTTPS, backup, models, connectors …)
├── docker-compose.morfira.yml    Base bundle; *.prod/tls/einvoice/embedder/blick/diktat.yml as overlays
└── .env.morfira.example          Configuration template
```

### `morfira-apps/`

```
apps/
├── backend/src/       app.ts (Express factory, middleware, router) · config.ts (environment) · index.ts (start)
│                      middleware/ · routes/ · services/ (one domain per folder) · mcp/ (MCP server) · db/
├── frontend/src/      main.tsx · router.tsx · lib/ (api-client …) · stores/ · locales/ (de, en)
│                      features/ (elements, page-viewer, page-editor, admin, builder-shell, shell, …)
└── blick/             Service “Blick” (headless browser)
packages/
├── types/             Shared TypeScript types
├── zod-schemas/       Zod schemas of all data models — source of the types
├── token-resolver/    Resolution of ${…} tokens, in the backend and in the browser
├── builder-shared/    Pure helpers for editor and backend (checks, formulas, appearance …)
└── report-renderer/   PDF reports with @react-pdf, in the backend and in the browser
bundles/               core-console/ and wissen/ — the bundles of the built-in parts
db/                    migrations/ · migrate.ts · help-content/ (sources of the help) · seed.sql
docs/                  STRUKTUR.md (file and table map) · help/ · LICENSES.md · DARK-MODE.md
examples/              build-time-plugin/ · plugin-service/
e2e/                   Playwright smoke tests against the running dev stack
pruefstand/            Test bench for the build assistant (cases, data, bundles)
scripts/               Helper scripts (Postgres tests, import check, MCP probe …)
```

The file-by-file map of backend and frontend is in
[morfira-apps/docs/STRUKTUR.md](../morfira-apps/docs/STRUKTUR.md), the configuration for operation without the
bundle in [morfira-apps/DEPLOYMENT.md](../morfira-apps/DEPLOYMENT.md).

### `morfira-core/`

```
backend/
├── app/
│   ├── main.py         FastAPI app, router wiring
│   ├── core/           Environment (config.py), sign-in, logging, encryption
│   ├── api/            auth.py, middleware, routes/ (gateway /v1, administration /api/v1/admin, setups /api/v1/x, /mcp)
│   ├── db/             SQLAlchemy models, services, seed_data.py (default settings and plugins)
│   ├── pluginkernel/   Contracts, loader, registry, security scan
│   ├── llm/            Model registry, LLM factory
│   ├── gateway/        OpenAI-compatible layer, setups, operating modes, guardrails, PII detection
│   ├── knowledge/      Collections, ingestion, embedding, search, notes, vault exchange
│   ├── agents/         Agent registry and execution, memory
│   ├── tools/          ToolBinder, tool loop, MCP integration
│   ├── autonomy/       Messages, tasks, approvals, events, heartbeats
│   ├── prompts/        Template engine
│   ├── eval/           Evaluation of setups and agents
│   ├── maintenance/    Cleanup jobs
│   └── tracing/        Span tracing
├── alembic/versions/   Migrations of the core schema
└── tests/
frontend/src/           features/ (one folder per area, ui/ = building blocks) · lib/ (api.ts, types.ts)
plugins/                One folder per plugin (tools, parsers, data sources, embedders, providers, MCP, notifiers)
docs/                   BETRIEBSHANDBUCH.md · PERFORMANCE_TUNING.md · openapi.json …
```

Operating Core: [morfira-core/docs/BETRIEBSHANDBUCH.md](../morfira-core/docs/BETRIEBSHANDBUCH.md).

## Further reading

- Installation and start: [README.md](../README.md)
- Backup, restore, upgrade: [docs/BACKUP-UPGRADE.md](BACKUP-UPGRADE.md)
- Key rotation: [docs/SECRETS-ROTATION.md](SECRETS-ROTATION.md)
- Local models and embeddings: [docs/LOKALES-MODELL.md](LOKALES-MODELL.md)
- Local or cloud per use case: [docs/ABGESTUFTE-SOUVERAENITAET.md](ABGESTUFTE-SOUVERAENITAET.md)
- REST connectors from templates: [docs/CONNECTOR-VORLAGEN.md](CONNECTOR-VORLAGEN.md)
