<!-- translated from STRUKTUR.de.md, sha256:2bb506c2d0fd -->
**English** · [Deutsch](STRUKTUR.de.md)

# Structure map — backend, frontend, DB tables (detail)

> Moved here from `CLAUDE.md` (2026-07-02): the annotated file-by-file map of the
> codebase. **The code is authoritative** — this map helps you get started but can go stale;
> rules and invariants still live in `CLAUDE.md`, decisions in `docs/adr/`.

## Backend Structure (`apps/backend/src/`)

Next to `src/` sits `apps/backend/assets/` — files that the code reads at runtime and that ship in the
image (`pnpm deploy` carries them over): today `fonts/LiberationSans-Regular.ttf` together with its license, the
embedded font of `pdf_export` (ADR 0314).

```
src/
├── app.ts               # Express factory — createApp() wires middleware + routers (testable without binding a port)
├── index.ts             # Entry point — calls createApp() and app.listen()
├── logger.ts            # Structured logger (pino, JSON→stdout, level via LOG_LEVEL at the env seam,
│                        #   ADR 0140/0144) — fixed fields requestId/route/status/durationMs; new
│                        #   backend code logs through it, not through console (rule 24);
│                        #   masks secret paths in route/path/url and in the error (ADR 0184)
├── cli/
│   └── konto-anlegen.ts # first account without a UI (ADR 0280), wrapper: scripts/konto-anlegen.sh of the suite
├── db/
│   ├── pool.ts          # Pools (app_rt, app_reader, app_owner), queryReadOnly(…, { appId }) as the app's role; checkDbConnection()
│   └── app-pools.ts     # Roles per app (ADR 0216): derived passwords, pool per app × role, boundary across all apps
├── middleware/
│   ├── admin-audit.ts   # Admin audit trail (ADR 0174): an entry for every mutating /api/admin request
│   │                    #   that does not log itself; exceptions with a reason in ADMIN_AUDIT_EXEMPT
│   ├── bestandteil-schutz.ts # Protection of Morfira's built-in parts (ADR 0450): BESTANDTEIL_ROUTEN maps
│   │                    #   EVERY writing admin route (bundle / conditional / operator / no effect /
│   │                    #   instance), finds the app (path, line, body) and rejects rebuilding with 409
│   │                    #   SYSTEM_APP_PROTECTED; an unknown route with an app in its path = blocked
│   ├── auth.ts          # requireAuth (Bearer-only — no cookie-auth path, which rules out CSRF),
│   │                    #   requireAdmin, buildContextTree, signToken (mints jti for revocation)
│   ├── rbac.ts          # requireRole(minRole)/requireAppAccess/getUserAppRole (RBAC, phase 14)
│   ├── rate-limit.ts    # createRateLimiter + group factory (auth/resolve/hook/ai, V5)
│   ├── error-handler.ts # AppError class, notFoundHandler, errorHandler (must be last middleware);
│   │                    #   logs the 500 WITH the request ID and puts it into the error buffer (ADR 0144)
│   ├── request-id.ts    # Correlation ID per request (ADR 0061) — at the same time puts it into the
│   │                    #   AsyncLocalStorage context from which the log writers fetch it
│   ├── request-log.ts   # One structured line per request, in EVERY environment (B4, ADR 0140):
│   │                    #   request ID, route pattern, status, duration — 5xx as warn
│   ├── raw-body.ts      # verify callback of the JSON parser: for /api/hooks/… it keeps the raw bytes as
│   │                    #   req.rawBody — the webhook signature applies to them (ADR 0441)
│   └── validate.ts      # validateBody(zodSchema) — wraps Zod parse into Express middleware
├── routes/
│   ├── health.ts        # healthRouter    — GET /api/health
│   ├── client-errors.ts # clientErrorsRouter — POST /api/client-errors (ADR 0144, E2): errors from the
│   │                    #                  browser into the buffer; signed in, allowlist, throttled per user
│   ├── auth.ts          # authRouter      — POST /api/auth/login, GET /providers, POST /password (own password, ADR 0280),
│   │                    #                  GET /oidc/login + /oidc/callback (redirect flow, G3)
│   ├── oauth.ts         # wellKnownRouter — /.well-known/oauth-* (discovery); oauthRouter — /api/oauth/register,
│   │                    #                  /token, /anfrage, /entscheidung (ADR 0426)
│   ├── bootstrap.ts     # bootstrapRouter — GET /api/bootstrap?appId= (user+apps+nav aggregate, V4)
│   ├── branding.ts      # brandingRouter — GET /api/branding (requireAuth, all roles): cross-app
│   │                    #                  system branding (logo+name) for the header; maintained admin-only via /api/admin/instance-settings;
│   │                    #                  plus locale {default, user} and PUT /api/branding/locale (own language, ADR 0589)
│   ├── help.ts          # helpRouter     — GET /api/help (index) + /help/search (FTS) + /help/:category/:typeKey
│   │                    #                  (requireAuth, ALL roles — ADR 0060: the building-block docs are product docs,
│   │                    #                  an `editor` builds apps and needs them; writing stays admin under /api/admin/help).
│   │                    #                  Data logic in services/help.ts (shared with the admin write path).
│   │                    #                  Bilingual (AP6, mig. 318): reading language from resolveLocale, otherwise the other one;
│   │                    #                  every row carries `lang`, `?lang=` gives the editor exactly one version.

│   ├── search.ts        # searchRouter   — GET /api/search?q= (auth): quick search of the command palette across
│   │                    #                  apps/pages/actions/workflows. Visibility via the same
│   │                    #                  role decision as everywhere (roleAllows, audit S-06): pages only
│   │                    #                  from apps with viewer access, actions/workflows only for admins,
│   │                    #                  showInMenu:false pages NEVER (the palette would otherwise be a back door).
│   │                    #                  Logic in services/quick-search.ts, guard quick-search.test.ts
│   ├── app-rollen.ts    # appRollenRouter — app roles of an app under /api/apps/:appId/rollen (ADR 0329):
│   │                    #                  app manager + instance admin, never a PIN session (keineGeraetSitzung);
│   │                    #                  since ADR 0333 also the page permissions (GET seiten/hinweise, PUT seiten/:pageId);
│   │                    #                  logic in services/fachrollen.ts
│   ├── apps.ts          # appsRouter     — runtime API mounted at /api/apps: list, /:appId/nav,
│   │                    #                  /:appId/pages/:slug (page load), /:appId/pages/:pageId/resolve,
│   │                    #                  /:appId/actions/:actionId/run (action engine, phase 8),
│   │                    #                  /:appId/schema + /:appId/query (read-only SQL editor/builder elements),
│   │                    #                  /:appId/reports/:reportId/render (pdf-preview), /:appId/workflow-runs(+/:runId)
│   │                    #                  (workflow-status), /:appId/workflows/:id/run (workflow-trigger),
│   │                    #                  /:appId/approvals + /:appId/workflow-runs/:runId/resume (approval-inbox,
│   │                    #                  migration 026; resume now takes decision approved|rejected|released + output),
│   │                    #                  /:appId/workflow-runs/:runId/interaction (GET input+columns / POST draft — workflow-interaction, ADR 0037),
│   │                    #                  /:appId/ai/chat (+ /ai/chat/stream SSE streaming) + /ai/status (ai-chat/ai-summary, migration 017),
│   │                    #                  /:appId/ai/agent (+ /ai/agent/tools — skill-fed runtime agent, RBAC editor, ADR 0032/AL8),
│   │                    #                  /:appId/records/:collection (POST upsert/DELETE — record-form A1) + /:collection/schema (GET)
│   │                    #                  + /:collection/:recordKey/history (GET — record-history A3), /:appId/search (B1, record-form),
│   │                    #                  /:appId/saved-views (GET/POST/DELETE — saved views B2), /:appId/resources (POST file upload A2);
│   │                    #                  RBAC-gated: requireAppAccess (view/nav/resolve/reports-render/workflow-runs/approvals/ai/records-schema/history/search/saved-views),
│   │                    #                  requireRole('editor') (run/schema/query/workflows-run/runs-resume/records-write/resources-upload)
│   ├── public.ts        # publicRouter   — anonymous read-only access /api/public/* to is_public apps (C1):
│   │                    #                  apps/:appId(+/nav), pages/:slug, pages/:pageId/resolve; NO requireAuth,
│   │                    #                  isAdmin=false + enforceReadOnly, no writing/action/admin (ADR 0031)
│   ├── admin.ts         # adminRouter    — composition index of the editor/admin API under /api/admin:
│   │                    #                  requireAuth+requireAdmin + mount of the domain sub-routers from routes/admin/
│   │                    #                  (NO monolith any more — a pure split, paths unchanged)
│   ├── admin/           # Domain sub-routers (mounted by admin.ts; shared deps/helpers in shared.ts):
│   │                    #                  apps.ts (app CRUD + app-wide versions /apps/:id/versions(+/restore)), pages.ts (page CRUD, config-schema, test-query, ui-rules,
│   │                    #                  page-versions, element-templates), actions.ts (action CRUD + webhook + latest deliveries, ADR 0441),
│   │                    #                  reports.ts, connectors.ts (SQL connector CRUD+test + secrets CRUD, G1 + HTTP connector CRUD+test + OpenAPI scaffold preview, N1/ADR 0039), connector-oauth.ts (connect account: oauth start/complete/status/disconnect, ADR 0442), connector-vorlagen.ts (connector templates: selection from factory and from active skills including `ungueltig`, preview/create from template — factory, file or skill —, export as template, templates of a skill with computers `GET /skills/:id/connector-templates`, comparison before update/rollback/activate `POST /skills/:id/connector-templates/vergleich` — manifest, version or `letzteAktive`, ADR 0447/0449),
│   │                    #                  data.ts (app variables ${app.KEY} + records/{formats,collections,import} ADR 0030 + resources + auto-CRUD GET+POST /apps/:appId/collections/:collection/crud-page (A2, ADR 0261) — GET suggests title, free address and existing list pages, POST generates via services/crud-generator.ts (pure) + crud-generator-persist.ts in ONE TX a page in the chosen layout (list/dialog/master-detail) including layouts for three breakpoints; writing happens only through the table's standard actions or the record-form, no generated actions/edit pages),
│   │                    #                  workflows.ts (workflow CRUD + subs + run + version-restore, phase 11),
│   │                    #                  versions.ts (G4: actions/reports versions/:v/restore + GET version routes),
│   │                    #                  building-blocks.ts (element-types G7 + action-step-types G7 v2 + skills/-seams/-catalog ADR 0032),
│   │                    #                  access.ts (roles CRUD + access-requests, phase 14),
│   │                    #                  konten.ts (create/change/lock/reset/delete local user accounts, ADR 0280;
│   │                    #                    set/remove PIN, people of a device, lift PIN lock, ADR 0328),
│   │                    #                  assistant.ts (view overview of the user assistant: GET /apps/:appId/assistant/views
│   │                    #                    — all data sources with release status and blocker codes, ADR 0099),
│   │                    #                  ops.ts (app-templates +
│   │                    #                  monitoring + audit-list + app export/import phase 15 (plus **with data** as ZIP: POST /apps/:appId/export/package + POST /apps/import/package, body as a stream, ADR 0241) + **Git sync** (P3.7r: POST /apps/:appId/git/export + POST /git/import — app bundle as canonical <slug>.json into a git-versioned directory, services/git-sync.ts; file-based like Core's W6, no new dependency; **remote push/pull** POST /git/push + /git/pull via the system `git` through execFile (no shell, args array → injection-safe; remote/credentials = host git config, no in-app credentials) — external I/O) + ai-agent chat phase 16/skill generator),
│   │                    #                  db-console.ts (read-only admin DB console: sources/schema/query, across apps or with `appId` as an app's role, ADR 0036/0230),
│   │                    #                  db-export.ts (export table/view/query as CSV/XLSX/JSON, streamed as the app's role, ADR 0231),
│   │                    #                  db-transfer.ts (import from an external DB: preview + apply, ADR 0233; reconcile regularly = create/find a workflow: POST …/db/transfer/schedule, GET …/db/transfer/schedules, ADR 0242),
│   │                    #                  help.ts (help system, **write-only now**: PUT /help/:category/:typeKey — reading/searching is open under /api/help, see routes/help.ts),
│   │                    #                  retention.ts (deletion concept ADR 0045: /retention/policies CRUD + :id/preview (test run) + :id/run + /retention/runs (deletion record) + /retention/archive(+/:id/restore); mutating routes gated by features.retention),
│   │                    #                  backups.ts (backup scheduler ADR 0046: GET /backups status+log, POST /backups/run — 202 fire-and-forget, gated by features.backups),
│   │                    #                  nav-status.ts (feedback channel into the admin menu, ADR 0098: GET /nav-status[?appId=] — one counter set { openAccessRequests, activeAlerts } for the menu badges; alerts from the same pure evaluation as the alert ticker),
│   │                    #                  shared.ts (re-exports of the schemas/services + parseId/isUniqueViolation/configSnapshot/workflowSnapshot)
│   ├── notifications.ts # streamRouter (GET /api/stream, SSE) + notificationsRouter
│   │                    #                  (/api/notifications list + :id/read + read-all) (phase 10)
│   └── hooks.ts         # hooksRouter — POST /api/hooks/:token (inbound webhook → runAction, phase 17;
│                        #                  additionally emits the workflow event `webhook:received` { appId, actionId,
│                        #                  bodyVerified, body, bodyBytes, headers }; with config.webhook first a signature check
│                        #                  over the raw bytes and a handshake without a run, ADR 0441)
└── services/
    ├── assistant/       # User assistant (ADR 0099/0100): view-registry.ts (view registry +
    │                   #   release check), query-view.ts (the one read facade with cap,
    │                   #   hard field error and api error detection), filter-rueckmeldung.ts (with 0 hits: filter
    │                   #   values that do not occur, ADR 0602;
    │                   #   adjustment to the value meant, ADR 0603), agent.ts (reading tool loop),
    │                   #   vorlegen.ts (in the bar a proposal instead of running, ADR 0604), app-frage.ts (one run
    │                   #   of the user assistant for panel and bar, ADR 0605);
    │                   #   panel/evidence/thread in the frontend under features/assistant/ (ADR 0101);
    │                   #   usage.ts = record in the audit_log (ADR 0102); the daily budget has been
    │                   #   a quota rule since ADR 0183 (function assistant, per cost bearer);
    │                   #   help-search.ts = usage questions from the page helps (ADR 0104);
    │                   #   aktionen.ts = list_actions/run_action over the actions of the user's own
    │                   #   pages, with the asker's permissions, tiered like ADR 0252 (ADR 0253)
    ├── page-service.ts  # loadPage() — loads DB rows, resolves tokens, executes data sources
    ├── report-service.ts # renderReport()/resolveReportData() — load template, resolve table data, @react-pdf → PDF artifact
    ├── report-fonts.ts  # Path to the report font in the report-renderer package, registration for renderToBuffer (ADR 0318)
    ├── report-images.ts # loadReportImages() — preload the report's images (checked as public / own resource / data:), only PNG/JPEG to the renderer (ADR 0170)
    ├── sse-manager.ts   # Real-time (phase 10): per-user SSE connection registry, sendToUser/broadcast;
    │                   #   at most SSE_MAX_CONNECTIONS_PER_USER per user, the oldest yields (ADR 0176)
    ├── startup-checks.ts # collectStartupIssues() — production startup guard (G8, pure+tested)
    ├── share-targets.ts # Share targets (ADR 0193): pages with meta.shareTarget, filtered by roleAllows.
    ├── nav-counts.ts    # Counter on the menu entry (ADR 0192): meta.navCount.element → saved source
    │                     #   of this element, counted in the user's context; never a source from the request.
    ├── data-source.ts   # runDataSourceQuery() — facade of the central data path (loadPage AND /resolve):
    │                     #   dispatches only via the data source registry now (ADR 0044)
    ├── data-sources/    # Data source type registry (ADR 0044): registry.ts (registerDataSourceType) +
    │                     #   sources/{record,static,api,sql}.ts — record reads the app record store including
    │                     #   operator `where`+`lookups` (ADR 0030), api = REST behind SSRF guard (including
    │                     #   N1 HTTP connector), sql local/connector read-only-capable (+ alias `external`)
    ├── data-source-page.ts # runPagedDataSourceQuery() + pure buildPagedSql — server-side paging for the
    │                     #   `table` element (T6, ADR 0005): wraps the base SQL as a subquery + count, sort/
    │                     #   filter fields against the column whitelist + identifier regex, values bound, read-only;
    │                     #   local SQL sources only. Endpoint POST /:appId/pages/:pageId/elements/:elementId/page
    ├── conditions.ts    # evaluateCondition() — shared by action and workflow engine
    ├── email.ts         # getEmailTransport()/sendEmail() — shared SMTP sending (action+workflow send_email,
    │                     #   operational alerts, test mail); password or OAuth2/XOAUTH2 (own customAuth flow,
    │                     #   token per message, RFC 4954 form, TLS required, forceAuth), mailStage
    │                     #   (token/login/protocol/send) — ADR 0438
    ├── smtp-konfig.ts   # SMTP OAuth2 settings from readSmtpEnv, smtpKonfigBefund (what is missing, names only),
    │                     #   versandStoerung (last sending that failed at login, in process) — ADR 0438
    ├── mail-oauth2.ts   # OAuth2 on the mail paths (ADR 0438): mailTokenSource/openMailTokenSession (store
    │                     #   from oauth2-client.ts, owner intake:<id>/smtp), withMailToken (rejected ⇒
    │                     #   once fresh), MailLoginRejectedError/MailProtocolError, XOAUTH2 encoding/
    │                     #   reading the reply, scrubbing (geheimnisFormen, bereinigeFehler, beobachteSitzung)
    ├── email-attachments.ts # resolveEmailAttachments() — attachments of send_email and e_invoice (artifact/resource/var) for both engines, size limit, mailFilename (ADR 0313)
    ├── e-invoice/       # Step e_invoice (ADR 0315/0316): compute.ts (totals/tax from the line items), precheck.ts (pre-check with the validators' rule numbers), units.ts (units → UN/ECE Rec 20, ADR 0324), leitweg-id.ts (Leitweg-ID: structure and check digit, ADR 0327), to-library.ts (BT contract → @e-invoice-eu/core, transformations for CII), validator.ts (KoSIT daemon, read report), source.ts, formats.ts (properties per format), pdf.ts (check the visible part beforehand, read embedded files, ADR 0318), index.ts (createEInvoice: three-valued verdict), read/ (readers for incoming invoices, ADR 0319: xml.ts parse safely + count the unread, cii.ts/ubl.ts → BT keys, index.ts detect + re-check totals, view.ts readable view), receive.ts (receiveEInvoice: verdict as finding, checksum)
    ├── file-envelope.ts # fileFromVars() — reads the file envelope { base64, mimeType, filename } from ${vars.*} (save_resource in the workflow, mail attachments)
    ├── http-fetch.ts    # guardedFetch()/readBodyBytes() — the one fetch path (guard per hop, headers trimmed on origin change, size limit; ADR 0170); performHttpRequest() — shared SSRF-protected HTTP call (action+workflow http_request); body string|FormData (multipart, integration 2026-06-23: http_request can upload file+fields → e.g. Core's RAG ingestion)
    ├── mcp/             # Apps as MCP servers (streamable HTTP) for external agents — integration P6: Core = brain,
    │                     #   Apps = hands. server.ts (buildAppsMcpServer): writing apps_create_record + the
    │                     #   read-only N2 bridge registerReadTools. read-tools.ts (N2, ADR 0042): apps_list_data_sources
    │                     #   (catalog) + apps_query_records (record store) + apps_query_connector (read-only SQL,
    │                     #   assertReadOnly) + apps_call_http_connector (GET via an N1 HTTP connector; with operations only their reading ones, ADR 0446) — handlers
    │                     #   standalone+tested. client.ts (ADR 0063): resolveMcpClient — resolves the Bearer header to
    │                     #   an access from app.mcp_client (hash lookup, expiry/revocation, throttled
    │                     #   last_used_at) plus the scope constants; the access travels as a parameter into every tool.
    │                     #   person.ts (ADR 0423): a person's agent — per call their view, level (never manager)
    │                     #   and readable tables (excluding those filtered by them); view-tools.ts: apps_list_views/
    │                     #   apps_query_view and apps_search_knowledge (ADR 0425) only for personal accesses, with their context.
    │                     #   audit.ts (ADR 0063): auditMcpCall — EVERY tool call into the audit_log, metrics instead of
    │                     #   payload; redactSqlLiterals masks the literals of the logged SQL.
    │                     #   opt-in.ts (resolveOptInApp/mcpJson): central gate for ALL data-reading/-writing
    │                     #   tools — app opt-in (AGENT_TOOLS_ENABLED) AND the access's app allowlist (reason forbidden). help-tool.ts (ADR 0060):
    │                     #   apps_help — building-block docs from app.help_doc (type index or full Markdown); platform docs,
    │                     #   hence deliberately without app opt-in (the route's token gate applies unchanged).
    │                     #   action-tools.ts (ADR 0254): apps_list_actions/apps_run_action/apps_rollback_run — only with
    │                     #   scope actions:invoke AND explicit apps; only page actions of the “immediate” level,
    │                     #   every call an ai_run (kind mcp, originator mcp:<name>#<id>) in the data run.
    │                     #   build-tools.ts (ADR 0427): building from outside — the build assortment from AGENT_TOOLS
    │                     #   (BAU_SORTIMENT; excluded items with a reason in BAU_AUSGESCHLOSSEN) as build_<name> plus
    │                     #   build_finish, only for a personal access with build approval (client.bauen);
    │                     #   bauAnleitung = MCP instructions from SYSTEM_PROMPT without the excluded items (ADR 0428).
    │                     #   Route /mcp (routes/mcp.ts), token-gated (APPS_MCP_TOKEN); from outside via the
    │                     #   frontend nginx (location = /mcp, ADR 0254).
    │                     #   Core's agent discovers new tools automatically via tools/list — no change in Core.
    ├── config-versioning.ts # writeVersionSnapshot()/listVersions()/getVersion() — shared
    │                     #   snapshot convention for action/report/workflow (G4, migration 024)
    ├── context.ts       # buildSystemContextTree() — ContextTree without an Express req (event/cron runs)
    ├── locale.ts        # Language (ADR 0589): instanceDefaultLocale() (DEFAULT_LOCALE), userLocale(person) for
    │                     #   work without a request, setUserLocale(); the one place for the language fallback;
    │                     #   instanceRegion()/instanceCurrency()/formatLocale() (ADR 0590)
    ├── records/         # App record store (ADR 0030; since ADR 0211 one table per collection):
    │                     #   record-page.ts (paging, footer metrics and — ADR 0429 — groups: buildRecordGroupSql,
    │                     #   queryRecordGroups; one kennzahlAusdruck for footer and group, also across formulas — ADR 0430),
    │                     #   record-pfade.ts (ADR 0430: paths along references as fields of the projection; ADR 0601: labels of resolved references),
    │                     #   formel-kennzahl.ts (ADR 0430: validate formula metrics — fields, people, type),
    │                     #   collection-table.ts (resolution <db_schema>.<collection>, read projection
    │                     #   recordSource, prepareRow, condition names, pg errors → field findings),
    │                     #   protection-error.ts (ADR 0320: AK001/AK002 of the protection trigger → findings, also for
    │                     #   general error handling; ADR 0406: AK003 of the status chain), collection-meta.ts
    │                     #   (meta: meaning, combinations, lock/retention, append-only, rules,
    │                     #   status chains; keepProtection, keepFachregeln), regeln.ts (ADR 0405: rules on the record
    │                     #   → CHECK via builder-shared/formel-sql, pre-count; ADR 0406: trigger morfira_ablauf),
    │                     #   geerbte-regeln.ts (ADR 0642: inherited rules whose field the new state does not know),
    │                     #   ddl.ts (DDL service, ADR 0212: saving the schema = changing the structure on ddlPool,
    │                     #   confirmLoss/409, bundles atomic, dropCollection, renameCollection, ensure*CollectionTables;
    │                     #   align protection triggers, reject loosening/structure/deleting for protected data — ADR 0320),
    │                     #   collection-rename.ts + sql-table-rename.ts (PURE, ADR 0235: name in configuration
    │                     #   at its form, in SQL replace-then-prove; target kind schema + sql-schema-rename.ts
    │                     #   for ADR 0269; renameSchemaInBundle: import into the new schema, ADR 0402), collection-usages.ts (places of use
    │                     #   across all apps — renaming and usage search), ddl-translate.ts (PURE, ADR 0237:
    │                     #   DDL → schema change, allowlist, schemaToDdl as the way back), ddl-script.ts
    │                     #   (plan/execution via the DDL service), console-write.ts (ADR 0238: action query
    │                     #   of the console as the write role — preview, confirmation, snapshot), backup-restore.ts
    │                     #   (ADR 0240: table from the backup as a snapshot, comparison, rows back), record-store.ts
    │                     #   (queryRecords incl. where/lookups/offset, upsert/delete/replaceCollection,
    │                     #   collection schema CRUD + assertUnique + resolveLookups), record-query.ts (pure
    │                     #   operator→SQL builder, tested), record-schema.ts (pure validateAndCoerce, mig. 038;
    │                     #   RecordValidationError carries STRUCTURED field findings, RecordRowError additionally
    │                     #   the record number — “nr: required” across 838 rows is otherwise a search task),
    │                     #   column-mapping.ts (PURE, ADR 0069: file column → field of the data model;
    │                     #   suggestColumnMapping guesses via field name/label/normalized form,
    │                     #   applyColumnMapping rewrites, checkColumnMapping reports required fields without a source),
    │                     #   schema-infer.ts (PURE schema derivation from sample rows/SQL columns — types,
    │                     #   select options, required, keyField candidate, anomalies; when in doubt `text`),
    │                     #   schema-infer-sources.ts (source connection: file parsers · introspectSchema ·
    │                     #   existing records — purely reading, delivers a proposal),
    │                     #   schema-impact.ts (impact measurement of a schema change against the real
    │                     #   data — on a type change the same calculation as the DDL service, type-conversion.ts),
    │                     #   type-conversion.ts (ADR 0267: convert values on a type change — readings,
    │                     #   recommendation, ambiguity; mapping via a pg_temp function in ALTER … USING),
    │                     #   field-types/ (field type seam, rule 15j: registry.ts + builtin.ts = the seven
    │                     #   shipped types including reference; record-schema.ts only dispatches now),
    │                     #   sample-data.ts (PURE: deterministic sample records from the schema,
    │                     #   field-name-aware, key prefix `sample-` instead of a schema marker),
    │                     #   datums-ausdruecke.ts (PURE: `{ $date: "today+3" }` → date, ADR 0390),
    │                     #   demo-daten.ts (shift all date fields of an app by N days, one
    │                     #   transaction, locked rows stay — ADR 0390; mark/count/remove demo
    │                     #   records via app.demo_record — ADR 0394),
    │                     #   reference-lookups.ts (PURE: derive lookups from the reference fields —
    │                     #   feeds the opt-in `resolveReferences` of the record data source),
    │                     #   reference-integrity.ts (who points to this record? — deletion warning,
    │                     #   advisory; only DECLARED references count)
    ├── file-parsers/    # File import seam (ADR 0030, rule 15g): registry.ts (registerFileParser),
    │                     #   parsers/{csv,json}.ts (pure), service.ts (importRecordsFromFile → replaceCollection),
    │                     #   zip-limits.ts (check the unpacked size of an XLSX before exceljs, ADR 0176)
    ├── audit-service.ts # logAudit()/audit() — write audit_log entries (phase 14, failure-tolerant;
                         #   device and evidence from the context, ADR 0328/0420)
    ├── oauth.ts         # OAuth authorization server for third-party agents (ADR 0426): discovery metadata, CIMD/DCR,
                         #   check request, consent ⇒ personal access, token (code+PKCE, rotating refresh)
    ├── mcp-bau.ts       # Build session for building from outside (ADR 0427): per access and app one open bracket with
                         #   ai_run + checkpoint (mcp_bau_sitzung, mig. 257), closes with build_finish or after
                         #   30 min of inactivity (initBauSitzungsWaechter); bauFreigabePruefen (admin only, in their session)
    ├── aufsicht.ts      # Shared oversight (ADR 0424): wartetAufMich (per app via offeneVorlagen/meineAufgaben,
                         #   plus items assigned by name without an app), inMeinemNamen (ai_run.verantwortlich),
                         #   ruecknahmeErlaubt, zugewieseneFreigabeEntscheiden — collects, no new permission rule;
                         #   zumStandVorher: build run back to its checkpoint, admins only (ADR 0428)
    ├── vorlagen.ts      # Agent proposes, human approves: create, open ones per person (E11), decide →
                         #   executes with frozen parameters in the name of the approver (ADR 0422)
    ├── betrieb-nachweis.ts # alsBetrieb(job, fn) — scheduled jobs in the name of operations: carrier system:<job>,
                         #   the operator (ops.betreiber) vouches for it (ADR 0420)
    ├── monitoring-service.ts # getMonitoringOverview()/getRunDetail() — read-only observability aggregate
    │                     #   over the run/audit tables (period allowlist + appId bind, R8, ADR 0024);
    │                     #   drill-down with identifier + the run's AI (admins only), laeufeMitKennung (ADR 0466)
    ├── app-create.ts    # createApplication() — create an app (schema, owner role, log); route
    │                     #   POST /api/admin/apps + tool create_app (ADR 0288)
    ├── app-personen.ts  # Check/set the app's people (meta.persons) → ${user.RECORD} (ADR 0393)
    ├── app-rename.ts    # renameApp() — rename an app's abbreviation/schema, everything that moves along in one
    │                     #   app_owner transaction; dryRun = plan (ADR 0269)
    ├── app-transfer.ts  # exportApp()/importApp() + replaceAppFromBundle() (in-place restore) + pure ID-remap helpers (app export/import, phase 15)
    │                     #   insertSampleRecords: template sample data resolves $date/$datetime against the instance day
    │                     #   and is marked as demo records (ADR 0401)
    ├── import-vertrauen.ts # “Import = inactive” (ADR 0174): what a file import creates deactivated + the import preview
    ├── template-share.ts # write/read a template file: version, checksum, unknown settings (ADR 0043, 0638)
    ├── beispieldaten.ts # which sample values of a template fit their tables — for import and preview (ADR 0638)
    ├── app-package.ts   # App WITH data as ZIP (ADR 0241): exportAppPackage() (cursor, point-in-time snapshot)/
    │                     #   importAppPackage() (new app, data in one transaction, references filled in afterward)/loadOrder()
    ├── upload-temp.ts   # receiveToTempFile(): large request body as a stream into a temporary file (limit → 413)
    ├── db-transfer.ts   # Import from an external DB (ADR 0233): type mapping, assignment, runTransfer() — one path for dialog and workflow step db_transfer
    ├── db-transfer-schedule.ts # reconcile regularly (ADR 0242): create a schedule workflow + db_transfer (check beforehand) and find it again per table
    ├── app-versioning.ts # createAppVersion()/listAppVersions()/restoreAppVersion() — app-WIDE versions
    ├── bestandteile.ts  # Morfira's built-in parts (ADR 0450): marker via `application.system_key`
    │                     #   (loaded at startup, aktiviereBestandteilSchutz from index.ts; without a built-in part
    │                     #   no lookup), bestandteilGeschuetzt() = the one 409 response for human and agent
    ├── werk-abgleich.ts # The built-in parts come with the version (ADR 0451): gleicheBestandteileAb() reads the
    │                     #   bundles from BESTANDTEILE_DIR (read, never imported), rewrites the Core host
    │                     #   (buendelMitInternemHost), checksum before the parse; create/raise/do nothing under
    │                     #   advisory lock, state in app.bestandteil_abgleich; Core keys from the environment
    │                     #   as app secrets (schreibeBestandteilGeheimnisseVorStart before listen). Never throws.
    ├── stand-erhalten.ts # What replaceAppFromBundle must not take (ADR 0451): personal layouts (every
    │                     #   rollback), on a release page/element permissions and variable values —
    │                     #   via page abbreviation + ref name (pattern ADR 0133), counting what cannot be matched
    ├── factory-state.ts # Factory state (ADR 0066): captureFactoryState()/diffAgainstFactory()/
    │                     #   resetPagesToFactory(). The shipped state is a MARKED
    │                     #   application_version entry (is_factory, mig. 109) — in the DB, because
    │                     #   bundles/ was not in the container image back then (for built-in parts it no longer applies, ADR 0451). The page-by-page reset remaps
    │                     #   index→id via app-transfer (layoutRemap/remapElementChildren) and carries
    │                     #   layout + UI rules along; pure diff logic (canonical/diffPages) tested.
    │                     #   (application_version, mig. 057): snapshot = export bundle + short/long text, restore via replaceAppFromBundle
    ├── fachrollen.ts    # App roles per app (ADR 0329): the only write path for app_role/app_role_member,
    │                     #   base roles fixed, device without a role, gibGrundrolle (creator, access request);
    │                     #   start page per role + bundle without members (fachrollenFuerBuendel/uebernimmFachrollen, ADR 0330)
    ├── seitenrecht/     # Page permission (ADR 0330): sichtbar.ts — sichtbareSeiten (the ONE decision, view =
    │                     #   locked pages + since ADR 0335 read-only pages from `meta.writeRoles`, `sichtAus`,
    │                     #   since ADR 0336 with `rollen`); element-recht.ts — elementSicht (permissions per element,
    │                     #   inheritance via container/fragment carriers, ohneVersteckteKinder);
    │                     #   inheritance to subpages, menueFuer, startseiteFuer, pruefeSeite (403),
    │                     #   sichtFuerFachrolle (MCP binding); elemente.ts — elementeDerSeiten (the ONE derivation
    │                     #   “what do the visible pages offer”, with fragments, ADR 0331); angebote.ts —
    │                     #   report/image/note attachment only via an element of a visible page;
    │                     #   tabellen.ts — write mask (ADR 0332): tabellenDerSeiten, create/change/
    │                     #   delete by kind, shown tables (schema, schema references), uploads;
    │                     #   rechte.ts — permissions overview + set page permission + hints (ADR 0333);
    │                     #   ansicht.ts — “view as role”: header X-Ansicht-Als, permission, write lock (ADR 0334);
    │                     #   routen-inventar.ts — every route outside /api/admin with a category (guards
    │                     #   seitenrecht-routen-inventar/-routen/-vererbung.test.ts)
    ├── auth/            # Auth provider registry (G3): types.ts (AuthIdentity/AuthProvider),
    │                     #   registry.ts (registerAuthProvider, AUTH_PROVIDER env),
    │                     #   providers/{konten,local,oidc,ldap}.ts (local accounts, dev login, code flow+PKCE, LDAP),
    │                     #   konten.ts (local accounts, ADR 0280: Argon2id, signing in with a brake, level/lock/password
    │                     #   end sessions, own password change; kind person/device, ADR 0328),
    │                     #   geraete.ts (shared device, ADR 0328: PIN policy, people of a device, PIN sign-in
    │                     #   with lock after 5 failed attempts per device+person, release by password; never admin),
    │                     #   revoked-tokens.ts (JWT revocation: jti + per user, revoked_token/revoked_user_session, closes SSE streams)
    │                     #   privileges.ts (permission level per request fresh from the issuing provider, ADR 0171)
    ├── actions/         # Action engine (phase 8): engine.ts (runAction), seiten-aktionen.ts (ADR 0253:
    │                     #   which actions the pages offer — check at the run route + contract),
    │                     #   verweis-parameter.ts (ADR 0606: a parameter means a record — name to key
    │                     #   when proposing, candidates for a search text, display value for the card),
    │                     #   registry.ts (registerStep/
    │                     #   getStepHandler), steps.ts (core step handlers incl. transform/aggregate),
    │                     #   transform-ops.ts (pure applyTransform/aggregateRows, tested), steps-records.ts
    │                     #   (upsert_record/delete_record → app record store, ADR 0030), macro-steps.ts
    │                     #   (generic `macro` runtime step expands action_step_type_manifest, G7 v2), steps-io.ts
    │                     #   (export/I-O steps, phase 17: http_request/send_email/excel_export/pdf_export),
    │                     #   webhook-token.ts (generate/hash inbound webhook token — only the hash is stored, ADR 0179),
    │                     #   webhook-signatur.ts (pure: signature check HMAC/token, timestamp tolerance, detect
    │                     #   handshake) + webhook-eingang.ts (read declaration, resolve secret, body/headers
    │                     #   for the event, log rejection/handshake, latest deliveries — ADR 0441),
    │                     #   steps-report.ts (render_report → PDF artifact via report-service), steps-ai.ts
    │                     #   (AI data steps ai_classify/extract/summarize + ai_generate free generation, R2),
    │                     #   steps-orchestration.ts + graph-executor.ts (invoke_action/for_each/try — sub-action
    │                     #   inline on the same transaction via executeActionSubgraph, cycle guard invokeStack,
    │                     #   try = SAVEPOINT error boundary success/error), steps-files.ts (import_file → parser seam,
    │                     #   save_resource → application_resource), steps-wasm.ts (wasm_transform →
    │                     #   skill WASM sandbox, ADR 0032/AL5), steps-remote.ts (remote_call → out-of-process
    │                     #   plugin service, ADR 0032/AL6), steps-documents.ts (load_resource/ocr_extract/
    │                     #   ai_vision_extract → scan processing via services/ai/document-extract.ts, ADR 0033),
    │                     #   steps-e-invoice.ts (e_invoice → services/e-invoice/, XML or ZUGFeRD as artifact, ADR 0315/0318; e_invoice_read, ADR 0319),
    │                     #   log step in steps.ts, step-types.ts, types.ts;
    │                     #   statement-check.ts (ADR 0641: PREPARE per query/write step as the app's write role, executes nothing),
    │                     #   authored-error.ts (ADR 0641: rejected SQL → finding of the data model with the field label)
    ├── connectors/      # External data sources (phase 9): service.ts (queryConnector/testConnector),
    │                     #   registry.ts (registerDriver/getDriver), guards.ts (assertReadOnly,
    │                     #   connectorPoolKey), drivers/{postgres,mysql,mssql,remote}.ts + sql-placeholders.ts
    │                     #   (pure $n→?/@pN translation for mysql/mssql; mariadb shares the mysql driver
    │                     #    (MySQL wire, no driver module of its own); remote = out-of-process driver,
    │                     #    AL6 connector variant: delegates read-only SQL via HTTP contract to a plugin service)
    ├── http-connectors/ # Declarative HTTP/REST connector descriptor (N1, ADR 0039): auth.ts (pure
    │                     #   applyAuth: auth union → header/query, token source injected; shared with the
    │                     #   mail paths: resolveOAuth2ClientRequest, openOAuth2Session, ADR 0438), build.ts
    │                     #   (buildHttpRequest/joinUrl, default token source, sendWithAuthRenewal),
    │                     #   openapi.ts (pure descriptorFromOpenApi: JSON OpenAPI → descriptor with secret
    │                     #   placeholders; oauth2+clientCredentials → oauth2_client), service.ts
    │                     #   (loadHttpConnector/testHttpConnector — SSRF guard + timeout; sends only via
    │                     #   sendViaConnector, 401 renewal), oauth2-client.ts (OAuth2 client credentials,
    │                     #   ADR 0435: token fetch without redirect, store in the process — key with
    │                     #   owner connector/mail (ADR 0438) —, single-flight,
    │                     #   assessment after 401 with a cool-down), oauth2-error.ts (OAuth2TokenError with
    │                     #   structured parts, fuerNichtAdmin), aktivierung.ts (pure
    │                     #   aktivierungsBefund: what the consent to switching on names, ADR 0353),
    │                     #   verwendung.ts
    │                     #   (findeConnectorVerwendungen: who names the identifier — deletion lock, ADR 0354),
    │                     #   request-secrets.ts (RequestSecrets: what is secret in a built request —
    │                     #   displayUrl/redact/redactError, the display version for everything except
    │                     #   sending, ADR 0437), oauth2-user.ts (connected account, `oauth2_user`, ADR 0442:
    │                     #   store of the connection — pgStore via application_http_connector_oauth +
    │                     #   _state, mig. 259 —, renewal with rotation, single-flight per connection,
    │                     #   invalid_grant ⇒ reconnect_required; sichere/uebertrageVerbindungen when
    │                     #   restoring an app version), oauth2-user-verbinden.ts (startConnect/
    │                     #   completeConnect/disconnect/connectionStatus: state bound to connector + admin,
    │                     #   callback key per connector, iss, PKCE S256, code exchange, account from the
    │                     #   id_token, revocation RFC 7009 only to the recorded address; hook for PUT/DELETE),
    │                     #   operation.ts (pure buildOperationRequest: operation +
    │                     #   values → finished request, encoding/types/missing values, ADR 0439),
    │                     #   operation-refs.ts (check references of the connector_call steps and of the data sources
    │                     #   to operations: saving, import, removing/changing an operation,
    │                     #   check_app — ADR 0440/0443), openapi-katalog.ts (index of large API descriptions:
    │                     #   fetch/upload, worker with limits, store 15 min, BM25 search, proposal —
    │                     #   ADR 0444) with openapi-werkstatt.ts (runs in the worker thread: parse JSON/YAML,
    │                     #   index, excerpt, proposal; without relative imports),
    │                     #   operation-stufe.ts (connector/operation for the risk level and the hint
    │                     #   “without approval”, as a run loads it now — ADR 0446), lese-werkzeug.ts
    │                     #   (leseAngebot/leseOperation: agents read on connectors with operations only
    │                     #   their reading ones, values verbatim — MCP + build assistant, ADR 0446),
    │                     #   aufruf-protokoll.ts (protokolliereAufruf per call of an operation, who from the
    │                     #   context, never values; zaehleQuellenAbruf bundles data sources per minute —
    │                     #   connector_aufruf, ADR 0446), aufruf-sicht.ts (calls for oversight and the
    │                     #   overview at the connector, including fetch in the cycle), agenten-quellen.ts
    │                     #   (pruefeQuelleFuerAgent: which data source an agent tool may execute —
    │                     #   test_data_source, debug_resolve_page, views; ADR 0446 § 4a),
    │                     #   vorlagen/ (connector templates,
    │                     #   ADR 0447: index.ts — factory templates, reading a file = foreign, preview/create always
    │                     #   inactive under the rules of the file import, export, origin at the connector (mig. 267);
    │                     #   werk/*.json — the factory templates, format `connector-template.ts` in zod-schemas;
    │                     #   skill-vorlagen.ts — templates of active skills from the manifest, checked on every
    │                     #   load like a file, ADR 0449). Alongside:
    │                     #   services/connector-call.ts (step connector_call of both engines + test run
    │                     #   of the administration, sends via runHttpStep, ADR 0440) and services/schritt-fehler.ts
    │                     #   (SchrittFehler: neutral message, kind + parts, remote system only in the parts;
    │                     #   stored as error_info — mig. 258) with schritt-fehler-sicht.ts (fehlerFuer:
    │                     #   remote system appended for admins only; without AppError so that the diagnosis loads it);
    │                     #   services/database-error.ts gives errors of the database the same parts (ADR 0641).
    │                     #   Used by the `api` data source (data-source.ts) via httpConnectorId — also
    │                     #   with a reading operation (data-sources/sources/api-operation.ts, ADR 0443).
    ├── intake/          # Document intake provider seam (ADR 0038 + 0040, mig. 075+077): registry.ts
    │                     #   (registerIntakeProvider/getIntakeProvider), providers/{imap,filesystem,webdav}.ts
    │                     #   (imap: imapflow+mailparser/UID-incremental, password or OAuth2 token via
    │                     #   XOAUTH2 from the service's session, ADR 0438; filesystem: mounted directory +
    │                     #   SMB race protection mtime+%%EOF; webdav: Nextcloud/ownCloud via webdav-client — all lazy,
    │                     #   file dedup via sync_state.seen; delete/move only in acknowledge after storing, ADR 0608),
    │                     #   providers/file-mime.ts (extension→MIME), mapping.ts
    │                     #   (pure intakeToResources), service.ts (pollIntake → writeResource + application_resource
    │                     #   + emit resource:uploaded/<targetEvent> + sync_state; intakeCredentials: password
    │                     #   or token session, errors only scrubbed; testIntake with stage token/login/protocol), poller.ts (initIntake/
    │                     #   stopIntake — only from index.ts, shared ticker, gated by features.intake;
    │                     #   intakeTick = one round without a timer, for tests)
    ├── retention/       # Deletion concept (ADR 0045, mig. 078): actions.ts (registerRetentionAction registry +
    │                     #   built-ins delete/archive/anonymize incl. record-history purge via app.history_purge_records;
    │                     #   protected data is never due (guard, ADR 0320); pure anonymizeValue/
    │                     #   anonymizeData; anonymize marks via anonymized_at + dueWhere), targets.ts (curated
    │                     #   SYSTEM_RETENTION_TARGETS catalog), runner.ts (previewPolicy/executePolicy/
    │                     #   runActivePolicies — in batches of 500 each in its own TX, retention_run log + audit +
    │                     #   retention:completed event; pure buildRecordDueQuery/cutoffDate), scheduler.ts
    │                     #   (initRetentionScheduler — daily at the retention.runHour hour,
    │                     #   only from index.ts, gated by features.retention)
    ├── scheduling/      # Shared daily scheduler (daily-scheduler.ts: createDailyScheduler +
    │                     #   parseRunHour) — minute ticker, fires once a day at the instance_setting
    │                     #   hour; used by retention (ADR 0045) and backup (ADR 0046)
    ├── backup/          # Backup scheduler (ADR 0046, mig. 079): service.ts (runBackup = pg_dump -Fc
    │                     #   of both schemas + resources tgz to BACKUP_DIR, layout-compatible with
    │                     #   scripts/backup.sh — restore.sh restores both kinds; without .env, MANIFEST
    │                     #   points that out; rotation backup.keep via pure selectBackupsToPrune,
    │                     #   in-process mutex, backup_run log + audit + backup:completed/:failed
    │                     #   events), scheduler.ts (initBackupScheduler — 2 a.m., BEFORE retention;
    │                     #   silent without BACKUP_DIR, gated by features.backups)
    ├── js-functions.ts  # Stored calculation rules (application_js_function, mig. 111, ADR 0068):
    │                     #   CRUD + test run + SHA-256 hash. The code is an ARTIFACT, not a step field —
    │                     #   agent code regenerated on every run would be the case described by
    │                     #   audit finding S-01, and “deterministic” only holds once it is frozen over
    │                     #   time. Deliberately NO pattern check of the source text: security lies
    │                     #   solely in the sandbox; a blocklist would be S-01 in a new form.
    ├── solver/           # Optimization models (application_solver_model, mig. 139, ADR 0147):
    │                     #   models.ts = CRUD + cross-reference check + canonicalized SHA-256 hash.
    │                     #   What is stored is the STRUCTURE (parameters/variables/constraints/objective),
    │                     #   never a runtime value — so that a language model can supply the values
    │                     #   without determining WHAT is calculated (the same lesson as ADR 0068,
    │                     #   there for code). The hash is formed over sorted keys:
    │                     #   a hash that moves with the same structure proves nothing.
    │                     #   compile.ts = structure + values -> ONE intermediate form (numbered
    │                     #   variables, linear groups, objective vector); four engines with four
    │                     #   readings would be four ways of understanding the same thing. run.ts = the
    │                     #   only place where an assignment becomes an answer (rows,
    │                     #   metrics, explanation). registry.ts = seam `registerSolverEngine`.
    │                     #   engines/ = greedy (universal, never `optimal`), assignment
    │                     #   (Kuhn-Munkres, exact for the pure 1:1 assignment, rejects with
    │                     #   sum constraints), local_search (seed-driven), shared.ts
    │                     #   (ONE feasibility definition for all — Hungarian otherwise reported
    │                     #   `optimal` for the unsolvable). values.ts = the three inflows of the values.
    │                     #   The PROMPT for the AI is not here but in zod-schemas
    │                     #   (solver-prompt.ts): generated from the structure so that it does not drift,
    │                     #   and exclusively via the PARAMETERS — constraints are never
    │                     #   in it (ADR 0149). Fetch via …/solver-models/:name/prompt.
    │                     #   The RUNTIME view (/apps/:appId/solver-models/:name/fields, ADR 0150)
    │                     #   deliberately hands out only the parameter declaration — never constraints,
    │                     #   variables or objective: whoever fills in the form should supply values,
    │                     #   not learn how the calculation is done. A guard checks the source text.
    │                     #   jobs.ts + reaper.ts + service-client.ts = the path to the solver SERVICE
    │                     #   (ADR 0151): one-time token per job instead of a user (R12 demands
    │                     #   one), atomic redemption, per-minute guard against the service
    │                     #   that never answers. Callback route: routes/solver.ts (token-gated like
    │                     #   the inbound webhook, but job-bound and one-time).
    ├── setup-status.ts  # Setup status: LLM connection / identity toward Core (act_as) /
    │                     #   embedder of the knowledge base (both only with Core, ADR 0155) / sign-in / backup /
    │                     #   alert recipients / first app (no built-in part counts) / Knowledge released
    │                     #   (warn as long as nobody except instance admins has a role, ADR 0453),
    │                     #   each ok|warn|todo with a target path. Deliberately SEPARATE
    │                     #   from ops/status.ts: that one is the CONTINUOUS monitoring of a running instance (disk,
    │                     #   backup age, error rates), this one is the SETUP — questions that are
    │                     #   answered exactly once. Replaces the terminal instructions at the end of install.sh.
    │                     #   Route GET /api/admin/operations/setup; UI: AdminSetup (tab in the monitoring
    │                     #   bundle) + app-independent page /setup + banner on the StartScreen.
    │                     #   `warn` does NOT count as open (a dev login in an evaluation environment
    │                     #   is a deliberate choice, not a forgotten step). Guard: setup-status.test.ts
    │                     #   Sign-in and alert recipients share their assessment with betriebs-check/ (ADR 0376).
    ├── betreuung/       # Remote care (ADR 0513): statusbericht.ts —
    │                     #   baueStatusbericht (pure, allowlist: only numbers/timestamps/keys, never
    │                     #   detail/alert text/error message/route/names), erzeugeStatusbericht (fetches the
    │                     #   sources, checks against statusberichtSchema from @morfira/zod-schemas), fehlerArt,
    │                     #   fehlerBereich, kontenStufe; identifier of the instance in `betreuung.instanz`.
    │                     #   Route GET /api/admin/operations/statusbericht; UI AdminStatusbericht (tab
    │                     #   `betreuung` in Operations › Health). Guard: statusbericht-vertrag.test.ts
    │                     #   betreuer.ts (ADR 0514, mig. 293): create/list/revoke caretakers, token
    │                     #   `mfb_…` only as a hash, betreuerZumToken, notiereAbruf (counter). plugin-text.ts:
    │                     #   alsPluginText (monitoring plugin line, only from the report). Entry
    │                     #   routes/betreuung.ts (GET /api/betreuung/status, module → token → permission),
    │                     #   administration routes/admin/betreuung.ts (/api/admin/betreuer); check scripts in
    │                     #   apps/frontend/public/betreuung/. Guards: betreuung-zugang.test.ts,
    │                     #   check-skript.test.ts (frontend)
    │                     #   support-bundle.ts (ADR 0515): baueNeutralesBundle/baueProtokollBundle (pure),
    │                     #   erzeugeSupportBundle (checked against the schema); routes GET /api/admin/support-bundle
    │                     #   and GET /api/betreuung/bundle (bundle:read). Guard: support-bundle.test.ts
    │                     #   push.ts (ADR 0516, mig. 294): richtePushEin (secret in memory), sendePush
    │                     #   (signed X-Hub-Signature-256, guardedFetch), pushRunde/pushAlarm,
    │                     #   startBetreuungPush (index.ts only). Guard: betreuung-push.test.ts
    │                     #   leitstand.ts (ADR 0517, mig. 295): create/revoke entries, empfangeMeldung
    │                     #   (token → signature → contract → time window → replay → binding), state
    │                     #   (stale after 45 min). Entry routes/leitstand.ts, administration
    │                     #   routes/admin/leitstand.ts; UI AdminLeitstand + StatusberichtAnsicht. Guard: leitstand.test.ts
    │                     #   totp.ts (ADR 0518): TOTP per RFC 6238 (pure). wartung.ts: set up factor,
    │                     #   open/close window, fuehreHandlungAus (factor → window → action → code →
    │                     #   EXECUTION), log in betreuer_handlung (mig. 296). Guard: wartungsfenster.test.ts
    │                     #   rueckweg.ts (ADR 0519): job for the host timer scripts/rueckweg.sh
    │                     #   (<BACKUP_DIR>/auftraege, fixed list, heartbeat). Guard: rueckweg*.test.ts
    ├── betriebs-check/  # Operations check (ADR 0376): register.ts (registerBetriebsCheck, deadline per check,
    │                     #   throwing/hanging ⇒ `unbekannt`, traffic light + sorting), pruefungen.ts (the built-in
    │                     #   checks, registration on import via index.ts), bewertungen.ts (pure,
    │                     #   shared with setup-status.ts: devLoginAktiv, bewerteAlarmEmpfaenger, bewerteHttps),
    │                     #   start-warnungen.ts (index.ts keeps collectKeyWarnings). Route GET
    │                     #   /api/admin/operations/check; UI AdminBetriebsCheck (first tab in the Operations bundle)
    │                     #   + banner on the StartScreen + counter in the menu (nav-status reads betriebsCheckStand,
    │                     #   interim state 5 min). connector-konten.ts: check connectorKonten (active
    │                     #   REST API with a connected account, unconnected/needs reconnecting, ADR 0442).
    │                     #   bestandteile.ts: check bestandteile (reconciliation of the built-in parts, ADR 0451 —
    │                     #   error/“still running”/missing Core key, never ok without a line from this startup).
    │                     #   Guard: betriebs-check.test.ts
    │                     #   Host reports (ADR 0377) live in ops/host-meldungen.ts: <BACKUP_DIR>/meldungen/
    │                     #   <job>.json, written by host jobs via docker exec (Synology: sicherung-extern,
    │                     #   scripts/meldung-updates.sh: updates with `werte`). Phase 2 (ADR 0378):
    │                     #   bewertungen-phase2.ts (pure: Morfira version, operating system, certificate),
    │                     #   ops/zertifikat.ts (TLS to the own https origin). Guard: betriebs-check-phase2.test.ts
    │                     #   Root of the own CA (ADR 0584): bewertungen-wurzel.ts (pure), ops/wurzelzertifikat.ts
    │                     #   (/morfira-root.crt, chain with this root, remembered fingerprint tls.wurzel). Guard:
    │                     #   wurzelzertifikat.test.ts
    │                     #   Core (ADR 0464, topic `core`): core-bewertung.ts (pure, without registration —
    │                     #   CORE_PRUEFUNGEN Core check → item/severity/page, coreZiel from the outline,
    │                     #   coreAusfaelle also for the alert `core-zustand`), core-pruefungen.ts (coreErreichbar
    │                     #   + one item per check, one shared query via ai/core-status.ts, `operations`
    │                     #   with network probes from Core's cache, Core ADR-064/072; without Core `entfaellt`).
    │                     #   Guard: betriebs-check-core.test.ts
    │                     #   Measured values (ADR 0513): CheckBefund.werte (only numbers/booleans under
    │                     #   keys) — go into the status report; `detail` stays in the instance.
    │                     #   Notifications (ADR 0465): ops/core-ereignisse.ts (fetch Core's events every
    │                     #   minute, `core_ereignis`, handling per CORE_EREIGNIS_BEHANDLUNG — alert,
    │                     #   message to instance admins, log; debouncing via the table),
    │                     #   ops/alarm-empfaenger.ts (recipient list ops.alertEmails, old form readable),
    │                     #   ops/benachrichtigungen.ts (“Who gets what?”). Guards: core-ereignisse.test.ts,
    │                     #   core-ereignisse-pg.test.ts
    ├── skills/sandbox/  # wasm-runner.ts (pure WASM transform, EMPTY import set — only env.memory) and
    │                     #   js-runner.ts (QuickJS-in-WASM for js_transform, ADR 0068). Two runners, because the
    │                     #   QuickJS module brings 19 Emscripten imports and the strict import set of the
    │                     #   WASM path would have to be loosened for it. Both: worker thread + hard limits.
    │                     #   For the JS runner the worker is MANDATORY — after a stack overflow
    │                     #   QuickJS' dispose() aborts uncatchably and took the process down with it in the spike; likewise the
    │                     #   deadline interrupt (a memory limit does not stop an infinite loop).
    │                     #   worker-slots.ts: process-wide semaphore before EVERY worker start
    │                     #   (SANDBOX_MAX_WORKERS, bounded queue, ADR 0176).
    ├── secrets/         # Secrets provider seam (G1): service.ts (resolveSecret/parseSecretRef +
    │                     #   setSecret/listSecrets/deleteSecret), registry.ts (registerSecretProvider),
    │                     #   crypto.ts (AES-256-GCM, SECRETS_KEY), providers/{env,db}.ts
    ├── workflows/       # Workflow engine (phase 11): engine.ts (startWorkflow + resumeWorkflowRun with
    │                     #   optional data output), automatik-herkunft.ts (agent_stand/eingeschaltet on
    │                     #   workflow and action — who built as an agent, who switched on; ADR 0448), registry.ts, steps.ts (step types in 5 categories —
    │                     #   control/data/integration/AI/orchestration; data/IO/AI steps use the
    │                     #   shared helpers transform-ops/validate-ops/http-fetch/email/report-service/ai/
    │                     #   data-enrich — no engine special case, ADR 0019), assignment.ts (canActOnStep —
    │                     #   step assignment), interaction.ts (buildInteractionColumns/applyInteractionOutput —
    │                     #   user_interaction step, ADR 0037), event-bus.ts (emit/subscribe +
    │                     #   matchesEventPattern), triggers.ts (initWorkflowTriggers — only from index.ts, never createApp/tests)
    │                     #   wartepunkte.ts (wartepunktBruch/wartendeLaeufeSichern — does the version carry the wait point
    │                     #   of waiting runs? Check on resume and storage lock, ADR 0309)
    │                     #   lauf-gedaechtnis.ts (protokollWert/variablenAbbild/variablenUnterschied — final state and
    │                     #   difference per step as an image, files without content, ADR 0414)
    │                     #   aufgabe.ts (task = waiting user_interaction node through its contract:
    │                     #   taskView/checkTaskReturn/taskVisibleFiles — the only place where run data reaches
    │                     #   a page, ADR 0415), lauf-dateien.ts (run storage: dateienAuslagern at the
    │                     #   wait point, dateienEinlesen on resume, upload/download, ADR 0415),
    │                     #   meine-aufgaben.ts (actingUserInApp with app roles, meineAufgaben, laufProtokoll —
    │                     #   ADR 0416), aufgaben-meldung.ts (aufgabeMelden: notification on assignment),
    │                     #   fristen.ts (deadline guard: overdue edge or one-time reminder, ADR 0417)
    │                     #   abfrage/ (polling trigger `poll`, ADR 0445, mig. 263): kern.ts (pure: what is new,
    │                     #   mark/watch list, backing off, error kind, fingerprint, start variables), abruf.ts (via
    │                     #   runOperation/runHttpStep; delta round with stored follow-up address), speicher.ts
    │                     #   (state table: lock + fencing, runs and state in one transaction, log),
    │                     #   poller.ts (ticker from initWorkflowTriggers, abfrageAusfuehren, start created runs),
    │                     #   verweise.ts (storage check and OPERATION_IN_USE locations); plus
    │                     #   services/prozess.ts (identifier of this backend process, heartbeat deadline — orphaned
    │                     #   runs and locks, ADR 0445 M4/K5)
    │                     #   Persistent event log (P3.8r, mig. 071): services/events/event-log.ts attaches via
    │                     #   subscribeWorkflowEvents a subscriber that writes every event durably into application_event
    │                     #   (the event bus stays pure) — initEventLog() only from index.ts; read-only GET /api/admin/events;
    │                     #   keys that an event marks as `unprotokolliert` (webhook body), only as placeholders (ADR 0441)
    ├── skills/          # Skill model (agentic low code, level A+B / ADR 0032): seam-registry.ts
    │                     #   (registerSkillSeam — the skill mechanism is itself a seam), seams/
    │                     #   {element-type,action-step-macro}.ts (declarative apply/remove via the
    │                     #   existing manifest tables), manifest.ts (pure parseSkillManifest),
    │                     #   capabilities.ts (pure: step→capability, used⊆declared⊆held,
    │                     #   runtime grant check; B/AL3), signature.ts (pure Ed25519 provenance, B/AL4),
    │                     #   catalog.ts (locally seedable skill catalog, B/AL4), seams/transform-fn.ts +
    │                     #   sandbox/wasm-runner.ts (WASM sandbox: worker thread/timeout/memory cap/empty
    │                     #   imports for pure transforms, C/AL5), seams/remote-step.ts (out-of-process
    │                     #   plugin service, C/AL6 — adapter in actions/steps-remote.ts), seams/build-time-plugin.ts
    │                     #   (declares a dependency on a loaded in-process plugin, C/AL7), seams/http-connector.ts
    │                     #   (delivers connector templates, creates nothing; hook `pruefen`, ADR 0449), beispiele/
    │                     #   (beispiel-konnektor.skill.json — pattern for IT service providers, in the catalog), service.ts (install/
    │                     #   activate/deactivate/uninstall/update/restore/approve — transactional, no eval)
    ├── plugins/         # Build-time plugin loader (agentic low code, C/AL7, ADR 0003/0032): types.ts
    │                     #   (BuildTimePlugin contract + curated PluginRegistrationApi), registry.ts
    │                     #   (loaded plugins, pure index), loader.ts (loadBuildTimePlugins — only from
    │                     #   index.ts at startup, BACKEND_PLUGINS, dynamic import, fail-fast)
    └── ai/              # AI (phase 16 + G2): agenten-automatik.ts (what runs without humans and what an
                         #   agent may switch on of it: workflowWirkung/aktionsWirkung = deriveActionRisk,
                         #   ohneMenschenErreichbar, bindungsProblem — ADR 0448), providers/ (LLM provider registry: neutral
                         #   LlmProvider contract + registerLlmProvider + anthropic driver +
                         #   openai-compatible driver (Morfira Core/any OpenAI-compatible gateway, plain fetch)),
                         #   llm-client.ts (provider-neutral facade, selection via the connection — and the ONE
                         #     counting point: every model call writes an ai_usage row, ADR 0180, including
                         #     cost at call time, ADR 0182, and the PII protection for external
                         #     connections before sending, ADR 0186/0255),
                         #   pii-schutz.ts (PII protection ADR 0255: per connection pseudonymize/redact/block/measure,
                         #     placeholders ⟦TYPE_n⟧, mapping per AI run in memory only, back-translation of
                         #     text/stream/tool arguments, signed thinking blocks untouched, failure is loud),
                         #   pii-messung.ts (record form, upper limit PII_MESS_GRENZE, error counter, ADR 0186),
                         #   ai-pii-sicht.ts (report “Personal data sent to external connections”, ADR 0186),
                         #   cost-bearer.ts (cost bearer context via AsyncLocalStorage: set by requireAuth,
                         #     runAction, the workflow engine; runInAiRun assigns calls to their ai_run bracket;
                         #     also carries the evidence — verantwortlich/ausfuehrend, inherited rather than replaced,
                         #     nachweisLuecken counts write operations without a responsible party, ADR 0420),
                         #   ai-usage.ts (write the usage record + “AI usage” view: today/30 days per app,
                         #     cost bearer, kind, model, daily trend in the instance time zone, ADR 0180),
                         #   ai-cost.ts (AI costs, ADR 0182: kostenErmitteln — reported before price list before none —,
                         #     price list ai_price, rates ai_exchange_rate, instance currency ai.cost.currency,
                         #     umrechnen (without a rate kept separate, never 0), recalculation with preview),
                         #   ai-budget.ts (AI quota, ADR 0181: maintain rules + assertWithinAiBudget —
                         #     the checkpoint before every model call, called only from llm-client.ts;
                         #     strictest rule, 429 AI_BUDGET_EXHAUSTED, debounced ops:alert,
                         #     withAiBudgetNotice for the hint of the runtime routes),
                         #   ai-runs.ts (the bracket around an AI run, ai_run — ADR 0120/0176),
                         #   ki-nutzung.ts (where an app uses AI: modellBezuege across elements/fragments/
                         #     actions/reports, runtime verdict per place, unused releases,
                         #     quota of the app — ADR 0471),
                         #   app-standards.ts (model defaults per app: ai.app.<id>.default_model[.<fn>],
                         #     appDefaultModelFor — the app level of the chain, ADR 0470), ai-functions.ts
                         #     (AI functions + inheritance, shared by llm-client and app-standards),
                         #   standard-ueberdeckung.ts (which model defaults with a different @slug override the
                         #     applicable default connection — for the hint on the connection page, ADR 0467),
                         #   core-status.ts (status query to Morfira Core for the setup status:
                         #     does the key carry act_as? does every knowledge base search by meaning? — ADR 0155),
                         #   core-kosten.ts (AI costs without double counting, ADR 0463: fetches Core's own runs
                         #     via GET /v1/morfira/usage — mark = latest Core row, ON CONFLICT,
                         #     ticker every 5 min, POST …/ai-usage/core-import; nothing without Core),
                         #   replacement-advisor.ts (AI replacement assistant: proposes ai_* steps for manual steps; purely heuristic/read-only via GET /api/admin/actions/:id/ai-suggestions, proactively visible in the action builder via features/admin/AiSuggestionsPanel — P2.4),
                         #   data-enrich.ts (shared classify/extract/summarizeRows — action+workflow AI steps;
                         #     onlySchemaFields: model output only onto the schema keys, ADR 0172),
                         #   element-context-sources.ts + element-model.ts (runtime AI: context sources and
                         #     permitted model from the stored element configuration, ADR 0162/0172),
                         #   document-extract.ts (scan→data, ADR 0033: extractDocumentText OCR via tesseract.js/pdf-parse,
                         #     extractDocumentFields vision LLM — shared for load_resource/ocr_extract/ai_vision_extract steps),
                         #   tools.ts (validated tools, no raw write — overview/inspect
                         #   get_app_overview (app meta+pages/elements+collections+actions+workflows in one call) +
                         #   list_collections/describe_collection/list_page_elements/list_actions/list_workflows,
                         #   edit update_element/update_page + layout_page (semantic sections→all breakpoints)
                         #   + set_app_theme (app-scoped+audit), plus list_app_templates +
                         #   suggest_ai_replacements),
                         #   tools-daten.ts (ADR 0252: write_record/run_action — change records, tiered
                         #     by deriveActionRisk, deleting/side effects only with a code, only in the data run;
                         #     ADR 0390: $date/$datetime expressions, shift_demo_dates with a code; ADR 0446:
                         #     level with the connector as of now, limit “reading operations only”),
                         #   kanonisch.ts (ADR 0642: JSON with sorted keys, basis of the confirmation codes),
                         #   neu-definieren.ts (PURE, ADR 0642: define_collection keeps what is not named, names what went),
                         #   tools-connector-lesen.ts (ADR 0446: read_connector_operation — reading
                         #     operations of a connector; assertKeinFreierPfad for test_data_source),
                         #   tools-rechte.ts (ADR 0333: list_access, set_page_roles, save_role — no people);
                         #   tools-blick.ts + blick-befunde.ts (ADR 0396: look_at_page — open a page in the “Blick” service
                         #     as the human of the run, assess raw values into findings, text for the model);
                         #   bild-regel.ts + bild-an-modell.ts + bild-pruefliste.ts (ADR 0490: may a
                         #     photo go to the connection, image channel of the run with cap and fallback,
                         #     accompanying text, checklist condensate from pruefliste-v2.json);
                         #   abnahme.ts (ADR 0398: acceptance of the platform after the build — look at changed
                         #     pages, play back once, note under the answer);
                         #   tools-aufbau.ts (ADR 0285/0286: layoutSicht for list_page_elements,
                         #     list_reports/get_report, set_navigation + listPagesSicht — menu tree, icons, start page),
                         #   tools-helfer.ts (reqAppId/capJson, shared without a circular import),
                         #   bestandteil-werkzeuge.ts (ADR 0450: every tool classified — builds/
                         #     operator/reads/instance; before the handler in agent.ts and mcp/build-tools.ts),
                         #   layout-defaults.ts (pure: type-aware slot sizes + size constraints
                         #     + row packer placeElement for add_element — design defaults phase 0, ADR 0016),
                         #   layout-composer.ts (pure: composePageLayout — section grammar → grid v3 layouts
                         #     for default/tablet/mobile, layout grammar phase 1, ADR 0016;
                         #     ADR 0391: linter-free via property check),
                         #   layout-befunde.ts (ADR 0391: design linter findings + counter-proposal in the
                         #     answer of layout_page), design-meldung.ts (German repair texts per
                         #     design finding, shared by builder-validate and layout-befunde),
                         #   action-sql-findings.ts (ADR 0641: SQL findings of the actions for check_app and
                         #     as sqlProblems in the answer of create_action/update_action),
                         #   page-archetypes.ts (page patterns as registry data for layout_page),
                         #   theme-presets.ts (curated theme palettes as data for set_app_theme, ADR 0007/0016),
                         #   agent.ts (builder tool loop),
                         #   chat.ts (runtime chat), system-prompt.ts, conversations.ts (threads of the
                         #   admin assistant per admin, E2/ADR 0086); skill-fed runtime agent
                         #   (ADR 0032/AL8): skill-tools.ts (dynamic tool composition from active
                         #   skill macros), skill-runtime.ts (runSkillMacro — a macro on its own TX,
                         #   AL3 grant check + audit + dry-run; tool inputs are values, ADR 0184),
                         #   runtime-agent.ts (tool loop, RBAC editor)
```

> Router mounts are defined in `app.ts`; the order there is authoritative. `notFoundHandler` + `errorHandler` must stay registered **last**. New routes are sorted into an existing router, not added as a loose router next to it.
## “Blick” service (`apps/blick/`, ADR 0396)

A workspace package of its own with its own image (overlay `docker-compose.morfira.blick.yml`, only in the network
`blick-net` with no outbound access). `server.ts` — `POST /blick`, `GET /health`, at most two Blick runs at once;
`blick.ts` — validate the request (paths only), open the page as the human would, wait for `data-page-ready`,
abort foreign origins, take filling elements and failed sources from the page response;
`roh-messung.ts` — runs in the browser (no imports): whitespace, inner overflow, tap targets (with kind,
location and `ref`, ADR 0397), word wraps. `fonts-local.conf` — `sans-serif`/`system-ui` = Liberation Sans
(ADR 0397). Browser test via `pnpm test:blick`.

## Frontend Structure (`apps/frontend/src/`)

```
src/
├── main.tsx                    # App bootstrap (TanStack Router + Query providers)
├── router.tsx                  # Route tree
├── index.css                   # Tailwind entry
├── lib/
│   ├── api-client.ts           # Fetch wrapper — unwraps { data } / throws ApiClientError
│   │                           #   (code, details, status, requestId)
│   ├── resource-links.ts       # Click guard: loads links to /api/resources/… with a token — retained
│   │                           #   files are not available without signing in (ADR 0320); installed in main.tsx
│   ├── record-issue-text.ts    # PURE: a finding of the data model as a sentence, for form, cell and
│   │                           #   run message (ADR 0641)
│   ├── api-error-text.ts       # PURE: error → message + RECOMMENDED ACTION + diagnostic code
│   │                           #   (ADR 0069). Translates schema issues/read errors via their
│   │                           #   `code`, not via the English server message; correlation id
│   │                           #   only where the user cannot do anything about it. Display:
│   │                           #   features/admin/ErrorNotice.tsx
│   ├── i18n.ts                 # i18next init (languages from the manifest, ADR 0026); the detector notices nothing
│   ├── locale-preferences.ts   # PURE: which language applies — chooseLocale/applyLocalePreferences (ADR 0589)
│   ├── format-locale.ts        # Formatting with language plus region (en + DE → en-DE) and instance currency:
│   │                           #   useFormatLocale(), currentFormatLocale(), currentCurrency() (ADR 0590)
│   ├── local-id.ts             # Id for client-local purposes (flow nodes/edges). crypto.randomUUID
│   │                           #   exists ONLY in a secure context; over HTTP in the LAN it is missing — exactly
│   │                           #   the normal case of an on-prem instance without a certificate (rule 30a)
│   └── clipboard.ts            # Copy with an execCommand fallback (navigator.clipboard is
│                               #   also secure-context-only) — reports WHETHER it worked
├── stores/
│   └── auth-store.ts           # Zustand auth state (token, user)
└── features/
    ├── auth/                   # LoginPage; GeraetPage + geraet-pin.ts (person selection on a shared device, ADR 0328)
    ├── shell/                  # AppShell, AppNav, AppSwitcherModes (chrome around pages);
    │                           #   assistent-knoepfe.ts (which assistant buttons: with the switch on
    │                           #   only the bar, with the scope “this app”, ADR 0605);
    │                           #   **Layout arrangement:** The SYSTEM LOGO (without a custom one, the Morfira
    │                           #   mark /favicon.svg, SystemMarke.tsx) sits at the very top left — in the
    │                           #   app bar, without a bar in front of the name above the page menu (ADR 0472;
    │                           #   it belongs to the instance, not to the content) and leads
    │                           #   back to the start screen; the per-app HEADER IMAGE sits at its former
    │                           #   place in the header (previously absolutely centered,
    │                           #   which looked off with wide toolbars).
    │                           #   AppSwitcherModes.tsx = five presentations of the app selection, chosen
    │                           #   via the instance-wide setting `ui.app_switcher`: sidebar (tile
    │                           #   bar on the left, default/previous behavior), sidebar-wide (with names),
    │                           #   dropdown (above the menu — then the menu column also carries the
    │                           #   selection), tabs (tabs in the header), none (start screen only).
    │                           #   Every mode renders THE SAME list (the customer's apps, kundenApps);
    │                           #   none hides apps. fester-einstieg.ts + FesterEinstieg.tsx = the
    │                           #   fixed entry for Knowledge (ADR 0453, place since ADR 0472): einstiegsOrt
    │                           #   (modus) — bar at the bottom above the instance icon with a divider, tabs
    │                           #   first tab, dropdown/none row at the bottom of the menu column above
    │                           #   “Manage instance” (menueFussClass); never in the list of apps.
    │                           #   nav-collapse.ts = pure collapse logic of the menu (no ADR, rule: an
    │                           #   entry disappears as soon as ANY ancestor is closed — not only the
    │                           #   direct parent); the mode is attached as `meta.collapseMode` to the
    │                           #   PARENT page, initial state from the configuration, after that the
    │                           #   user's click wins. `badgeCount` = counter on the entry (ADR 0192; collapsed
    │                           #   with the sum of the subpages), source: GET /apps/:appId/nav-counts.
    │                           #   start-page.ts = start page of an app (ADR 0190; since ADR 0330 /nav names
    │                           #   it per person: app role, otherwise app, only if visible; otherwise the
    │                           #   first menu page) + mergeAppMeta (app form keeps foreign fields).
    │                           #   start-app.ts = which app `/` opens (ADR 0352): ui.start_app if
    │                           #   it is in the person's app list (Knowledge too), otherwise the first
    │                           #   app of the customer, for non-admins excluding Knowledge (ADR 0453).
    │                           #   mobile-nav.ts = menu column below md as an overlay (ADR 0191), tools
    │                           #   behind “More” (ADR 0194), row of the fixed entry (ADR 0453), title in tabs
    │                           #   mode + divider of the bar (ADR 0454). KeinZugang.tsx = notice under /<app>
    │                           #   and /<app>/<page> when the app is not in the person's list (ADR 0454).
    │                           #   ShareTargetPage/share-target.ts = /teilen
    │                           #   forwards shared content to the page with meta.shareTarget (ADR 0193).
    │                           #   OAuthZustimmung = /oauth/authorize, consent for a foreign agent (ADR 0426).
    │                           #   ConnectorOAuthCallback = /oauth/connector-callback/<key>, callback page
    │                           #   of connecting a connector (outside the sign-in gate: remembers code/state before
    │                           #   the login redirect, completes when signed in; ADR 0442).
    │                           #   AppNav takes `embedded` when the shell provides the column;
    │                           #   AppNav renders a MULTI-LEVEL menu (tree from application_page.parent_id,
    │                           #   depth indentation via page-editor/page-tree.flattenTree); pages with
    │                           #   meta.showInMenu===false are hidden (reachable only via link);
    │                           #   pages without a page permission (meta.roles, ADR 0330) are not delivered by /nav at all;
    │                           #   theme-vars.ts (G5: meta.theme → --app-accent/logo, pure+tested);
    │                           #   shellStyle = shell of the INSTANCE (style + color setting) via resolveShell from
    │                           #   builder-shared/shell.ts; shell colors only from roles --shell-*/--kopf-*
    │                           #   in index.css; frame + content area (rahmenFlaecheClass, data-shell-*)
    │                           #   (ADR 0537–0539).
    │                           #   **Header in three zones (ADR 0338):** search field · build tools
    │                           #   (outlined block: View as, AI assistant, inspection) · user
    │                           #   assistant, HilfeMenue (Help center + Session & diagnostics), bell,
    │                           #   KontoMenue (initials; light/dark, language, “Account & permissions …”,
    │                           #   Sign out). HeaderMenu.tsx = shared dropdown menu; kopfzeile.ts =
    │                           #   istApple (⌘K vs. Ctrl K).
    │                           #   UserInfoModal (via the KontoMenue → tab pop-up Profile/
    │                           #   Permissions/Settings incl. dark mode+language+sign out; logic pure
    │                           #   in user-display.ts, tested; tab “Agents” = AgentenZugaenge.tsx + AgentEinbinden.tsx/einbindung.ts (integration per client, ADR 0425), access
    │                           #   for one's own agent, only with the instance switch, ADR 0423);
    │                           #   features/aufsicht/: AufsichtPage (/aufsicht) + AufsichtKnopf (header, counter),
    │                           #   ConnectorAufrufe + AufrufTabelle (connector calls, ADR 0446; the table is also used
    │                           #   by admin/ConnectorAufrufUebersicht on the REST connector),
    │                           #   features/verwaltung/ (ADR 0432): Administration as a mode of the sidebar —
    │                           #   register.ts (menu items, entry target per level), modus.ts (mode from the
    │                           #   address + context), VerwaltungNav (bar in the mode), VerwaltungEinstiege
    │                           #   (“Manage”, instance icon, header title), VerwaltungRahmen (path + title
    │                           #   above the tab bar), use-nav-status.ts (counters); NavCount.tsx (shell/);
    │                           #   overview per level (ADR 0433): VerwaltungUebersicht (permissions gate),
    │                           #   UebersichtApp/UebersichtInstanz, UebersichtTeile (value, notices, tiles),
    │                           #   uebersicht-quellen.ts (queries of the tabs, same query keys);
    │                           #   instance level without an app (ADR 0434): weiterleitungen.ts (UMGEZOGEN + routes
    │                           #   of the old addresses), rueckweg.ts (most recently opened app per tab, return path);
    │                           #   Core administration in the Administration (ADR 0452): section “AI & knowledge” in the
    │                           #   register (entries from BESTANDTEIL_EINTRAEGE, @morfira/zod-schemas, plus
    │                           #   the mixed entry “AI models” /admin-global/ai-models, ADR 0462),
    │                           #   bestandteil-routen.tsx (per pure entry /admin-global/ai-…),
    │                           #   BestandteilEintragSeite (frame + tab bar), BestandteilReiter (ADR 0461:
    │                           #   a page of a built-in part as a tab — app from GET /api/admin/bestandteile
    │                           #   and a notice per tab, also in mixed entries), reiter-aliasse.ts (old
    │                           #   ?tab= → new location, ADR 0461; mapping page → (entry, tab) =
    │                           #   BESTANDTEIL_SEITEN_ORTE), coreConsoleRouten in weiterleitungen.ts
    │                           #   (/core-console[/<page>] → tab); shared/anwender-apps.ts (three
    │                           #   lists: kundenApps without built-in parts, anwenderApps without the
    │                           #   Core administration, festeEinstiege = Knowledge — ADR 0452/0453, guard
    │                           #   anwender-apps.test.ts); shared/app-name.ts (appAnzeigeName: a built-in part
    │                           #   is called what the product calls it — ADR 0454); UebersichtInstanz shows “Knowledge not yet
    │                           #   shared with anyone” from the setup step `wissen` (ADR 0453);
    │                           #   ADR 0424;
    │                           #   Inspection button (ScanSearch, isAdmin only) toggles the runtime inspection mode
    │                           #   (stores/inspect-store.ts) → ElementWrapper shows a magnifier button per element
    │                           #   (ScanSearch, no gear) that opens the element view (features/diagnose/ElementBlick.tsx);
    │                           #   from there “Open in builder” jumps into the page builder + preselects the element
    │                           #   (EditorShell consumes pendingSelect) — on built-in parts diagnosis only (ADR 0142, 0452);
    │                           #   the button sits ABOVE the element (bottom-full) so that it does not cover its content —
    │                           #   for that, LayoutGrid removes the clipping of the grid cell in the mode (guard: inspect-overlay.test.tsx);
    │                           #   in addition the PageRenderer then loads with ?debug=1 and, via
    │                           #   page-viewer/inspect-logger.ts, writes structured output to the browser console
    │                           #   (context variables, executed SQL+$n bindings, resolved data, reloads);
    │                           #   header button Sparkles (isAdmin only) opens AiAssistantPanel — a window
    │                           #   sliding in from the right with the shared chat core AiAgentChat (= AI builder agent,
    │                           #   features/admin/), context = currently open app (see ADR 0016)
    │                           #   header button BookOpen (every user) opens the Help center (features/help/)
    ├── help/                   # Help system (ADR 0060). HelpButton/HelpDialog = building-block help in the
    │                           #   properties panel of the four builders (catalog + FTS + admin edit);
    │                           #   HelpCenterPage = the same content as a page of its own (/help or
    │                           #   /$appSlug/help): catalog grouped by category + search, opens for
    │                           #   a single hit the same HelpDialog (no second renderer);
    │                           #   PageHelpDialog = end-user help of a page from page.meta.help —
    │                           #   the only help channel that is NOT aimed at the builders;
    │                           #   opened from the help menu in the header (ADR 0364), reported by the
    │                           #   PageRenderer via stores/page-help-store.ts;
    │                           #   help-markdown.tsx (Markdown + <details> preprocessing + search-hit
    │                           #   highlighting), use-help-doc.ts (read/search via /api/help — all roles;
    │                           #   query key with i18n.language), HelpLanguageBadge.tsx (topic only in
    │                           #   the other language, AP6); the admin editor has DE/EN tabs
    │                           #   StartScreen.tsx = start screen without an open app (three ways:
    │                           #   template/AI/empty; section of its own “Part of Morfira” with Knowledge, never in the
    │                           #   “All apps” grid, ADR 0453; the AI card follows the features.ai switch, non-admins
    │                           #   get an explanation instead of 403 buttons) + banner for open
    │                           #   setup steps (services/setup-status.ts) and open must-do items
    │                           #   of the operations check (services/betriebs-check/, ADR 0376);
    │                           #   CommandPalette.tsx = quick search ⌘K/Ctrl+K over three separately kept
    │                           #   sources: fixed interface targets, instance objects (/api/search, RBAC-scoped)
    │                           #   and the building-block help (/api/help/search) — Tailwind-only, no dependency
    ├── notifications/          # SSE Real-Time (Phase 10): notifications-store (reduceSse + leader
    │                           #   election), use-notifications, NotificationBell, RunProgressToasts
    ├── shared/                 # Cross-cutting UI without a functional area (rule 19d).
    │                           #   AiMarkdown.tsx = the text of a language model as Markdown, in ONE place
    │                           #   (chats, agent runs, summary, council; tables scroll, no HTML, no
    │                           #   images — ADR 0599; ESLint allows react-markdown otherwise only for
    │                           #   authored content)
    │                           #   Belege.tsx (+ belege-text.ts, belege-typen.ts) = the evidence bar below the answer of
    │                           #   both assistants: one entry per reading, opened the table of the page, read again
    │                           #   with today's permissions (ADR 0600; the loading function comes from the assistant)
    │                           #   ConfirmDialog.tsx = THE ONE confirmation prompt of the platform
    │                           #   use-dialog-fokus.ts = keyboard of a modal dialog (Escape with
    │                           #   `vorDemSchliessen` — asks before discarding, a consumed Escape does not count —,
    │                           #   focus trap, focus into/back to the trigger; stays silent when another aria-modal lies above it —
    │                           #   ADR 0449; connector dialogs, form for it in admin/connector-vorlagen/
    │                           #   dialog-bauform.ts)
    │                           #   (i18n, dark mode, Escape cancels, focus on the confirm button);
    │                           #   ConfirmProvider.tsx = provider (once in main.tsx) + useConfirm(),
    │                           #   which returns the prompt as a promise — `if (await confirm({ text }))`
    │                           #   replaces the native window.confirm everywhere in admin/builder/runtime.
    │                           #   use-floating-panel.ts = floating windows at the button, kept on screen
    │                           #   (portal + fixed, below or above, never over the edge; ADR 0266) —
    │                           #   icon choice, multi-select filter, save error of the table cell.
    │                           #   use-bestandteil.ts / bestandteil-im-cache.ts = is the app a built-in part of
    │                           #   Morfira (ADR 0450)? — the second reads stores/bestandteil-store.ts (the AppShell
    │                           #   stores the abbreviations), for runtime building blocks without a query context;
    │                           #   BestandteilHinweis.tsx = the sentence in place of a locked editor.
    ├── elements/               # registry.ts + one folder per element type (text, kpi, table, …);
    │                           #   element-icons.ts = emoji per element type for the editor palette
    │                           #   (replaced the local getEmoji function, which covered 11 of 60 types —
    │                           #   the rest was an empty square). Counterpart for steps:
    │                           #   admin/flow-builder/step-icons.ts; report blocks are already secured by the compiler via
    │                           #   `Record<ReportBlockType, string>`.
    │                           #   Guard against new gaps: element-icons.test.ts;
    │                           #   input/BarcodeScan.tsx = camera scan via BarcodeDetector (input.scan, ADR 0400);
    │                           #   table/DataTable.tsx = central table building block (app + admin, see Architecture);
    │                           #   table/CardList.tsx = “As cards” presentation of the table (options.cards, ADR 0392):
    │                           #   renders the cells + action cell of the table as cards, no data world of its own;
    │                           #   table/RowToggle.tsx = expand arrow of a row, fills its cell (ADR 0636);
    │                           #   EmptyState.tsx = expressive empty state of the data elements: distinguishes
    │                           #   “no data source configured" (build state — nothing was ever requested)
    │                           #   from “source returned nothing"; for admins a button into the page builder
    │                           #   (preselection via the inspect store, same way as the inspect gear).
    │                           #   Pure helpers hasDataSource/emptyReason (tested). DataTable takes it
    │                           #   via `emptyContent`; the admin tables keep the plain text
    │                           #   ai-budget.ts + AiBudgetNotice.tsx = AI quota in the AI element (ADR 0181):
    │                           #   notice “85 % of today's AI quota used" from `budgetNotice`,
    │                           #   block (429 AI_BUDGET_EXHAUSTED) as a translated sentence with scope and status
    ├── sql/                    # Shared, dialect-aware SQL building block (editor/viewer-neutral):
    │                           #   SqlEditor (CodeMirror+dialect+schema autocomplete), SqlBuilder (visual:
    │                           #   diagram pane + form grid), SqlCanvas + TableNode (MS Access-like
    │                           #   React Flow diagram editor: tables via DnD, joins via handle connect,
    │                           #   columns via checkbox; lazy), sql-canvas-model.ts (pure model mutations),
    │                           #   SqlField (mode switch text/graphical), SqlEditorModal + SqlPopupField
    │                           #   (admin: editor in a pop-up, SQL string back into the text field), build-sql.ts (pure),
    │                           #   dialect.ts, use-schema/use-sql-runner. Used by DataSourceEditor,
    │                           #   ActionStepFields and the sql-editor/sql-builder elements — no import from page-editor
    ├── json-editor/            # Shared CodeMirror JSON editor field (E1, editor/viewer-neutral):
    │                           #   JsonEditor (syntax highlighting, dark mode) + jsonError (pure check).
    │                           #   Used by the json-field element and the record-form field type 'json'
    ├── icons/                  # Icon set registry (plugin): registry.ts (registerIconSet/renderIcon),
    │                           #   types.ts (IconSet, parseIconValue `<setId>:<name>`), Icon.tsx,
    │                           #   IconPicker.tsx (generic, set-agnostic picker), sets/boxicons.tsx
    │                           #   (names from builder-shared/icon-names.ts, ADR 0286). Used by AppSwitcherModes + AppFormModal.
    ├── page-context/           # PageContextProvider, page-context-state (ref pub/sub + overrides + bus),
    │                           #   use-page-context, use-element-value (reactive hooks),
    │                           #   event-bus (TypedEventBus; `receive` holds an event until its receiver
    │                           #   is loaded, ADR 0641), flow-store (sessionStorage flow scope)
    ├── page-viewer/            # Runtime renderer — PageRenderer, ElementRenderer, LayoutGrid,
    │   │                       #   dependency-graph + collect-token-refs, UiRulesEngine, ElementWrapper,
    │   │                       #   PageEventBridge (bus → action); hooks/ (use-page-data, use-breakpoint…; UI rules come with the page load, ADR 0178)
    │   │                       #   ausgeblendete-zeilen.ts: visibility for the grid — from gen. 2, rows of hidden elements collapse (ADR 0502)
    │   └── hooks/
    ├── page-editor/            # Visual editor — EditorShell, EditorCanvas, ConfigForm, editor-store
    │   │                       #   (Zustand + zundo); imports page-viewer for live preview.
    │   │                       #   Phase 13: token-completion (CodeMirror ${…} autocomplete), DebugPanel.
    │   │                       #   config-path.ts (buildConfigPatch — dotted keys → nested config);
    │   │                       #   ADR 0082 — properties order: config-facets.ts (the six groups,
    │   │                       #   Duden, number sequence, dependsOn evaluation), config-field-render.tsx
    │   │                       #   (one field: FieldRow/DynamicField), AllSettingsDialog (full view),
    │   │                       #   PlacementFacet (group 7: geometry + auto-refresh, at the end);
    │   │                       #   ADR 0362/0363 — container children: container-bearbeiten.ts (PURE: slots,
    │   │                       #   parents, insertion with cycle guard), ContainerFaecherEditor (field types
    │   │                       #   container-slots/-children), ContainerBuehne (stage on the canvas,
    │   │                       #   targets before cells via buehneZuerst in EditorDndContext), ElternHinweis;
    │   │                       #   structured config_schema field types: TableColumnsEditor +
    │   │                       #   table-config/ (action/column/sort editors with action/icon picker, ADR 0028;
    │   │                       #   AddRowIssues + add-row-fix.ts (PURE): findings of the create check with
    │   │                       #   ways out, column-focus-store: jump to the column, ADR 0258);
    │   │                       #   PageRolesField: “Visible to” = page permission meta.roles (ADR 0330);
    │   │                       #   PageManagerBar: sort + nest pages via drag and drop
    │   │                       #   (parent_id, multi-level menu) via the pure helpers in page-tree.ts
    │   │                       #   (flattenTree/getProjection/buildReorder, dnd-kit tree projection, tested);
    │   │                       #   reorder/create/delete/save invalidate ['app-nav'] → menu is current immediately
    │   └── hooks/
    └── admin/                  # AdminPages, CreatePageModal (app-related) +
                                #   AdminApps (bundle Apps/Versions/Factory state via AdminTabs), AppFormModal, AppVersionsPanel (app-wide versions, global, app-independent) +
                                #   ActionBuilderShell (+ integrated ActionManagerBar list on the left), ActionStepFields, action-steps (Phase 8) +
                                #   action-step-fields/ (rule 15a: one field component per step type + registry `index.ts`;
                                #     ActionStepFields.tsx is a pure dispatcher. File grouping = the
                                #     thematic `services/actions/steps-*.ts` of the backend; guard: action-step-fields.test.ts) +
                                #   AdminDataSources (tab “Data sources" = one container, two sections:
                                #     AdminConnectors/ConnectorFormModal = database (Phase 9) and
                                #     AdminHttpConnectors/HttpConnectorFormModal = REST API, ADR 0039 (with
                                #     HerkunftZeile: what it was created from, skill missing/newer, ADR 0449);
                                #     connector-vorlagen/ = “From template” (factory, file, skill), export preview,
                                #     dialog-bauform.ts (shell/header/content/footer of all connector dialogs), ADR 0447/0449;
                                #     token-fehler.ts = sentence for the failed token retrieval, ADR 0435, and for the
                                #     rejected mail sign-in, ADR 0438;
                                #     OAuth2ClientFields + oauth2-client-form.ts = OAuth2 fields and checks,
                                #     shared by REST API and document intake (IntakeFormModal), ADR 0438;
                                #     OAuth2UserFields + oauth2-user-form.ts = fields of the connected account,
                                #     OAuth2UserConnection = state/connect/disconnect under the connector,
                                #     connector-oauth.ts = return path and error sentence (shared with the callback page
                                #     shell/ConnectorOAuthCallback), ADR 0442;
                                #     connector-operations/ = operations editor (draft ↔ operation, translated
                                #     findings issue-text.ts, usages operation-usages.ts) + test run +
                                #     OperationParamInput (one field per parameter, also in the step and in the
                                #     data source), ADR 0439; OperationImport = “Take from API description …”
                                #     (ADR 0444);
                                #     ConnectorCallForm = form of the connector_call step for action and
                                #     workflow, ADR 0440; sentence of a step error: shared/schritt-fehler-satz.ts) +
                                #   AdminLlm, LlmConnectionFormModal (connections + model defaults of the instance,
                                #     ADR 0065; tab “Connections” of “AI models”, ADR 0462) +
                                #   AdminAppKi (“This app › AI”, ADR 0471: LlmGrantsSection read-only, AppKiStandards
                                #     = model defaults of the app from what is permitted (ADR 0470), usage directory,
                                #     quota of the app) +
                                #   AdminKiModellePage (AI & knowledge › “AI models”, mixed entry, ADR 0462:
                                #     connections + grants (AdminLlmFreigaben, matrix app × connection, ADR 0468)
                                #     + prices of the apps, models in the Core/assistants/playground of the
                                #     bundle; list ki-modelle-gliederung.ts, header KiModelleKopf.tsx, tab
                                #     AdminKiPreise = ai-usage/AiCostSettings; ModelSelect: assistants (Core) as a
                                #     group of their own) +
                                #   connections/ (shared across both levels: scope.tsx = app or global
                                #     scope as context (ADR 0064), section-parts.tsx, llm-presets.ts) +
                                #   AdminVariables (inline batch editor of persistent app variables, ${app.KEY}) +
                                #   database/ (workbench “Database", ADR 0230 — first tab of the data bundle, replaces
                                #     the tabs “Tables" and “Queries"): AdminDatabase (page + dialogs),
                                #     DatabaseTree (own schema: tables/queries · shared foreign schemas ·
                                #     external sources, lazily introspected · console), ObjectPanel (header with actions +
                                #     tab per object kind: Structure/Data/Relations/Usage/Access/History/SQL),
                                #     StructureEditor (tab “Structure" of an own table = place for editing the
                                #       data model, ADR 0264: field list, click expands StructureFieldForm,
                                #       changes accumulate, bar “Unsaved" → save via the
                                #       impact path), StructureTab (readable objects only: columns from introspection),
                                #     RelationsTab, AccessTab (who may access this schema, `…/schema-grants/
                                #     incoming`), HistoryTab (`…/audit?objectType=&objectId=`, ADR 0229), PreviewTable,
                                #     ExportMenu (CSV/XLSX/JSON via `…/db/export`, ADR 0231),
                                #     SnapshotPanel (recycle bin: view a snapshot, restore as a new table, ADR 0232),
                                #     TransferDialog (transfer from an external source: target, mapping, key, check, ADR 0233),
                                #     DuplicateDialog (duplicate a table: name, target app, with data, ADR 0234),
                                #     use-database.ts (hooks over existing endpoints), database-model.ts (PURE: objects,
                                #     grant sections, relations, preview SQL per dialect, history rows) +
                                #   UsagesList (hits of the usage search, shared by UsagesDialog and tab) +
                                #   records/ (building blocks of the workbench):
                                #     RecordImportModal (import INTO a table: choose file, encoding,
                                #       format settings + write-free preview via `.../import/preview`),
                                #     ImportOptionFields (renders the settings DECLARED by the parser —
                                #       no branch per format, ADR 0069),
                                #     ColumnMappingFields (file column → field of the data model; the suggestion
                                #       comes from the server so that preview and import use the same rule),
                                #     import-options.ts (PURE: defaults, deviations, custom value,
                                #       mergeMappingSuggestion = accept the suggestion without
                                #       overwriting a choice already made), TableDeleteDialog (remove a table completely:
                                #       records + schema, history remains), read-file-content.ts (PURE:
                                #       file → payload, encoding utf-8/cp1252, format guessing, limit) +
                                #   schema-editor/ (data model of a table, ADR 0016 Phase 2 / ADR 0069; existing
                                #     tables are edited in the tab “Structure", the dialog remains for creating and for
                                #     the jump from the create check, ADR 0264):
                                #     use-schema-editor.ts (load, check, measure, save — ONCE for dialog and
                                #       tab), SchemaSaveDialogs (impact and query follow-up questions for it),
                                #     SchemaEditorDialog (shell: name fixed, problems from `collectDraftProblems`,
                                #       save via the impact path), SchemaFieldTable (row = field,
                                #       origin flag), SchemaOptionList (choice values as a list),
                                #       SchemaSuggestNotice (result of “Suggest meaning”),
                                #       schema-changes.ts (PURE: new/changed/removed per row),
                                #       schema-reference.ts (PURE: delete rule of a reference),
                                #       SchemaInferPanel (derivation from existing data/table/file),
                                #       SchemaFocusPanel + schema-focus.ts (PURE): next steps when the
                                #       dialog comes from a finding of the create check (ADR 0258),
                                #       SchemaFieldAuto (auto value of a field: format, restart, gapless,
                                #       preview of the next values, ADR 0259),
                                #       SchemaPreview (real records in the column form of the draft),
                                #       SchemaImpactDialog (impact preview before saving: per change
                                #         the number of affected records + usages + “Carry data along”),
                                #       schema-draft.ts (PURE: draft, row identity, origin, linter,
                                #         detectRenames = rename via the row identity) +
                                #   AdminStepTypes (codeless macro step types CRUD, G7 v2) +
                                #   AdminSkills (skills: manifest JSON editor + enable/disable + AI generator, Agentic Low Code level A, ADR 0032; connector templates of a skill with calculators in details and an activation follow-up question, ADR 0449) +
                                #   AdminSecrets (DataTable, encrypted app secrets, db: provider, G1) +
                                #   ReportBuilderShell (+ integrated ReportManagerBar list on the left), ReportBlockFields, report-blocks +
                                #   report-block-fields/ (rule 15k: one field component per block type + registry `index.ts`;
                                #     ReportBlockFields.tsx is a pure dispatcher. Per component the narrowed union variant;
                                #     plus the shared editors DataSourceFields/TableColumnsEditor/KeyValueRowsEditor.
                                #     Guard: report-block-fields.test.ts) +
                                #     report-builder/ (WYSIWYG: ReportCanvas (dnd-kit), ReportBlockView, BlockPalette, ReportPreview (lazy @react-pdf)) — report editor +
                                #   WorkflowBuilderShell (+ integrated WorkflowManagerBar list on the left), WorkflowStepFields, workflow-steps (Phase 11) +
                                #   workflow-step-fields/ (rule 15c: the same registry pattern as action-step-fields/) +
                                #   workflow-abfrage/ (poll trigger, ADR 0445: AbfrageAusloeser = fields of the trigger, AbfrageZustand =
                                #     state + “Poll now”/“Reset state”/“Discard created runs”, abfrage-form.ts =
                                #     form ↔ declaration, stand-rueckfrage.ts = follow-up question on 409 POLL_STATE_RESET_REQUIRED) +
                                #   flow-builder/ (shared React Flow node editor: FlowEditor (palette with category sub-tabs), StepNode, node-adapter, step-categories (stepCategory/CATEGORY_TABS — action+workflow), auto-layout (pure `withReadableLayout` — on load re-lays out only overlapping graphs, e.g. AI-generated ones, into a readable layered arrangement), see Architecture) + WebhookPanel (token; below it WebhookDeklaration + webhook-form.ts = signature/handshake/headers from config.webhook with templates, WebhookZustellungen = latest deliveries, ADR 0441) +
                                #   AdminRoles (people + app roles + page permissions matrix, roles/{PersonRolesDialog,RoleDialog,PageRightsMatrix,use-app-roles}, ADR 0329/0333; also as /<app>/admin/rollen for app managers), AdminAudit (RBAC + audit, Phase 14) +
                                #   AdminInstanceSettings (“Branding & features": instance-wide system branding logo+name, instance_setting) +
                                #   AdminRetention, RetentionPolicyFormModal (deletion concept: retention rules + dry run/execute, global, ADR 0045) +
                                #   AdminOperationsHubPage (bundle “Operations", with the tab AdminAiUsage “AI usage" + ai-usage/ chart, ADR 0180, and the quota rules ai-usage/AiBudgetRules + AiBudgetFormModal including the time zone of the day, ADR 0181, “Prices and rates" ai-usage/AiCostSettings + AiPriceFormModal + AiCostBackfillModal, ADR 0182 — since ADR 0462 tab “Prices” under “AI models”, in usage only ai-usage/PreiseVerweis; group “AI costs” added with “Budgets in the Core” from the bundle), AdminSettingsPage (bundle “Settings"), AdminPageShell (form of all administration pages, ADR 0098), AdminBackups (backup status with age traffic light + run now + log, global, ADR 0046) +
                                #   app export/import + template library (TemplateLibrary: browse/instantiate/save, R9) in AdminApps (Phase 15) + AdminLlm (Phase 16, ADR 0065)
```

> **Feature-first:** new UI lives under `features/<area>/`, not in a global `components/` folder. Cross-cutting utilities → `lib/`, global state → `stores/`. The editor/viewer isolation (see below) is mapped physically here.

> **Admin levels:** `features/admin/` covers two levels. **The Administration is a mode of the sidebar of its own** (ADR 0432, `features/verwaltung/`): The shell shows either the pages of the app (`AppNav`) or the Administration (`VerwaltungNav`) — the mode follows solely from the address (`modus.ts`), the menu items are in one place (`register.ts`), entries are “Manage” in the header and the instance icon in the app bar. Each level begins with an **overview** (ADR 0433, `VerwaltungUebersicht.tsx`, for instance admins only): metrics or operations check band and operating values, notices with a jump into the tab, tiles from the register; their queries (`uebersicht-quellen.ts`) carry the same query keys as the tabs. **Entries with a concrete app reference** (endpoint `/apps/:appId/…` or bound to the open app) form the “This app” level (addresses `admin/…`), **cross-app/instance-wide** entries the “Instance” level (addresses `/admin-global/…` **without an app**, ADR 0098/0434 — without exception, including the workflow editor; the shell knows the return path into the app via the most recently opened app per tab, `rueckweg.ts`). **Tab bundling (clarity):** thematically related “light" administration pages (lists/forms, **not** full-screen editors) are combined under **one** nav entry via the generic component `AdminTabs` — each tab renders the existing, app-self-resolving admin component (on the app level it pulls its `appId` from the app-embedded route via `useParams`; the two app-bound tabs of the instance bundle “Building blocks” — calculations, optimization models — choose their app visibly via `?app=`, `baustein-app.ts`, ADR 0434), only the active tab is mounted. **The active tab is in the URL as `?tab=<key>`** (ADR 0098): deep link, reload persistence and browser back; an unknown value falls back to the first tab — unless the entry knows a **tab alias** for it (moved, renamed, only temporarily there; `features/verwaltung/reiter-aliasse.ts`, ADR 0461), in which case it redirects there with `replace`. Which search parameters travel along on a switch is determined by the target tab (`AdminTab.parameter`: `alle`/`keine`/list, ADR 0461). With `gruppen`, a vertical secondary navigation replaces the tab row (below `md` a selection) — today in “Operations”. **Page form:** Every administration page — bundle tab and single page alike, **not** the four editors — renders in `AdminPageShell` (title only for single pages, intro sentence, level badge “Applies only to ‘⟨App⟩'“ / “Applies instance-wide” only where the page deviates from the level of the mode, primary actions, width per bundle `default`/`wide`/`full`). The title appears exactly once: in a bundle the frame above the tab bar carries it (`VerwaltungRahmen`, path + `<h1>` from the register, via `AdminTabs bereich=…`, ADR 0432), the tab component has no `<h1>` of its own. Padding comes exactly once from the `<main>` of the `AppShell` (`p-6`). Guards: `admin-page-shell.test.ts`, `admin-tabs-url.test.tsx`. Containers: `AdminDataPage` (tabs **Database/Files/Variables**), `AdminConnectionsPage` (**Data sources/Document intake/AI models/Secrets/MCP access** — the same page also carries, via `ConnectionScopeProvider`, the cross-app level under `/admin-global/connections`, ADR 0064), `AdminAccessPage` (**Roles/Access requests/Audit**) — app level — and, on the instance level, `AdminApps` (**Apps/Versions/Factory state**), `AdminBuildingBlocksPage` (**Step types/Skills/Calculations/Templates**), `AdminOperationsHubPage` (four groups from `betrieb-gliederung.ts`, ADR 0461: **Health** — operations check/setup while open/self-monitoring/runs/database health · **Backup & retention** — backups/retention · **AI costs** — AI usage · **Tools** — SQL console; `/admin-global/operations`, address keys unchanged) and `AdminSettingsPage` (**Branding & features/Appearance**, `/admin-global/settings`). The last two bundles replace four former single menu items (monitoring, retention, cross-app, database console) — the global group had grown to nine entries; their addresses redirect (`UMGEZOGEN` in `features/verwaltung/weiterleitungen.ts`, directly to the app-less address). **The Core administration** (built-in part `core-verwaltung`, formerly the app “Core Console”) is on the “Instance” level in the section **“AI & knowledge”** (ADR 0452): seven entries `/admin-global/ai-…`, whose tabs are the pages of the bundle (mapping `BESTANDTEIL_SEITEN_ORTE`: page → entry + tab, also in mixed entries such as “Operations”, ADR 0461), rendered by `BestandteilReiter` with the `PageRenderer` at full width without `AdminPageShell` (the one justified exception in the guard `admin-page-shell.test.ts`), for instance admins only (on the server: `requireRole` in `middleware/rbac.ts`). All instance pages live **only app-less** under `/admin-global/…` (ADR 0434) — the setup (`/setup`) links there before the first app exists; the former app-embedded addresses `/<app>/admin-global/…` and `/<app>/admin/workflows…` redirect. (1) **“This app” level** (app-related): `AdminPages` (pages of the app, `/$appSlug/page-builder`), **Actions** (`application_action`, Phase 8, `/admin/actions`) built as **one** page (node-based flow editor, see _Node flow editor_): `ActionBuilderShell` integrates the object list **on the left** via `ActionManagerBar` (select/new/delete without a page change, analogous to `PageManagerBar` in the page builder); plus **Reports** (`/admin/reports`) and the three tab bundles **Data** (`/admin/data`), **Connections** (`/admin/integrations` — including the app-bound **AI builder agent**, `runAgent` builds **complete apps including logic** from natural language in the `appId` passed via context — the agent first knows the **current state** of the app (read tools `get_app_overview` = app meta + pages/elements + collections + actions + workflows in one call, plus `describe_collection`/`list_page_elements`/`list_actions`/`list_workflows`/`list_collections`/`query_database`), creates with `create_page`/`add_element`/`create_action` (branching, multi-level branches, AI/vision/webhook steps) plus global `create_workflow` (event-triggered, cross-app via `targetAppId`, `approval` wait pause) and **changes existing things** with `update_element` (config merged flat) / `update_page`, all validated + app-scoped + audit-logged; eval-proven T1–T11 × K1/K2/K3, see ADR 0016. **Quick access:** an admin-only header button (`AppShell`, Sparkles icon) opens the `AiAssistantPanel` (`features/shell/`) sliding in from the right with the same chat core `AiAgentChat` as the full-screen page — the agent receives the currently open app as context) and **Access & audit** (`/admin/access` — audit filtered by app, `/apps/:appId/audit`). (2) **“Instance” level** (cross-app/instance-wide): `AdminApps` (create/maintain apps; two tabs **Apps** = list and **Versions** = `AppVersionsPanel`: app-wide version snapshots — the admin saves the current state of the selected app with a short/long text and restores an earlier state; snapshot = export bundle, restore via `replaceAppFromBundle`, records/history remain, the current state is automatically stored as a backup version before the restore — `application_version`, migration 057), **Workflows** (`WorkflowBuilderShell` + `WorkflowManagerBar` under `/admin-global/workflows[/$workflowId]`, without an app — each step chooses its target app itself, spike V2 in ADR 0434; Phase 11 — cross-app root type without `app_id`, orchestrates several apps via `targetAppId` in the step), the tab bundle **Building blocks** (`/admin-global/building-blocks` — step types `action_step_type_manifest`, **skills** `skill` (Agentic Low Code level A, ADR 0032) + `app_template` templates, all flat/instance-wide) and **Monitoring** (`/api/admin/monitoring?range=&appId=` — read-only observability dashboard with time range filter/app filter/auto refresh, KPIs + time series + per app + top failing actions + step errors + audit breakdown, drill-down `/monitoring/runs/:kind/:id`; aggregates action/workflow runs + audit **across all apps**, ADR 0024), **Retention** (`AdminRetention`, tab in the Operations bundle — deletion concept ADR 0045: instance-wide retention rules per app collection/system table with a date anchor, period and action delete/archive/anonymize; dry run + manual execution, policies `retention_policy`, runs `retention_run`) and **Branding & features** (`AdminInstanceSettings`, tab in the Settings bundle — instance-wide settings for the entire multi-app system, stored in `instance_setting`; **system branding** (logo as URL or `data:image` upload + system name) the **presentation of the app selection** (`ui.app_switcher`: sidebar/sidebar-wide/dropdown/tabs/none — an unknown value is rejected with 400 on write instead of being silently replaced, on read it falls back to the default; the default is deleted rather than stored, so that a later change of the default takes effect everywhere) and the **start app** (`ui.start_app`, app identifier, active apps only, ADR 0352). Read via `GET /api/branding` (requireAuth, **all** roles — the header shows it to everyone), written admin-only via `PUT /api/admin/instance-settings`; `AppShell` renders the logo at the top left **above the page menu** — the per-app header image sits at its former place in the header). These pages live under `/admin-global/{…}` without an app in the address (inside the `AppShell`, ADR 0434) and appear in the Administration mode on the “Instance” level (own accent color, no app highlighted, ADR 0432), because their data space is not app-scoped. `AdminApps` lives under `/admin-global/apps` — also for the first app creation when there is no app yet; where “Back to ⟨App⟩” leads, the shell knows from the most recently opened app of the tab, not from the address. App CRUD runs admin-only via `GET/POST/PUT/DELETE /api/admin/apps` (Zod-validated via `createApplicationSchema`/`updateApplicationSchema`). The `AppShell` auto-redirect applies only at the exact root `/` (so that app-independent pages are not redirected away) and leads to the start app, without access to the first app of the customer — never a built-in part; whoever may open no app but Knowledge and is not an admin lands in Knowledge (`features/shell/start-app.ts`, ADR 0352/0453); `/?auswahl=true` does not redirect and shows the app overview.
## Database Schema (PostgreSQL, schema `app`)

All configuration lives in JSONB columns. Relational columns are only used for indexing, foreign keys, and access control. See the migrations in `db/migrations/` for complete definitions.

### Table name hierarchy (binding)

**The table name reflects the complete object hierarchy.** Every child table carries the name of its parent as a prefix (`<parent>_<child>`), starting at the root `application`. This way, which object a table belongs to can be read directly from its name. New tables must follow this scheme.

```
application                              # Root: one app (column is_public: opt-in read-only public, C1, Mig. 046;
                                         #   db_schema: the app's database schema, fixed at creation, Mig. 169 / ADR 0210)
                                         #   system_key: part of Morfira — core-verwaltung | wissen, otherwise NULL;
                                         #   once per key, travels in no bundle, Mig. 268 / ADR 0450)
├── application_page                     # Page of an app (parent_id = menu nesting/multi-level; meta.showInMenu=false → hidden;
│                                        #   meta.roles = page permission, the roles that can see it, subpages inherit — ADR 0330)
│   ├── application_page_element         # Element of a page
│   │   └── application_page_element_template   # reusable template of an element
│   ├── application_page_layout          # Grid layout of a page (per breakpoint)
│   ├── application_page_ui_rule         # UI rule of a page
│   └── application_page_version         # Version snapshot of a page
├── aktion_vorlage                       # Proposal from a foreign agent, awaiting approval: action, frozen parameters, rationale, access, state, decider, run (Mig. 253, ADR 0422); from the personal assistant with person, wording, taint (Mig. 307, ADR 0562); state `ungewiss` with note (Mig. 308, ADR 0564); preview by dry run with effect, `<schema>.morfira_wirkung()` (Mig. 309, ADR 0566); `core_lauf` for the shared approval (Mig. 310, ADR 0569)
├── application_action                   # Action of an app (action engine, phase 8; verantwortlich = whoever saved last, answers for webhook runs, Mig. 252, ADR 0420)
│                                        #   agent_stand/eingeschaltet as on the workflow (Mig. 266, ADR 0448)
│   ├── application_action_run           # Run instance of an action (`dry_run` = test run, Mig. 231)
│   │   └── application_action_run_step  # Step result within a run
│   └── application_action_version       # Version snapshot of an action (G4, migration 024)
├── application_connector                # External SQL data source (phase 9; password via secret_ref). app_id NULL = CROSS-APP, for all apps (ADR 0064, Mig. 107)
├── application_http_connector           # Reusable REST API descriptor (N1, ADR 0039, Mig. 076; auth secrets via ${secret:…} refs, no plaintext). app_id NULL = cross-app (ADR 0064)
│   ├── application_http_connector_oauth       # Connected account of an `oauth2_user` connector (ADR 0442, Mig. 259/260/261): refresh token encrypted, bound token URL/client, who/when, generation, health. Travels in no bundle; denylisted for the reader role
│   ├── application_http_connector_oauth_state # Connection in progress: state as hash, bound to connector + admin, 10 min, single use; PKCE verifier encrypted
│   └── application_http_connector_oauth_rueckruf # Key of the callback URL per connector (/oauth/connector-callback/<key>, ADR 0442, Mig. 260); travels in no bundle, survives a restore
├── application_intake                   # Document intake channel (ADR 0038/0040, Mig. 075+077; imap/filesystem/webdav; password via secret_ref, sync_state = UID or file signature)
├── application_secret                   # Encrypted secret (db: provider, migration 019). app_id NULL = global stock; on a name clash the app secret wins (ADR 0064)
├── llm_connection                       # Language model backend as a record (ADR 0065, Mig. 108): provider (registry type) + config (base URL/default model/headers) + secret_ref; slug is unique instance-wide because it is part of the model identifier `@<slug>/<model>`. app_id NULL = cross-app
├── mcp_client                           # MCP access of a foreign project (ADR 0063, Mig. 106): token hash, scopes, app allowlist, expiry, last_used_at, soft delete. Flat root type (instance-wide, several apps) ⇒ no application FK; fachrolle = optionally bound to a role (Mig. 217, ADR 0331); verantwortlich = the human who answers for the access, mandatory for active accesses (Mig. 252, ADR 0420); besitzer = personal access of one person, carries her permissions on every call, verantwortlich = besitzer, 90 days at most (Mig. 254, ADR 0423)
├── application_variable                 # Persistent app variable (${app.KEY}, migration 018)
│   └── application_variable_version     # Version snapshot of the whole variable set (G4, migration 036)
├── application_fragment                 # Parameterized fragment (B8, ADR 0062, migration 100): reusable group of elements, referenced by pages via a fragment element (expanded server-side)
├── application_report                   # Report template of an app (PDF report editor, migration 015)
│   └── application_report_version       # Version snapshot of a report template (G4, migration 024)
├── application_notification             # Persistent notification per user (phase 10)
├── application_resource                 # Server-side file/image storage (R5, migration 020; bytes via the storage seam: disk default or S3/MinIO, ADR 0035; sha256 Mig. 210; retain_until + protection trigger Mig. 211, ADR 0320)
├── application_access_request           # RBAC self-service: access request (R6, migration 021)
├── application_record_alt               # formerly application_record: JSONB record store (Mig. 034, ADR 0030) — since Mig. 170
│   │                                    #   only existing data/return path; the data lives in <db_schema>.<collection> (ADR 0211)
│   ├── application_record_schema        # Fields/keys per collection — the truth the table follows (ADR 0211/0212); meaning of the fields in `fields`, of the table in `meta` (ADR 0245)
│   ├── application_record_history       # Change history of a record (who/when/what, A3, Mig. 043; FTS trigram index Mig. 044; AI run, undo, state before Mig. 188; append-only for app_rt, Mig. 211; workflow run `workflow_run_id` Mig. 246; verantwortlich/ausfuehrend from morfira.nachweis, Mig. 251)
│   ├── application_record_archive       # Cold archive target of the retention archive action (without GIN index, ADR 0045, Mig. 078)
│   ├── application_record_snapshot      # Safety net: snapshot of a table before delete/replace/loss (ADR 0232, Mig. 181)
│   ├── application_record_counter       # Counter of the auto values per field and period (ADR 0259, Mig. 191; trigger morfira_auto)
│   │   └── application_record_snapshot_row  # its rows as JSONB (`to_jsonb(t)`), CASCADE with the snapshot
│   └── application_collection_rename    # Mapping old → new per rename; translates older versions on restore (ADR 0235, Mig. 183)
├── application_rename                   # Old abbreviations/schema names per rename (ADR 0269, Mig. 196) — redirect, MCP, seed scripts
├── application_schema_grant             # Grant: app may read/write another app's schema (ADR 0217, Mig. 172) — becomes a GRANT on <schema>__lesen/__schreiben
├── application_connector_grant          # Grant: app may use a global DB/HTTP connector (ADR 0222, Mig. 176) — checked on every load of the connector
├── application_llm_grant                # Grant: app may use model(s) of a global AI connection outside the default AI (ADR 0223, Mig. 177) — checked on every model call
├── application_saved_view               # Named param snapshot per viewKey (saved views, B2, Mig. 045)
├── application_saved_query              # Saved query = view <db_schema>.<name>, the row is the truth (ADR 0219, Mig. 173)
├── application_version                  # App-WIDE version snapshot (whole export bundle + short/long text, Mig. 057); `is_factory` = the designated shipped state, target of the return path (ADR 0066, Mig. 109)
│                                        #   Restore resets the app config (records/history stay) — unlike the
│                                        #   object-level <object>_version tables (a single config object)
└── application_user_role                # VIEW (Mig. 215, ADR 0329): level per person and app = highest of her roles;
                                         #   every role check reads here, only app_role_member is written

<db_schema> (one schema per app, ADR 0210; owner app_owner)
├── <collection>                         # One table per collection (ADR 0211): record_key PK, typed field columns,
│                                        #   _erstellt/_geaendert/_anonymisiert; conditions c_<md5>; triggers morfira_geaendert
│                                        #   + morfira_protokoll (history, search — ADR 0213); FKs of the references NOT VALID (ADR 0212)
└── _suche                               # Search table (collection, record_key, text = values only), trigram index (ADR 0213)
```

**Flat cross-cutting tables** (no app parent, hence deliberately without the `application_` prefix):

```
config_schema                            # Global editor meta schema (config form fields per scope)
diagnostic_error                         # Rolling error buffer for server AND browser (migration 138,
                                         #   ADR 0144): at/source/request_id/username/app_id/route/status/code/
                                         #   message/stack_head — redacted ON WRITE, retention via
                                         #   the retention rules (system target `diagnostic_errors`)
instance_setting                         # Instance-wide, runtime-changeable KV settings (key→value, migration 053);
                                         #   e.g. ai.default_model (default AI model, changeable in the UI instead of the AI_MODEL env) +
                                         #   branding.logo_url/branding.title (cross-app system logo + name in the header) +
                                         #   features.<key> (instance-wide feature/module switches, opt-out default, ADR 0034)
user_session                             # Session table (existing data from Mig. 001, unused)
user_preference                          # Language choice per person (Mig. 316, ADR 0589): person (user name), locale NULL =
                                         #   no choice; part of “My data” (TABELLEN_DER_PERSON, ADR 0578)
user_account                             # Local user accounts (Mig. 199, ADR 0280): login name = role key,
                                         #   Argon2id PHC, level/lock/forced change/failed attempts; locked for app_reader;
                                         #   kind person|geraet + pin_hash (Mig. 214, ADR 0328)
app_role                                 # Roles per app (Mig. 215, ADR 0329): name (key), label, level;
                                         #   three base roles viewer/editor/admin per app (trigger application_grundrollen);
                                         #   start_page = page abbreviation with which the app opens for the role (Mig. 216, ADR 0330)
app_role_member                          # Who has which role: kind person|gruppe (groups are evaluated later)
device_person                            # Persons of a shared device with PIN failed attempts/lock per device + person
                                         #   (Mig. 214, ADR 0328); locked for app_reader
revoked_token                            # JWT revocation denylist (jti → exp; logout/lock, migration 037)
revoked_user_session                     # Revocation per user (username → revoked_before; “End sessions”, migration 151, ADR 0171)
audit_log                                # Cross-app change log (phase 14; app_id as FK column; append-only for app_rt, Mig. 211;
                                         #   device = device of a PIN session, from the request context, Mig. 214;
                                         #   verantwortlich/ausfuehrend = who answers for it, who executes it, Mig. 251, ADR 0420)
bestandteil_abgleich                     # Reconciliation of the built-in parts with the version (ADR 0451, Mig. 269): per system_key
                                         #   checksum/version/software of the most recently APPLIED bundle, letzter_fehler,
                                         #   geheimnisse (what was missing), geprueft_am; no FK — exists even if creation failed
core_ereignis                            # Events of the Core, fetched via /v1/morfira/events (ADR 0465, Mig. 273):
                                         #   core_id unique (mark = highest), event, payload, core_at, zustellung
                                         #   offen|alarm|meldung|protokoll|entprellt|verspaetet|unbekannt, alarm_key
                                         #   (debouncing 24 h); 90 days; locked for app_reader
connector_aufruf                         # One row per call of a connector operation (ADR 0446, Mig. 264): who
                                         #   (kind/name/verantwortlich/runs), connector, operation, effect, method, status,
                                         #   duration, rows — never values, URL or response; anzahl > 1 = bundled
                                         #   data source fetches; app_id SET NULL; 90 days, system target `connector_calls`;
                                         #   locked for app_reader; automatik = origin of an automation that an
                                         #   agent built (Mig. 266, ADR 0448)
ai_conversation                          # Conversation threads of the admin assistant per admin (E2/ADR 0086; messages JSONB
                                         #   incl. build info per reply, ownership via (id, username), Mig. 126)
ai_run                                   # Wrapper around an AI run (ADR 0120, Mig. 135; app_id SET NULL, Mig. 137):
                                         #   tool history, budget, checkpoint, sum of the turns — explanation, not a count;
                                         #   verantwortlich = recorded at start, Mig. 251, ADR 0420
ai_usage                                 # Usage record per model call (ADR 0180, Mig. 153): cost bearer, app, kind,
                                         #   run_id → ai_run, model/connection, tokens, cost+currency+cost_source
                                         #   (provider/price_list/none, Mig. 155 — snapshot at call time),
                                         #   estimated yes/no, ok/error_code — without wording; the ONLY source for sums.
                                         #   Mig. 157/190 (ADR 0186/0255): data_location local/external, pii_mode (applied
                                         #   action: measure/pseudonymize/redact/block),
                                         #   pii_counts per type (never values), pii_files (image/PDF), pii_incomplete
                                         #   app_id SET NULL like ai_run; retention system target `ai_usage`
                                         #   Mig. 272 (ADR 0463): source apps|core (core = the Core's own run,
                                         #   fetched; kind `core`, bearer core:<origin>) + core_booking_id
                                         #   (unique, only for core); quota and recalculation only apps
                                         #   Mig. 274 (ADR 0466): workflow_run_id / action_run_id (the run in which
                                         #   the call happened; SET NULL) + an_core (went to the Core connection) —
                                         #   AI costs of a run via these columns, never via request_id
ai_budget                                # AI quota (ADR 0181, Mig. 154): daily limit per scope (instance/app/
                                         #   user/function + scope_ref, unique), tokens mandatory, costs only with
                                         #   currency, warn_percent, enforce, active, debouncing last_alert_state/_day;
                                         #   seed: one instance rule that only warns (E5); cost limit in the
                                         #   instance currency counts converted (ADR 0182); per_bearer (Mig. 156,
                                         #   function only): limit per cost bearer, unique with (scope, ref) —
                                         #   this is the assistant budget (ADR 0183)
ai_price                                 # AI price list (ADR 0182, Mig. 155): per connection_slug + model (NULL = fallback
                                         #   of the connection, unique) price per 1M input/output tokens + currency;
                                         #   slug instead of FK (the env connection has no row)
ai_exchange_rate                         # Exchange rates by hand (ADR 0182, Mig. 155): 1 from = rate to, PK (from, to),
                                         #   updated_at/_by; only applies with to = ai.cost.currency — no online lookup
retention_policy                         # Retention rule of the deletion concept (target + date anchor + period + action;
                                         #   app_id nullable-CASCADE — system targets are not app-scoped, ADR 0045, Mig. 078)
└── retention_run                        # Run log per rule (status/affected rows = proof of deletion, Mig. 078)
backup_run                               # Log per backup run of the backup scheduler (status/size/directory —
                                         #   underpins the backup age monitoring, ADR 0046, Mig. 079)
application_js_function                  # Stored calculation rule for js_transform (Mig. 111, ADR 0068):
                                         #   name/code/code_hash/input_example/timeout_ms/is_active, UNIQUE(app_id,name),
                                         #   CASCADE FK. The hash travels in the result and the audit — without it
                                         #   one could not prove WHICH version produced a result
application_solver_model                 # Stored optimization model for the solver (Mig. 139, ADR 0147):
                                         #   name/label/structure/structure_hash/engine_default/time_budget_ms/seed/
                                         #   value_example/is_active, UNIQUE(app_id,name), CASCADE FK. `structure` holds
                                         #   ONLY the structure — values travel with each run. `seed` is mandatory because the
                                         #   sandbox stubs Math.random: heuristics get their randomness stored
                                         #   instead of taking it for themselves
app_template                             # Reusable app template (export bundle, R9, migration 022 — created it in `public`,
                                         #   since Mig. 167 / ADR 0207 in schema `app`;
                                         #   migration 052/072 seeded the first templates — thin: some with elements entirely WITHOUT a data source;
                                         #   migration 110 (ADR 0067) raises them to substance and adds new ones: each template brings a
                                         #   collection schema, grid layout, configured table, form, end-user page help
                                         #   (meta.help) and curated sample data (bundle.sampleRecords). Included from the start:
                                         #   “Discover Morfira” (6-page learning app), contact management, leave request, request workflow,
                                         #   maintenance checklist, inventory, meeting minutes, incoming invoices, KPI dashboard;
                                         #   migration 212 (ADR 0321) “Invoices (trades)” — e-invoice with locking, sending
                                         #   and receiving (source db/templates/handwerk-rechnungen.mjs; new templates get their own
                                         #   migration via `seed-templates.mjs --nur`, guard vorlage-rechnungen-handwerk.test.ts);
                                         #   migration 240 (ADR 0401) “Village shop” and “Architecture firm” — generated from the maintained
                                         #   demo apps (db/templates/dorfladen.mjs, architekturbuero.mjs: export + sample data with
                                         #   relative dates), migration 333 (ADR 0634) likewise “Roofing company”, “Electrical contractor”, “Landscaping”;
                                         #   since ADR 0639 the file is the source for these five — correct it, do not generate it again.
                                         #   bundle-checks.mjs = what must not travel along (action numbers, trial records),
                                         #   guard vorlagen-aus-demo-apps.test.ts;
                                         #   SOURCE of the collection is db/templates/ (list katalog.mjs with readable JS literals, generator
                                         #   seed-templates.mjs), NOT the .sql — the migration is the generated artifact. English sits
                                         #   alongside as an overlay db/templates/i18n/<slug>.json (Mig. 317, multilingual AP5d, ADR 0026;
                                         #   tool vorlagen-texte.mjs extract|merge, guards vorlagen-zweisprachig*.test.ts) and, for select
                                         #   values, messages and words in queries, as a table db/templates/i18n/content/<slug>.json
                                         #   (Mig. 338, ADR 0640; guards template-content-*.test.ts); shipped.mjs puts it all together.
                                         #   Guards: app-templates-seed*.test.ts (schema) and
                                         #   seed-template-configs.test.ts (element configs against the real renderer vocabularies))
element_type_manifest                    # Runtime element type (derived from a core type, G7, migration 025)
action_step_type_manifest                # Runtime action step type (codeless macro: params+body, G7 v2, migration 035)
workflow                                 # Global, cross-app orchestration root type (phase 11; verantwortlich = whoever saved last, answers for event/schedule runs, Mig. 252, ADR 0420;
                                         #   agent_stand/eingeschaltet = last built by which agent, switched on by whom, Mig. 266, ADR 0448;
                                         #   workflow_run.ausloesende_aktion = the action whose event started the run)
├── workflow_subscription                #   Event subscription of a workflow
├── workflow_version                     #   Version snapshot of a workflow (G4, migration 024)
└── workflow_run                         #   Run instance (+ due_at/reminded_at = deadline, subject_* = record reference, Mig. 249;
    #                                     #    config = version from the first pause, Mig. 250, ADR 0418;
    #                                     #    verantwortlich = recorded at start, applies after resuming, Mig. 251, ADR 0420;
    #                                     #    ausgeloest_durch = on an event, the person responsible for the trigger, Mig. 252;
    #                                     #    resume_state JSONB for approval/waiting, R12, migration 023;
    #                                     #    for `user_interaction` additionally `resume_state.draft` = intermediate state, ADR 0037;
    #                                     #    `vars` = image of the variables at the end/wait point, Mig. 246, ADR 0414)
    ├── workflow_run_step                #   Step result (+ `vars_diff` = difference of the variables, Mig. 246;
    │                                     #    `anzeige` = log line for users, Mig. 248)
    └── workflow_run_file                #   Run storage: files at the wait point/from tasks as bytea (Mig. 247, ADR 0415)
skill                                    # Instance-wide capability bundle root type (Agentic Low Code, ADR 0032, Mig. 047; +approved_by/at Mig. 048)
├── skill_version                        #   Version snapshot per activation/update (G4 convention, rollback-capable)
├── skill_grant                          #   Granted capability per row (enforcement at existing guards, AL3)
├── skill_wasm_fn                        #   Pure WASM transform function of a skill (transform-fn seam, AL5, Mig. 049)
├── skill_remote_step                    #   Out-of-process step of a skill (remote-step seam, service_url+secret_ref, AL6, Mig. 050)
└── skill_build_time_plugin              #   Declared dependency on a loaded in-process plugin (build-time-plugin seam, AL7, Mig. 051)
```

> `workflow` is a **second flat root type** (alongside `application`): deliberately not app-scoped, because a workflow orchestrates across apps (the target app is given as `targetAppId` in the step JSON). Its children follow the `<parent>_<child>` rule starting from `workflow`. `skill` is the **third flat root type**: instance-wide, because a skill extends several apps; a skill is a versioned bundle of **declarative** seam artifacts (`manifest.provides[]`), applied transactionally through the existing manifest paths (no eval).
