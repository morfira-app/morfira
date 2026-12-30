[English](STRUKTUR.md) · **Deutsch**

# Struktur-Karte — Backend, Frontend, DB-Tabellen (Detail)

> Aus `CLAUDE.md` hierher verschoben (2026-07-02): die kommentierte Datei-für-Datei-Karte der
> Codebasis. **Führend ist der Code** — diese Karte hilft beim Einstieg, kann aber veralten;
> Regeln und Invarianten stehen weiterhin in `CLAUDE.md`, Entscheidungen in `docs/adr/`.

## Backend Structure (`apps/backend/src/`)

Neben `src/` liegt `apps/backend/assets/` — Dateien, die der Code zur Laufzeit liest und die mit ins
Abbild gehen (`pnpm deploy` übernimmt sie): heute `fonts/LiberationSans-Regular.ttf` samt Lizenz, die
eingebettete Schrift von `pdf_export` (ADR 0314).

```
src/
├── app.ts               # Express factory — createApp() wires middleware + routers (testable without binding a port)
├── index.ts             # Entry point — calls createApp() and app.listen()
├── logger.ts            # Strukturierter Logger (pino, JSON→stdout, Stufe über LOG_LEVEL am Env-Seam,
│                        #   ADR 0140/0144) — feste Felder requestId/route/status/durationMs; neuer
│                        #   Backend-Code protokolliert hierüber, nicht über console (Regel 24);
│                        #   maskiert Geheimnis-Pfade in route/path/url und im Fehler (ADR 0184)
├── cli/
│   └── konto-anlegen.ts # erstes Konto ohne Oberfläche (ADR 0280), Hülle: scripts/konto-anlegen.sh der Suite
├── db/
│   ├── pool.ts          # Pools (app_rt, app_reader, app_owner), queryReadOnly(…, { appId }) als Rolle der App; checkDbConnection()
│   └── app-pools.ts     # Rollen je App (ADR 0216): abgeleitete Passwörter, Pool je App × Rolle, Grenze über alle Apps
├── middleware/
│   ├── admin-audit.ts   # Admin-Audit-Spur (ADR 0174): Eintrag für jede mutierende /api/admin-Anfrage,
│   │                    #   die nicht selbst protokolliert; Ausnahmen mit Grund in ADMIN_AUDIT_EXEMPT
│   ├── bestandteil-schutz.ts # Schutz der Bestandteile von Morfira (ADR 0450): BESTANDTEIL_ROUTEN ordnet
│   │                    #   JEDE schreibende Admin-Route zu (Bündel / bedingt / Betreiber / ohne Wirkung /
│   │                    #   Instanz), findet die App (Pfad, Zeile, Körper) und weist Umbau mit 409
│   │                    #   SYSTEM_APP_PROTECTED ab; unbekannte Route mit App im Pfad = gesperrt
│   ├── auth.ts          # requireAuth (Bearer-only — kein Cookie-Auth-Pfad, schließt CSRF),
│   │                    #   requireAdmin, buildContextTree, signToken (prägt jti für Revocation)
│   ├── rbac.ts          # requireRole(minRole)/requireAppAccess/getUserAppRole (RBAC, Phase 14)
│   ├── rate-limit.ts    # createRateLimiter + Gruppen-Factory (auth/resolve/hook/ai, V5)
│   ├── error-handler.ts # AppError class, notFoundHandler, errorHandler (must be last middleware);
│   │                    #   loggt den 500er MIT Request-ID und legt ihn in den Fehlerpuffer (ADR 0144)
│   ├── request-id.ts    # Correlation-Id je Anfrage (ADR 0061) — setzt sie zugleich in den
│   │                    #   AsyncLocalStorage-Kontext, aus dem die Protokoll-Schreiber sie holen
│   ├── request-log.ts   # Eine strukturierte Zeile je Anfrage, in JEDER Umgebung (B4, ADR 0140):
│   │                    #   Request-ID, Routen-Muster, Status, Dauer — 5xx als warn
│   ├── raw-body.ts      # verify-Rückruf des JSON-Parsers: hält für /api/hooks/… die rohen Bytes als
│   │                    #   req.rawBody fest — die Webhook-Signatur gilt ihnen (ADR 0441)
│   └── validate.ts      # validateBody(zodSchema) — wraps Zod parse into Express middleware
├── routes/
│   ├── health.ts        # healthRouter    — GET /api/health
│   ├── client-errors.ts # clientErrorsRouter — POST /api/client-errors (ADR 0144, E2): Fehler aus dem
│   │                    #                  Browser in den Puffer; angemeldet, Allowlist, je Nutzer gedrosselt
│   ├── auth.ts          # authRouter      — POST /api/auth/login, GET /providers, POST /password (eigenes Passwort, ADR 0280),
│   │                    #                  GET /oidc/login + /oidc/callback (Redirect-Flow, G3)
│   ├── oauth.ts         # wellKnownRouter — /.well-known/oauth-* (Discovery); oauthRouter — /api/oauth/register,
│   │                    #                  /token, /anfrage, /entscheidung (ADR 0426)
│   ├── bootstrap.ts     # bootstrapRouter — GET /api/bootstrap?appId= (user+apps+nav-Aggregat, V4)
│   ├── branding.ts      # brandingRouter — GET /api/branding (requireAuth, alle Rollen): App-übergreifendes
│   │                    #                  System-Branding (Logo+Name) für den Header; Pflege admin-only via /api/admin/instance-settings;
│   │                    #                  dazu locale {default, user} und PUT /api/branding/locale (eigene Sprache, ADR 0589)
│   ├── help.ts          # helpRouter     — GET /api/help (Index) + /help/search (FTS) + /help/:category/:typeKey
│   │                    #                  (requireAuth, ALLE Rollen — ADR 0060: die Baustein-Doku ist Produktdoku,
│   │                    #                  ein `editor` baut Apps und braucht sie; Schreiben bleibt admin unter /api/admin/help).
│   │                    #                  Datenlogik in services/help.ts (geteilt mit dem Admin-Schreibpfad).
│   │                    #                  Zweisprachig (AP6, Mig. 318): Lesesprache aus resolveLocale, sonst die andere;
│   │                    #                  jede Zeile trägt `lang`, `?lang=` liefert dem Editor genau eine Fassung.

│   ├── search.ts        # searchRouter   — GET /api/search?q= (auth): Schnellsuche der Befehlspalette ueber
│   │                    #                  Apps/Seiten/Aktionen/Workflows. Sichtbarkeit ueber dieselbe
│   │                    #                  Rollenentscheidung wie ueberall (roleAllows, Audit S-06): Seiten nur
│   │                    #                  aus Apps mit viewer-Zugriff, Aktionen/Workflows nur fuer Admins,
│   │                    #                  showInMenu:false-Seiten NIE (die Palette waere sonst eine Hintertuer).
│   │                    #                  Logik in services/quick-search.ts, Waechter quick-search.test.ts
│   ├── app-rollen.ts    # appRollenRouter — Fachrollen einer App unter /api/apps/:appId/rollen (ADR 0329):
│   │                    #                  App-Verwalter + Instanz-Admin, nie PIN-Sitzung (keineGeraetSitzung);
│   │                    #                  seit ADR 0333 auch die Seitenrechte (GET seiten/hinweise, PUT seiten/:pageId);
│   │                    #                  Logik in services/fachrollen.ts
│   ├── apps.ts          # appsRouter     — runtime API mounted at /api/apps: list, /:appId/nav,
│   │                    #                  /:appId/pages/:slug (page load), /:appId/pages/:pageId/resolve,
│   │                    #                  /:appId/actions/:actionId/run (Action-Engine, Phase 8),
│   │                    #                  /:appId/schema + /:appId/query (read-only SQL-Editor/Builder-Elemente),
│   │                    #                  /:appId/reports/:reportId/render (pdf-preview), /:appId/workflow-runs(+/:runId)
│   │                    #                  (workflow-status), /:appId/workflows/:id/run (workflow-trigger),
│   │                    #                  /:appId/approvals + /:appId/workflow-runs/:runId/resume (approval-inbox,
│   │                    #                  Migration 026; resume nimmt jetzt decision approved|rejected|released + output),
│   │                    #                  /:appId/workflow-runs/:runId/interaction (GET Eingabe+Spalten / POST Entwurf — workflow-interaction, ADR 0037),
│   │                    #                  /:appId/ai/chat (+ /ai/chat/stream SSE-Streaming) + /ai/status (ai-chat/ai-summary, Migration 017),
│   │                    #                  /:appId/ai/agent (+ /ai/agent/tools — skill-gespeister Laufzeit-Agent, RBAC editor, ADR 0032/AL8),
│   │                    #                  /:appId/records/:collection (POST upsert/DELETE — record-form A1) + /:collection/schema (GET)
│   │                    #                  + /:collection/:recordKey/history (GET — record-history A3), /:appId/search (B1, record-form),
│   │                    #                  /:appId/saved-views (GET/POST/DELETE — Saved Views B2), /:appId/resources (POST Datei-Upload A2);
│   │                    #                  RBAC-gated: requireAppAccess (view/nav/resolve/reports-render/workflow-runs/approvals/ai/records-schema/history/search/saved-views),
│   │                    #                  requireRole('editor') (run/schema/query/workflows-run/runs-resume/records-write/resources-upload)
│   ├── public.ts        # publicRouter   — anonymer read-only Zugriff /api/public/* auf is_public-Apps (C1):
│   │                    #                  apps/:appId(+/nav), pages/:slug, pages/:pageId/resolve; KEIN requireAuth,
│   │                    #                  isAdmin=false + enforceReadOnly, kein Schreiben/Action/Admin (ADR 0031)
│   ├── admin.ts         # adminRouter    — Kompositions-Index der editor/admin-API unter /api/admin:
│   │                    #                  requireAuth+requireAdmin + Mount der Domänen-Sub-Router aus routes/admin/
│   │                    #                  (KEIN Monolith mehr — reine Aufteilung, Pfade unverändert)
│   ├── admin/           # Domänen-Sub-Router (gemountet von admin.ts; geteilte Deps/Helfer in shared.ts):
│   │                    #                  apps.ts (App-CRUD + app-weite Versionen /apps/:id/versions(+/restore)), pages.ts (page CRUD, config-schema, test-query, ui-rules,
│   │                    #                  page-versions, element-templates), actions.ts (action CRUD + webhook + letzte Zustellungen, ADR 0441),
│   │                    #                  reports.ts, connectors.ts (SQL-connector CRUD+test + secrets CRUD, G1 + HTTP-connector CRUD+test + OpenAPI-Scaffold-Preview, N1/ADR 0039), connector-oauth.ts (Konto verbinden: oauth start/complete/Status/Trennen, ADR 0442), connector-vorlagen.ts (Konnektor-Vorlagen: Auswahl ab Werk und aus aktiven Skills samt `ungueltig`, Vorschau/Anlegen aus Vorlage — Werk, Datei oder Skill —, Export als Vorlage, Vorlagen eines Skills mit Rechnern `GET /skills/:id/connector-templates`, Vergleich vor Update/Rückgriff/Aktivieren `POST /skills/:id/connector-templates/vergleich` — Manifest, Version oder `letzteAktive`, ADR 0447/0449),
│   │                    #                  data.ts (app-variables ${app.KEY} + records/{formats,collections,import} ADR 0030 + resources + Auto-CRUD GET+POST /apps/:appId/collections/:collection/crud-page (A2, ADR 0261) — GET schlägt Titel, freie Adresse und vorhandene Listen-Seiten vor, POST erzeugt via services/crud-generator.ts (pur) + crud-generator-persist.ts in EINER TX eine Seite in der gewählten Bauform (list/dialog/master-detail) samt Layouts für drei Breakpoints; geschrieben wird nur über die Standard-Aktionen der Tabelle bzw. das record-form, keine erzeugten Aktionen/Bearbeiten-Seiten),
│   │                    #                  workflows.ts (workflow CRUD + subs + run + version-restore, Phase 11),
│   │                    #                  versions.ts (G4: actions/reports versions/:v/restore + GET-version-Routen),
│   │                    #                  building-blocks.ts (element-types G7 + action-step-types G7 v2 + skills/-seams/-catalog ADR 0032),
│   │                    #                  access.ts (roles CRUD + access-requests, Phase 14),
│   │                    #                  konten.ts (lokale Benutzerkonten anlegen/ändern/sperren/zurücksetzen/löschen, ADR 0280;
│   │                    #                    PIN setzen/entfernen, Personen eines Geräts, PIN-Sperre aufheben, ADR 0328),
│   │                    #                  assistant.ts (Ansichts-Übersicht des Anwender-Assistenten: GET /apps/:appId/assistant/views
│   │                    #                    — alle Datenquellen mit Freigabe-Status und Blocker-Codes, ADR 0099),
│   │                    #                  ops.ts (app-templates +
│   │                    #                  monitoring + audit-list + app export/import Phase 15 (dazu **mit Daten** als ZIP: POST /apps/:appId/export/package + POST /apps/import/package, Körper als Strom, ADR 0241) + **Git-Sync** (P3.7r: POST /apps/:appId/git/export + POST /git/import — App-Bündel als kanonische <slug>.json in ein git-versioniertes Verzeichnis, services/git-sync.ts; datei-basiert wie Cores W6, keine neue Dependency; **Remote-Push/Pull** POST /git/push + /git/pull über das System-`git` via execFile (kein Shell, Args-Array → injektionssicher; Remote/Credentials = Host-git-Config, keine In-App-Credentials) — externes I/O) + ai-agent chat Phase 16/Skill-Generator),
│   │                    #                  db-console.ts (read-only Admin-DB-Konsole: sources/schema/query, app-übergreifend oder mit `appId` als Rolle einer App, ADR 0036/0230),
│   │                    #                  db-export.ts (Export Tabelle/View/Abfrage als CSV/XLSX/JSON, gestreamt als Rolle der App, ADR 0231),
│   │                    #                  db-transfer.ts (Übernahme aus externer DB: Vorschau + Übernehmen, ADR 0233; regelmäßig abgleichen = Workflow anlegen/wiederfinden: POST …/db/transfer/schedule, GET …/db/transfer/schedules, ADR 0242),
│   │                    #                  help.ts (Hilfe-System, **nur noch schreibend**: PUT /help/:category/:typeKey — Lesen/Suchen liegt offen unter /api/help, s. routes/help.ts),
│   │                    #                  retention.ts (Löschkonzept ADR 0045: /retention/policies CRUD + :id/preview (Probelauf) + :id/run + /retention/runs (Löschnachweis) + /retention/archive(+/:id/restore); mutierende Routen features.retention-gegatet),
│   │                    #                  backups.ts (Backup-Scheduler ADR 0046: GET /backups Status+Protokoll, POST /backups/run — 202 fire-and-forget, features.backups-gegatet),
│   │                    #                  nav-status.ts (Rückkanal ins Admin-Menü, ADR 0098: GET /nav-status[?appId=] — ein Zähler-Satz { openAccessRequests, activeAlerts } für die Menü-Badges; Alarme aus derselben reinen Auswertung wie der Alert-Ticker),
│   │                    #                  shared.ts (Re-Exports der Schemas/Services + parseId/isUniqueViolation/configSnapshot/workflowSnapshot)
│   ├── notifications.ts # streamRouter (GET /api/stream, SSE) + notificationsRouter
│   │                    #                  (/api/notifications list + :id/read + read-all) (Phase 10)
│   └── hooks.ts         # hooksRouter — POST /api/hooks/:token (Inbound-Webhook → runAction, Phase 17;
│                        #                  emittiert zusätzlich das Workflow-Event `webhook:received` { appId, actionId,
│                        #                  bodyVerified, body, bodyBytes, headers }; mit config.webhook vorher Signaturprüfung
│                        #                  über den rohen Bytes und Handshake ohne Lauf, ADR 0441)
└── services/
    ├── assistant/       # Anwender-Assistent (ADR 0099/0100): view-registry.ts (Ansichts-Register +
    │                   #   Freigabe-Prüfung), query-view.ts (die eine Lese-Fassade mit Deckel,
    │                   #   hartem Feld-Fehler und api-Fehlererkennung), filter-rueckmeldung.ts (bei 0 Treffern:
    │                   #   Filterwerte, die nicht vorkommen, ADR 0602;
    │                   #   Angleichung an den gemeinten Wert, ADR 0603), agent.ts (lesender Tool-Loop),
    │                   #   vorlegen.ts (in der Leiste Vorlage statt Ausführen, ADR 0604), app-frage.ts (ein Lauf
    │                   #   des Anwender-Assistenten für Panel und Leiste, ADR 0605);
    │                   #   Panel/Belege/Faden im Frontend unter features/assistant/ (ADR 0101);
    │                   #   usage.ts = Nachweis im audit_log (ADR 0102); das Tagesbudget ist seit
    │                   #   ADR 0183 eine Kontingent-Regel (Funktion assistant, je Kostenträger);
    │                   #   help-search.ts = Bedienfragen aus den Seiten-Hilfen (ADR 0104);
    │                   #   aktionen.ts = list_actions/run_action über die Aktionen der eigenen
    │                   #   Seiten, mit den Rechten des Fragenden, gestuft wie ADR 0252 (ADR 0253)
    ├── page-service.ts  # loadPage() — loads DB rows, resolves tokens, executes data sources
    ├── report-service.ts # renderReport()/resolveReportData() — load template, resolve table data, @react-pdf → PDF artifact
    ├── report-fonts.ts  # Pfad zur Berichtsschrift im Paket report-renderer, Registrierung für renderToBuffer (ADR 0318)
    ├── report-images.ts # loadReportImages() — Bilder des Berichts vorab laden (öffentlich geprüft / eigene Ressource / data:), nur PNG/JPEG an den Renderer (ADR 0170)
    ├── sse-manager.ts   # Real-Time (Phase 10): per-user SSE connection registry, sendToUser/broadcast;
    │                   #   höchstens SSE_MAX_CONNECTIONS_PER_USER je Nutzer, die älteste weicht (ADR 0176)
    ├── startup-checks.ts # collectStartupIssues() — Produktions-Startup-Guard (G8, pur+getestet)
    ├── share-targets.ts # Teilen-Ziele (ADR 0193): Seiten mit meta.shareTarget, gefiltert nach roleAllows.
    ├── nav-counts.ts    # Zaehler am Menue-Eintrag (ADR 0192): meta.navCount.element → gespeicherte Quelle
    │                     #   dieses Elements, im Nutzer-Kontext gezaehlt; nie eine Quelle aus der Anfrage.
    ├── data-source.ts   # runDataSourceQuery() — Fassade des zentralen Datenpfads (loadPage UND /resolve):
    │                     #   dispatcht nur noch über die Datenquellen-Registry (ADR 0044)
    ├── data-sources/    # Datenquellen-Typ-Registry (ADR 0044): registry.ts (registerDataSourceType) +
    │                     #   sources/{record,static,api,sql}.ts — record liest den App-Record-Store inkl.
    │                     #   Operator-`where`+`lookups` (ADR 0030), api = REST hinter SSRF-Guard (inkl.
    │                     #   N1-HTTP-Connector), sql lokal/Connector read-only-fähig (+ Alias `external`)
    ├── data-source-page.ts # runPagedDataSourceQuery() + pure buildPagedSql — serverseitiges Paging für das
    │                     #   `table`-Element (T6, ADR 0005): kapselt die Basis-SQL als Subquery + count, Sortier-/
    │                     #   Filterfelder gegen die Spalten-Whitelist + Identifier-Regex, Werte gebunden, read-only;
    │                     #   nur lokale SQL-Quellen. Endpunkt POST /:appId/pages/:pageId/elements/:elementId/page
    ├── conditions.ts    # evaluateCondition() — shared by Action- and Workflow-Engine
    ├── email.ts         # getEmailTransport()/sendEmail() — geteilter SMTP-Versand (Action+Workflow send_email,
    │                     #   Betriebsalarme, Test-Mail); Passwort oder OAuth2/XOAUTH2 (eigener customAuth-Ablauf,
    │                     #   Token je Nachricht, RFC-4954-Form, TLS Pflicht, forceAuth), mailStage
    │                     #   (token/login/protocol/send) — ADR 0438
    ├── smtp-konfig.ts   # SMTP-OAuth2-Einstellungen aus readSmtpEnv, smtpKonfigBefund (was fehlt, nur Namen),
    │                     #   versandStoerung (letzter am Zugang gescheiterter Versand, im Prozess) — ADR 0438
    ├── mail-oauth2.ts   # OAuth2 an den Mail-Wegen (ADR 0438): mailTokenSource/openMailTokenSession (Speicher
    │                     #   aus oauth2-client.ts, Eigentümer intake:<id>/smtp), withMailToken (abgelehnt ⇒
    │                     #   einmal frisch), MailLoginRejectedError/MailProtocolError, XOAUTH2-Kodierung/
    │                     #   Antwort lesen, Tilgung (geheimnisFormen, bereinigeFehler, beobachteSitzung)
    ├── email-attachments.ts # resolveEmailAttachments() — Anhänge von send_email und e_invoice (artifact/resource/var) für beide Engines, Größengrenze, mailFilename (ADR 0313)
    ├── e-invoice/       # Schritt e_invoice (ADR 0315/0316): compute.ts (Summen/Steuer aus den Positionen), precheck.ts (Vorprüfung mit den Regelnummern der Prüfer), units.ts (Einheiten → UN/ECE Rec 20, ADR 0324), leitweg-id.ts (Leitweg-ID: Aufbau und Prüfziffer, ADR 0327), to-library.ts (BT-Vertrag → @e-invoice-eu/core, Umformungen für CII), validator.ts (KoSIT-Daemon, Bericht lesen), source.ts, formats.ts (Eigenschaften je Format), pdf.ts (Sichtteil vorab prüfen, eingebettete Dateien lesen, ADR 0318), index.ts (createEInvoice: dreiwertiges Urteil), read/ (Leser für eingehende Rechnungen, ADR 0319: xml.ts sicher einlesen + Ungelesenes zählen, cii.ts/ubl.ts → BT-Schlüssel, index.ts erkennen + Summen nachprüfen, view.ts lesbare Ansicht), receive.ts (receiveEInvoice: Urteil als Befund, Prüfsumme)
    ├── file-envelope.ts # fileFromVars() — die Datei-Hülle { base64, mimeType, filename } aus ${vars.*} lesen (save_resource im Workflow, Mail-Anhänge)
    ├── http-fetch.ts    # guardedFetch()/readBodyBytes() — der eine Abruf-Weg (Guard je Hop, Kopfzeilen beim Ursprungswechsel beschnitten, Größengrenze; ADR 0170); performHttpRequest() — geteilter SSRF-geschützter HTTP-Call (Action+Workflow http_request); body string|FormData (multipart, Verzahnung 2026-06-23: http_request kann Datei+Felder hochladen → z. B. Cores RAG-Ingestion)
    ├── mcp/             # Apps als MCP-Server (Streamable HTTP) für externe Agenten — Verzahnung P6: Core = Gehirn,
    │                     #   Apps = Hände. server.ts (buildAppsMcpServer): schreibendes apps_create_record + die
    │                     #   read-only N2-Brücke registerReadTools. read-tools.ts (N2, ADR 0042): apps_list_data_sources
    │                     #   (Katalog) + apps_query_records (Record-Store) + apps_query_connector (read-only SQL,
    │                     #   assertReadOnly) + apps_call_http_connector (GET über einen N1-HTTP-Connector; mit Operationen nur deren lesende, ADR 0446) — Handler
    │                     #   eigenständig+getestet. client.ts (ADR 0063): resolveMcpClient — löst den Bearer-Header zu
    │                     #   einem Zugang aus app.mcp_client auf (Hash-Lookup, Ablauf/Widerruf, gedrosseltes
    │                     #   last_used_at) plus die Scope-Konstanten; der Zugang reist als Parameter in jedes Tool.
    │                     #   person.ts (ADR 0423): der Agent einer Person — je Aufruf ihre Sicht, Stufe (nie Verwalter)
    │                     #   und lesbare Tabellen (ohne nach ihr gefilterte); view-tools.ts: apps_list_views/
    │                     #   apps_query_view und apps_search_knowledge (ADR 0425) nur für persönliche Zugänge, mit ihrem Kontext.
    │                     #   audit.ts (ADR 0063): auditMcpCall — JEDER Tool-Aufruf ins audit_log, Kennzahlen statt
    │                     #   Nutzdaten; redactSqlLiterals maskiert die Literale der protokollierten SQL.
    │                     #   opt-in.ts (resolveOptInApp/mcpJson): zentraler Gate für ALLE daten-lesenden/-schreibenden
    │                     #   Tools — App-Opt-in (AGENT_TOOLS_ENABLED) UND App-Positivliste des Zugangs (Grund forbidden). help-tool.ts (ADR 0060):
    │                     #   apps_help — Baustein-Doku aus app.help_doc (Typ-Index bzw. volles Markdown); Plattform-Doku,
    │                     #   daher bewusst ohne App-Opt-in (Token-Gate der Route gilt unverändert).
    │                     #   action-tools.ts (ADR 0254): apps_list_actions/apps_run_action/apps_rollback_run — nur mit
    │                     #   Scope actions:invoke UND ausdrücklichen Apps; nur Seiten-Aktionen der Stufe „sofort",
    │                     #   jeder Aufruf ein ai_run (kind mcp, Urheber mcp:<name>#<id>) im Datenlauf.
    │                     #   build-tools.ts (ADR 0427): Bauen von außen — das Bau-Sortiment aus AGENT_TOOLS
    │                     #   (BAU_SORTIMENT; Ausgeschlossenes mit Grund in BAU_AUSGESCHLOSSEN) als build_<name> plus
    │                     #   build_finish, nur für einen persönlichen Zugang mit Bau-Freigabe (client.bauen);
    │                     #   bauAnleitung = MCP-instructions aus SYSTEM_PROMPT ohne Ausgeschlossenes (ADR 0428).
    │                     #   Route /mcp (routes/mcp.ts), token-gated (APPS_MCP_TOKEN); von außen über den
    │                     #   Frontend-nginx (location = /mcp, ADR 0254).
    │                     #   Cores Agent entdeckt neue Tools automatisch via tools/list — kein Core-Eingriff.
    ├── config-versioning.ts # writeVersionSnapshot()/listVersions()/getVersion() — geteilte
    │                     #   Snapshot-Konvention für Action/Report/Workflow (G4, Migration 024)
    ├── context.ts       # buildSystemContextTree() — ContextTree without an Express req (event/cron runs)
    ├── locale.ts        # Sprache (ADR 0589): instanceDefaultLocale() (DEFAULT_LOCALE), userLocale(person) für
    │                     #   Arbeit ohne Anfrage, setUserLocale(); die eine Stelle für den Sprach-Rückfall;
    │                     #   instanceRegion()/instanceCurrency()/formatLocale() (ADR 0590)
    ├── records/         # App-Record-Store (ADR 0030; seit ADR 0211 je Collection eine Tabelle):
    │                     #   record-page.ts (Paging, Fuß-Kennzahlen und — ADR 0429 — Gruppen: buildRecordGroupSql,
    │                     #   queryRecordGroups; ein kennzahlAusdruck für Fuß und Gruppe, auch über Formeln — ADR 0430),
    │                     #   record-pfade.ts (ADR 0430: Pfade entlang von Verweisen als Felder der Projektion; ADR 0601: Labels aufgelöster Verweise),
    │                     #   formel-kennzahl.ts (ADR 0430: Formel-Kennzahlen prüfen — Felder, Personen, Typ),
    │                     #   collection-table.ts (Auflösung <db_schema>.<collection>, Lese-Projektion
    │                     #   recordSource, prepareRow, Bedingungsnamen, pg-Fehler → Feldbefunde),
    │                     #   protection-error.ts (ADR 0320: AK001/AK002 des Schutz-Triggers → Befunde, auch für
    │                     #   die allgemeine Fehlerbehandlung; ADR 0406: AK003 der Statuskette), collection-meta.ts
    │                     #   (meta: Bedeutung, Kombinationen, Festschreiben/Aufbewahrung, nur anhängen, Regeln,
    │                     #   Statusketten; keepProtection, keepFachregeln), regeln.ts (ADR 0405: Regeln am Datensatz
    │                     #   → CHECK über builder-shared/formel-sql, Vorab-Zählung; ADR 0406: Trigger morfira_ablauf),
    │                     #   geerbte-regeln.ts (ADR 0642: geerbte Regeln, deren Feld der neue Stand nicht kennt),
    │                     #   ddl.ts (DDL-Dienst, ADR 0212: Schema speichern = Struktur ändern auf ddlPool,
    │                     #   confirmLoss/409, Bündel atomar, dropCollection, renameCollection, ensure*CollectionTables;
    │                     #   Schutz-Trigger angleichen, Lockern/Struktur/Löschen bei Geschütztem ablehnen — ADR 0320),
    │                     #   collection-rename.ts + sql-table-rename.ts (PUR, ADR 0235: Name in Konfiguration
    │                     #   an seiner Form, in SQL ersetzen-dann-beweisen; Zielart Schema + sql-schema-rename.ts
    │                     #   für ADR 0269; renameSchemaInBundle: Import ins neue Schema, ADR 0402), collection-usages.ts (Fundorte
    │                     #   aller Apps — Umbenennen und Verwendungssuche), ddl-translate.ts (PUR, ADR 0237:
    │                     #   DDL → Schema-Änderung, Positivliste, schemaToDdl als Rückweg), ddl-script.ts
    │                     #   (Plan/Ausführung über den DDL-Dienst), console-write.ts (ADR 0238: Aktionsabfrage
    │                     #   der Konsole als Schreibrolle — Vorschau, Bestätigung, Schnappschuss), backup-restore.ts
    │                     #   (ADR 0240: Tabelle aus der Sicherung als Schnappschuss, Vergleich, Zeilen zurück), record-store.ts
    │                     #   (queryRecords inkl. where/lookups/offset, upsert/delete/replaceCollection,
    │                     #   Collection-Schema-CRUD + assertUnique + resolveLookups), record-query.ts (pure
    │                     #   Operator→SQL-Builder, getestet), record-schema.ts (pure validateAndCoerce, Mig. 038;
    │                     #   RecordValidationError traegt STRUKTURIERTE Feldbefunde, RecordRowError zusaetzlich
    │                     #   die Datensatz-Nummer — „nr: required" bei 838 Zeilen ist sonst eine Suchaufgabe),
    │                     #   column-mapping.ts (PUR, ADR 0069: Datei-Spalte → Feld des Datenmodells;
    │                     #   suggestColumnMapping raet ueber Feldname/Beschriftung/normalisierte Form,
    │                     #   applyColumnMapping schreibt um, checkColumnMapping meldet Pflichtfelder ohne Quelle),
    │                     #   schema-infer.ts (PURE Schema-Ableitung aus Beispielzeilen/SQL-Spalten — Typen,
    │                     #   select-Optionen, required, keyField-Kandidat, Auffälligkeiten; im Zweifel `text`),
    │                     #   schema-infer-sources.ts (Quellen-Anbindung: Datei-Parser · introspectSchema ·
    │                     #   Bestands-Records — rein lesend, liefert einen Vorschlag),
    │                     #   schema-impact.ts (Auswirkungs-Messung einer Schema-Änderung gegen die echten
    │                     #   Daten — beim Typwechsel dieselbe Rechnung wie der DDL-Dienst, type-conversion.ts),
    │                     #   type-conversion.ts (ADR 0267: Werte beim Typwechsel umwandeln — Lesarten,
    │                     #   Empfehlung, Mehrdeutigkeit; Zuordnung per pg_temp-Funktion im ALTER … USING),
    │                     #   field-types/ (Feldtyp-Seam, Regel 15j: registry.ts + builtin.ts = die sieben
    │                     #   ausgelieferten Typen inkl. reference; record-schema.ts dispatcht nur noch),
    │                     #   sample-data.ts (PUR: deterministische Beispieldatensätze aus dem Schema,
    │                     #   feldnamen-bewusst, Schlüssel-Präfix `sample-` statt Schema-Markierung),
    │                     #   datums-ausdruecke.ts (PUR: `{ $date: "today+3" }` → Datum, ADR 0390),
    │                     #   demo-daten.ts (alle Datumsfelder einer App um N Tage verschieben, eine
    │                     #   Transaktion, festgeschriebene Zeilen bleiben — ADR 0390; Demo-Datensätze
    │                     #   markieren/zählen/entfernen über app.demo_record — ADR 0394),
    │                     #   reference-lookups.ts (PUR: Lookups aus den Referenz-Feldern ableiten —
    │                     #   speist den opt-in `resolveReferences` der record-Datenquelle),
    │                     #   reference-integrity.ts (wer zeigt auf diesen Datensatz? — Lösch-Warnung,
    │                     #   beratend; nur DEKLARIERTE Referenzen zählen)
    ├── file-parsers/    # Datei-Import-Seam (ADR 0030, Regel 15g): registry.ts (registerFileParser),
    │                     #   parsers/{csv,json}.ts (pur), service.ts (importRecordsFromFile → replaceCollection),
    │                     #   zip-limits.ts (entpackte Größe eines XLSX vor exceljs prüfen, ADR 0176)
    ├── audit-service.ts # logAudit()/audit() — write audit_log entries (Phase 14, failure-tolerant;
                         #   Gerät und Nachweis aus dem Kontext, ADR 0328/0420)
    ├── oauth.ts         # OAuth-Autorisierungsserver für fremde Agenten (ADR 0426): Discovery-Metadaten, CIMD/DCR,
                         #   Anfrage prüfen, Zustimmung ⇒ persönlicher Zugang, Token (Code+PKCE, Refresh rotierend)
    ├── mcp-bau.ts       # Bau-Sitzung für Bauen von außen (ADR 0427): je Zugang und App eine offene Klammer mit
                         #   ai_run + Checkpoint (mcp_bau_sitzung, Mig. 257), schließt mit build_finish oder nach
                         #   30 min Ruhe (initBauSitzungsWaechter); bauFreigabePruefen (nur Admin in seiner Sitzung)
    ├── aufsicht.ts      # Gemeinsame Aufsicht (ADR 0424): wartetAufMich (je App über offeneVorlagen/meineAufgaben,
                         #   dazu namentlich Zugewiesenes ohne App), inMeinemNamen (ai_run.verantwortlich),
                         #   ruecknahmeErlaubt, zugewieseneFreigabeEntscheiden — sammelt, keine neue Rechteregel;
                         #   zumStandVorher: Bau-Lauf auf seinen Checkpoint, nur Admins (ADR 0428)
    ├── vorlagen.ts      # Agent legt vor, Mensch gibt frei: anlegen, offene je Mensch (E11), entscheiden →
                         #   führt mit eingefrorenen Parametern im Namen des Freigebenden aus (ADR 0422)
    ├── betrieb-nachweis.ts # alsBetrieb(job, fn) — Zeitplan-Jobs im Namen des Betriebs: Träger system:<job>,
                         #   der Betreiber (ops.betreiber) steht ein (ADR 0420)
    ├── monitoring-service.ts # getMonitoringOverview()/getRunDetail() — read-only Observability-Aggregat
    │                     #   über die Run-/Audit-Tabellen (Zeitraum-Whitelist + appId-Bind, R8, ADR 0024);
    │                     #   Drilldown mit Kennung + KI des Laufs (nur Admins), laeufeMitKennung (ADR 0466)
    ├── app-create.ts    # createApplication() — App anlegen (Schema, Eigentümerrolle, Protokoll); Route
    │                     #   POST /api/admin/apps + Werkzeug create_app (ADR 0288)
    ├── app-personen.ts  # Personen der App (meta.persons) prüfen/setzen → ${user.RECORD} (ADR 0393)
    ├── app-rename.ts    # renameApp() — Kürzel/Schema einer App umbenennen, alles Mitwandernde in einer
    │                     #   app_owner-Transaktion; dryRun = Plan (ADR 0269)
    ├── app-transfer.ts  # exportApp()/importApp() + replaceAppFromBundle() (In-Place-Restore) + pure ID-remap helpers (App-Export/Import, Phase 15)
    │                     #   insertSampleRecords: Vorlagen-Beispieldaten lösen $date/$datetime gegen den Instanz-Tag auf
    │                     #   und werden als Demo-Datensätze markiert (ADR 0401)
    ├── import-vertrauen.ts # „Import = inaktiv" (ADR 0174): was ein Datei-Import deaktiviert anlegt + die Import-Vorschau
    ├── template-share.ts # Vorlagen-Datei schreiben/lesen: Version, Prüfsumme, unbekannte Einstellungen (ADR 0043, 0638)
    ├── beispieldaten.ts # welche Beispielwerte einer Vorlage zu ihren Tabellen passen — für Import und Vorschau (ADR 0638)
    ├── app-package.ts   # App MIT Daten als ZIP (ADR 0241): exportAppPackage() (Cursor, Momentaufnahme)/
    │                     #   importAppPackage() (neue App, Daten in einer Transaktion, Verweise nachgetragen)/loadOrder()
    ├── upload-temp.ts   # receiveToTempFile(): großen Anfragekörper als Strom in eine temporäre Datei (Grenze → 413)
    ├── db-transfer.ts   # Übernahme aus externer DB (ADR 0233): Typ-Abbildung, Zuordnung, runTransfer() — ein Weg für Dialog und Workflow-Schritt db_transfer
    ├── db-transfer-schedule.ts # regelmäßig abgleichen (ADR 0242): Workflow Zeitplan + db_transfer anlegen (vorher prüfen) und je Tabelle wiederfinden
    ├── app-versioning.ts # createAppVersion()/listAppVersions()/restoreAppVersion() — app-WEITE Versionen
    ├── bestandteile.ts  # Bestandteile von Morfira (ADR 0450): Merker über `application.system_key`
    │                     #   (geladen beim Start, aktiviereBestandteilSchutz aus index.ts; ohne Bestandteil
    │                     #   kein Nachschlagen), bestandteilGeschuetzt() = die eine 409-Antwort für Mensch und Agent
    ├── werk-abgleich.ts # Die Bestandteile kommen mit der Version (ADR 0451): gleicheBestandteileAb() liest die
    │                     #   Bündel aus BESTANDTEILE_DIR (gelesen, nie importiert), schreibt den Core-Host um
    │                     #   (buendelMitInternemHost), Prüfsumme vor dem Parse; anlegen/heben/nichts tun unter
    │                     #   Advisory-Lock, Zustand in app.bestandteil_abgleich; Core-Schlüssel aus der Umgebung
    │                     #   als App-Geheimnisse (schreibeBestandteilGeheimnisseVorStart vor listen). Wirft nie.
    ├── stand-erhalten.ts # Was replaceAppFromBundle nicht nehmen darf (ADR 0451): persönliche Layouts (jede
    │                     #   Rückgabe), bei einer Auslieferung Seiten-/Element-Rechte und Variablenwerte —
    │                     #   über Seiten-Kürzel + Ref-Name (Muster ADR 0133), gezählt, was nicht zuzuordnen ist
    ├── factory-state.ts # Werkszustand (ADR 0066): captureFactoryState()/diffAgainstFactory()/
    │                     #   resetPagesToFactory(). Der Auslieferungsstand ist ein MARKIERTER
    │                     #   application_version-Eintrag (is_factory, Mig. 109) — in der DB, weil
    │                     #   bundles/ damals nicht im Container-Image lag (für Bestandteile entfällt er, ADR 0451). Der seitenweise Reset remappt
    │                     #   Index→id über app-transfer (layoutRemap/remapElementChildren) und setzt
    │                     #   Layout + UI-Regeln mit; pure Diff-Logik (canonical/diffPages) getestet.
    │                     #   (application_version, Mig. 057): Snapshot = Export-Bündel + Kurz-/Langtext, Restore via replaceAppFromBundle
    ├── fachrollen.ts    # Fachrollen je App (ADR 0329): einziger Schreibweg für app_role/app_role_member,
    │                     #   Grundrollen fest, Gerät ohne Rolle, gibGrundrolle (Ersteller, Zugriffsanfrage);
    │                     #   Startseite je Rolle + Bündel ohne Mitglieder (fachrollenFuerBuendel/uebernimmFachrollen, ADR 0330)
    ├── seitenrecht/     # Seitenrecht (ADR 0330): sichtbar.ts — sichtbareSeiten (die EINE Entscheidung, Sicht =
    │                     #   gesperrte Seiten + seit ADR 0335 Seiten nur zum Lesen aus `meta.writeRoles`, `sichtAus`,
    │                     #   seit ADR 0336 mit `rollen`); element-recht.ts — elementSicht (Rechte je Element,
    │                     #   Erbfolge über Container/Fragment-Träger, ohneVersteckteKinder);
    │                     #   Vererbung an Unterseiten, menueFuer, startseiteFuer, pruefeSeite (403),
    │                     #   sichtFuerFachrolle (MCP-Bindung); elemente.ts — elementeDerSeiten (die EINE Ableitung
    │                     #   „was bieten die sichtbaren Seiten an“, mit Fragmenten, ADR 0331); angebote.ts —
    │                     #   Bericht/Bild/Notiz-Anhang nur über ein Element einer sichtbaren Seite;
    │                     #   tabellen.ts — Schreibmaske (ADR 0332): tabellenDerSeiten, nach Art anlegen/ändern/
    │                     #   löschen, gezeigte Tabellen (Schema, Schema-Verweise), Uploads;
    │                     #   rechte.ts — Rechte-Übersicht + Seitenrecht setzen + Hinweise (ADR 0333);
    │                     #   ansicht.ts — „Ansehen als Rolle“: Kopf X-Ansicht-Als, Recht, Schreibsperre (ADR 0334);
    │                     #   routen-inventar.ts — jede Route außerhalb /api/admin mit Kategorie (Wächter
    │                     #   seitenrecht-routen-inventar/-routen/-vererbung.test.ts)
    ├── auth/            # Auth-Provider-Registry (G3): types.ts (AuthIdentity/AuthProvider),
    │                     #   registry.ts (registerAuthProvider, AUTH_PROVIDER-Env),
    │                     #   providers/{konten,local,oidc,ldap}.ts (lokale Konten, Dev-Login, Code-Flow+PKCE, LDAP),
    │                     #   konten.ts (lokale Konten, ADR 0280: Argon2id, Anmelden mit Bremse, Stufe/Sperre/Passwort
    │                     #   beenden Sitzungen, eigener Passwortwechsel; Art Person/Gerät, ADR 0328),
    │                     #   geraete.ts (geteiltes Gerät, ADR 0328: PIN-Richtlinie, Personen eines Geräts, PIN-Anmeldung
    │                     #   mit Sperre nach 5 Fehlversuchen je Gerät+Person, Freigabe per Passwort; nie Admin),
    │                     #   revoked-tokens.ts (JWT-Revocation: jti + je Nutzer, revoked_token/revoked_user_session, schließt SSE-Streams)
    │                     #   privileges.ts (Rechte-Stufe je Anfrage frisch vom ausstellenden Provider, ADR 0171)
    ├── actions/         # Action-Engine (Phase 8): engine.ts (runAction), seiten-aktionen.ts (ADR 0253:
    │                     #   welche Aktionen die Seiten anbieten — Prüfung an der Run-Route + Vertrag),
    │                     #   verweis-parameter.ts (ADR 0606: ein Parameter meint einen Datensatz — Name zu
    │                     #   Schlüssel beim Vorlegen, Kandidaten auf ein Suchwort, Anzeigewert für die Karte),
    │                     #   registry.ts (registerStep/
    │                     #   getStepHandler), steps.ts (Kern-Step-Handler inkl. transform/aggregate),
    │                     #   transform-ops.ts (pure applyTransform/aggregateRows, getestet), steps-records.ts
    │                     #   (upsert_record/delete_record → App-Record-Store, ADR 0030), macro-steps.ts
    │                     #   (generischer `macro`-Runtime-Step expandiert action_step_type_manifest, G7 v2), steps-io.ts
    │                     #   (Export/I-O-Steps, Phase 17: http_request/send_email/excel_export/pdf_export),
    │                     #   webhook-token.ts (Inbound-Webhook-Token erzeugen/hashen — gespeichert nur der Hash, ADR 0179),
    │                     #   webhook-signatur.ts (rein: Signaturprüfung HMAC/Token, Zeitstempel-Toleranz, Handshake
    │                     #   erkennen) + webhook-eingang.ts (Deklaration lesen, Geheimnis auflösen, Körper/Kopfzeilen
    │                     #   fürs Ereignis, Ablehnung/Handshake protokollieren, letzte Zustellungen — ADR 0441),
    │                     #   steps-report.ts (render_report → PDF-Artefakt via report-service), steps-ai.ts
    │                     #   (KI-Daten-Steps ai_classify/extract/summarize + ai_generate freie Generierung, R2),
    │                     #   steps-orchestration.ts + graph-executor.ts (invoke_action/for_each/try — Sub-Aktion
    │                     #   inline auf derselben Transaktion via executeActionSubgraph, Zyklus-Schutz invokeStack,
    │                     #   try = SAVEPOINT-Fehlergrenze success/error), steps-files.ts (import_file → Parser-Seam,
    │                     #   save_resource → application_resource), steps-wasm.ts (wasm_transform →
    │                     #   skill-WASM-Sandbox, ADR 0032/AL5), steps-remote.ts (remote_call → Out-of-Process-
    │                     #   Plugin-Service, ADR 0032/AL6), steps-documents.ts (load_resource/ocr_extract/
    │                     #   ai_vision_extract → Scan-Verarbeitung via services/ai/document-extract.ts, ADR 0033),
    │                     #   steps-e-invoice.ts (e_invoice → services/e-invoice/, XML oder ZUGFeRD als Artefakt, ADR 0315/0318; e_invoice_read, ADR 0319),
    │                     #   log-Step in steps.ts, step-types.ts, types.ts;
    │                     #   statement-check.ts (ADR 0641: PREPARE je query-/write-Schritt als Schreibrolle der App, führt nichts aus),
    │                     #   authored-error.ts (ADR 0641: abgelehntes SQL → Befund des Datenmodells mit Feldbeschriftung)
    ├── connectors/      # Externe Datenquellen (Phase 9): service.ts (queryConnector/testConnector),
    │                     #   registry.ts (registerDriver/getDriver), guards.ts (assertReadOnly,
    │                     #   connectorPoolKey), drivers/{postgres,mysql,mssql,remote}.ts + sql-placeholders.ts
    │                     #   (pure $n→?/@pN-Übersetzung für mysql/mssql; mariadb teilt den mysql-Treiber
    │                     #    (MySQL-Wire, kein eigenes Treiber-Modul); remote = Out-of-Process-Treiber,
    │                     #    AL6-Connector-Variante: delegiert read-only SQL via HTTP-Contract an Plugin-Service)
    ├── http-connectors/ # Deklarativer HTTP-/REST-Connector-Deskriptor (N1, ADR 0039): auth.ts (pure
    │                     #   applyAuth: Auth-Union → Header/Query, Token-Quelle injiziert; geteilt mit den
    │                     #   Mail-Wegen: resolveOAuth2ClientRequest, openOAuth2Session, ADR 0438), build.ts
    │                     #   (buildHttpRequest/joinUrl, Vorgabe-Token-Quelle, sendWithAuthRenewal),
    │                     #   openapi.ts (pure descriptorFromOpenApi: JSON-OpenAPI → Deskriptor mit Secret-
    │                     #   Platzhaltern; oauth2+clientCredentials → oauth2_client), service.ts
    │                     #   (loadHttpConnector/testHttpConnector — SSRF-Guard + Timeout; sendet nur über
    │                     #   sendViaConnector, 401-Erneuerung), oauth2-client.ts (OAuth2 Client Credentials,
    │                     #   ADR 0435: Token-Abruf ohne Weiterleitung, Speicher im Prozess — Schlüssel mit
    │                     #   Eigentümer connector/mail (ADR 0438) —, single-flight,
    │                     #   Bewertung nach 401 mit Ruhezeit), oauth2-error.ts (OAuth2TokenError mit
    │                     #   strukturierten Teilen, fuerNichtAdmin), aktivierung.ts (pure
    │                     #   aktivierungsBefund: was die Zustimmung zum Einschalten nennt, ADR 0353),
    │                     #   verwendung.ts
    │                     #   (findeConnectorVerwendungen: wer die Kennung nennt — Lösch-Sperre, ADR 0354),
    │                     #   request-secrets.ts (RequestSecrets: was an einer gebauten Anfrage geheim ist —
    │                     #   displayUrl/redact/redactError, die Anzeige-Fassung für alles außer dem
    │                     #   Versand, ADR 0437), oauth2-user.ts (verbundenes Konto, `oauth2_user`, ADR 0442:
    │                     #   Speicher der Verbindung — pgStore über application_http_connector_oauth +
    │                     #   _state, Mig. 259 —, Erneuerung mit Rotation, single-flight je Verbindung,
    │                     #   invalid_grant ⇒ reconnect_required; sichere/uebertrageVerbindungen beim
    │                     #   Zurückholen einer App-Fassung), oauth2-user-verbinden.ts (startConnect/
    │                     #   completeConnect/disconnect/connectionStatus: state an Connector + Admin,
    │                     #   Rückruf-Schlüssel je Connector, iss, PKCE S256, Code-Tausch, Konto aus dem
    │                     #   id_token, Widerruf RFC 7009 nur an festgehaltene Adresse; Haken für PUT/DELETE),
    │                     #   operation.ts (pure buildOperationRequest: Operation +
    │                     #   Werte → fertige Anfrage, Kodierung/Typen/fehlende Werte, ADR 0439),
    │                     #   operation-refs.ts (Verweise der connector_call-Schritte und der Datenquellen
    │                     #   auf Operationen prüfen: Speichern, Import, Entfernen/Ändern einer Operation,
    │                     #   check_app — ADR 0440/0443), openapi-katalog.ts (Index großer API-Beschreibungen:
    │                     #   Abruf/Hochladen, Worker mit Grenzen, Speicher 15 min, BM25-Suche, Vorschlag —
    │                     #   ADR 0444) mit openapi-werkstatt.ts (läuft im Worker-Thread: Parsen JSON/YAML,
    │                     #   Index, Auszug, Vorschlag; ohne relative Importe),
    │                     #   operation-stufe.ts (Connector/Operation für die Risikostufe und den Hinweis
    │                     #   „ohne Freigabe“, wie ein Lauf sie jetzt lädt — ADR 0446), lese-werkzeug.ts
    │                     #   (leseAngebot/leseOperation: Agenten lesen an Connectoren mit Operationen nur
    │                     #   deren lesende, Werte wörtlich — MCP + Bau-Assistent, ADR 0446),
    │                     #   aufruf-protokoll.ts (protokolliereAufruf je Aufruf einer Operation, wer aus dem
    │                     #   Kontext, nie Werte; zaehleQuellenAbruf bündelt Datenquellen je Minute —
    │                     #   connector_aufruf, ADR 0446), aufruf-sicht.ts (Aufrufe für die Aufsicht und die
    │                     #   Übersicht am Connector, samt Abruf im Takt), agenten-quellen.ts
    │                     #   (pruefeQuelleFuerAgent: welche Datenquelle ein Agenten-Werkzeug ausführen lässt —
    │                     #   test_data_source, debug_resolve_page, Ansichten; ADR 0446 § 4a),
    │                     #   vorlagen/ (Konnektor-Vorlagen,
    │                     #   ADR 0447: index.ts — Werksvorlagen, Datei lesen = fremd, Vorschau/Anlegen immer
    │                     #   inaktiv über die Regeln des Datei-Imports, Export, Herkunft am Connector (Mig. 267);
    │                     #   werk/*.json — die Vorlagen ab Werk, Format `connector-template.ts` in zod-schemas;
    │                     #   skill-vorlagen.ts — Vorlagen aktiver Skills aus dem Manifest, geprüft bei jedem
    │                     #   Laden wie eine Datei, ADR 0449). Daneben
    │                     #   services/connector-call.ts (Schritt connector_call beider Engines + Probelauf
    │                     #   der Verwaltung, sendet über runHttpStep, ADR 0440) und services/schritt-fehler.ts
    │                     #   (SchrittFehler: neutrale Meldung, Art + Teile, Gegenstelle nur in den Teilen;
    │                     #   gespeichert als error_info — Mig. 258) mit schritt-fehler-sicht.ts (fehlerFuer:
    │                     #   Gegenstelle nur für Admins angehängt; ohne AppError, damit die Diagnose sie lädt);
    │                     #   services/database-error.ts gibt Fehlern der Datenbank dieselben Teile (ADR 0641).
    │                     #   Von der `api`-Datenquelle (data-source.ts) via httpConnectorId genutzt — auch
    │                     #   mit einer lesenden Operation (data-sources/sources/api-operation.ts, ADR 0443).
    ├── intake/          # Dokument-Intake-Provider-Seam (ADR 0038 + 0040, Mig. 075+077): registry.ts
    │                     #   (registerIntakeProvider/getIntakeProvider), providers/{imap,filesystem,webdav}.ts
    │                     #   (imap: imapflow+mailparser/UID-inkrementell, Passwort oder OAuth2-Token per
    │                     #   XOAUTH2 aus der Sitzung des Service, ADR 0438; filesystem: gemountetes Verzeichnis +
    │                     #   SMB-Race-Schutz mtime+%%EOF; webdav: Nextcloud/ownCloud via webdav-client — alle lazy,
    │                     #   Datei-Dedup über sync_state.seen; löschen/verschieben erst in acknowledge nach dem Speichern, ADR 0608),
    │                     #   providers/file-mime.ts (Endung→MIME), mapping.ts
    │                     #   (pure intakeToResources), service.ts (pollIntake → writeResource + application_resource
    │                     #   + emit resource:uploaded/<targetEvent> + sync_state; intakeCredentials: Passwort
    │                     #   oder Token-Sitzung, Fehler nur bereinigt; testIntake mit Stufe token/login/protocol), poller.ts (initIntake/
    │                     #   stopIntake — nur aus index.ts, gemeinsamer Ticker, features.intake-gegatet;
    │                     #   intakeTick = ein Rundgang ohne Timer, für Tests)
    ├── retention/       # Löschkonzept (ADR 0045, Mig. 078): actions.ts (registerRetentionAction-Registry +
    │                     #   Built-ins delete/archive/anonymize inkl. Record-History-Purge über app.history_purge_records;
    │                     #   Geschütztes nie fällig (guard, ADR 0320); pure anonymizeValue/
    │                     #   anonymizeData; anonymize markiert via anonymized_at + dueWhere), targets.ts (kuratierter
    │                     #   SYSTEM_RETENTION_TARGETS-Katalog), runner.ts (previewPolicy/executePolicy/
    │                     #   runActivePolicies — batch-weise je 500 in eigener TX, retention_run-Protokoll + audit +
    │                     #   retention:completed-Event; pure buildRecordDueQuery/cutoffDate), scheduler.ts
    │                     #   (initRetentionScheduler — täglich zur retention.runHour-Stunde,
    │                     #   nur aus index.ts, features.retention-gegatet)
    ├── scheduling/      # Geteilter Tages-Scheduler (daily-scheduler.ts: createDailyScheduler +
    │                     #   parseRunHour) — Minuten-Ticker, feuert einmal täglich zur instance_setting-
    │                     #   Stunde; genutzt von Retention (ADR 0045) und Backup (ADR 0046)
    ├── backup/          # Backup-Scheduler (ADR 0046, Mig. 079): service.ts (runBackup = pg_dump -Fc
    │                     #   beider Schemas + Ressourcen-tgz nach BACKUP_DIR, layout-kompatibel zu
    │                     #   scripts/backup.sh — restore.sh stellt beide Arten her; ohne .env, MANIFEST
    │                     #   weist darauf hin; Rotation backup.keep über pure selectBackupsToPrune,
    │                     #   In-Process-Mutex, backup_run-Protokoll + audit + backup:completed/:failed-
    │                     #   Events), scheduler.ts (initBackupScheduler — 2 Uhr, VOR der Retention;
    │                     #   still ohne BACKUP_DIR, features.backups-gegatet)
    ├── js-functions.ts  # Gespeicherte Rechenvorschriften (application_js_function, Mig. 111, ADR 0068):
    │                     #   CRUD + Testlauf + SHA-256-Hash. Der Code ist ein ARTEFAKT, kein Step-Feld —
    │                     #   bei jedem Lauf neu erzeugter Agenten-Code waere der von Audit-Befund S-01
    │                     #   beschriebene Fall, und „deterministisch" gilt erst durch das Einfrieren ueber
    │                     #   die Zeit. Bewusst KEINE Muster-Pruefung des Quelltexts: Die Sicherheit liegt
    │                     #   allein in der Sandbox; eine Blocklist waere S-01 in neuer Form.
    ├── solver/           # Optimierungsmodelle (application_solver_model, Mig. 139, ADR 0147):
    │                     #   models.ts = CRUD + Querverweis-Pruefung + kanonisierter SHA-256-Hash.
    │                     #   Gespeichert wird die STRUKTUR (Parameter/Variablen/Restriktionen/Ziel),
    │                     #   nie ein Laufzeitwert — damit ein Sprachmodell die Werte liefern kann,
    │                     #   ohne zu bestimmen, WAS gerechnet wird (dieselbe Lehre wie ADR 0068,
    │                     #   dort fuer Code). Der Hash ist ueber sortierte Schluessel gebildet:
    │                     #   ein Hash, der bei gleicher Struktur wandert, belegt nichts.
    │                     #   compile.ts = Struktur + Werte -> EINE Zwischenform (nummerierte
    │                     #   Variablen, lineare Gruppen, Zielvektor); vier Engines mit vier
    │                     #   Lesarten waeren vier Arten, dasselbe zu verstehen. run.ts = die
    │                     #   einzige Stelle, an der aus einer Belegung eine Antwort wird (Zeilen,
    │                     #   Kennzahlen, Erklaerung). registry.ts = Seam `registerSolverEngine`.
    │                     #   engines/ = greedy (universell, nie `optimal`), assignment
    │                     #   (Kuhn-Munkres, exakt fuer die reine 1:1-Zuordnung, lehnt bei
    │                     #   Summenrestriktionen ab), local_search (seed-gesteuert), shared.ts
    │                     #   (EINE Zulaessigkeitsdefinition fuer alle — Hungarian meldete sonst
    │                     #   `optimal` fuer Unloesbares). values.ts = die drei Zufluesse der Werte.
    │                     #   Der PROMPT fuer die KI liegt nicht hier, sondern in zod-schemas
    │                     #   (solver-prompt.ts): erzeugt aus der Struktur, damit er nicht driftet,
    │                     #   und ausschliesslich ueber die PARAMETER — Restriktionen stehen nie
    │                     #   drin (ADR 0149). Abruf ueber …/solver-models/:name/prompt.
    │                     #   Die LAUFZEIT-Sicht (/apps/:appId/solver-models/:name/fields, ADR 0150)
    │                     #   gibt bewusst nur die Parameter-Deklaration heraus — nie Restriktionen,
    │                     #   Variablen oder Ziel: Wer das Formular ausfuellt, soll Werte liefern,
    │                     #   nicht erfahren, wie gerechnet wird. Ein Waechter prueft den Quelltext.
    │                     #   jobs.ts + reaper.ts + service-client.ts = der Weg zum Solver-DIENST
    │                     #   (ADR 0151): Einmal-Token je Auftrag statt eines Benutzers (R12 verlangt
    │                     #   einen), atomare Einloesung, minuetlicher Waechter gegen den Dienst,
    │                     #   der nie antwortet. Rueckruf-Route: routes/solver.ts (token-gated wie
    │                     #   der Inbound-Webhook, aber auftragsgebunden und einmalig).
    ├── setup-status.ts  # Inbetriebnahme-Status: LLM-Verbindung / Identität gegenüber Core (act_as) /
    │                     #   Embedder der Wissensbasis (beide nur mit Core, ADR 0155) / Anmeldung / Sicherung /
    │                     #   Alarm-Empfänger / erste App (kein Bestandteil zählt) / Wissen freigegeben
    │                     #   (warn, solange außer Instanz-Admins niemand eine Rolle hat, ADR 0453),
    │                     #   je ok|warn|todo mit Ziel-Pfad. Bewusst GETRENNT
    │                     #   von ops/status.ts: dort die DAUERüberwachung einer laufenden Instanz (Disk,
    │                     #   Backup-Alter, Fehlerraten), hier die EINRICHTUNG — Fragen, die genau einmal
    │                     #   beantwortet werden. Ersetzt die Terminal-Anweisungen am Ende von install.sh.
    │                     #   Route GET /api/admin/operations/setup; UI: AdminSetup (Tab im Monitoring-
    │                     #   Bündel) + app-unabhängige Seite /setup + Banner auf dem StartScreen.
    │                     #   `warn` zählt NICHT als offen (ein Dev-Login in einer Evaluationsumgebung
    │                     #   ist eine bewusste Wahl, kein vergessener Schritt). Wächter: setup-status.test.ts
    │                     #   Anmeldung und Alarm-Empfänger teilen ihre Bewertung mit betriebs-check/ (ADR 0376).
    ├── betreuung/       # Fernbetreuung (ADR 0513): statusbericht.ts —
    │                     #   baueStatusbericht (pur, Allowlist: nur Zahlen/Zeitpunkte/Schlüssel, nie
    │                     #   detail/Alarmtext/Fehlermeldung/Route/Namen), erzeugeStatusbericht (holt die
    │                     #   Quellen, prüft gegen statusberichtSchema aus @morfira/zod-schemas), fehlerArt,
    │                     #   fehlerBereich, kontenStufe; Kennung der Instanz in `betreuung.instanz`.
    │                     #   Route GET /api/admin/operations/statusbericht; UI AdminStatusbericht (Reiter
    │                     #   `betreuung` in Betrieb › Zustand). Wächter: statusbericht-vertrag.test.ts
    │                     #   betreuer.ts (ADR 0514, Mig. 293): Betreuer anlegen/listen/widerrufen, Token
    │                     #   `mfb_…` nur als Hash, betreuerZumToken, notiereAbruf (Zähler). plugin-text.ts:
    │                     #   alsPluginText (Monitoring-Plugin-Zeile, nur aus dem Bericht). Eingang
    │                     #   routes/betreuung.ts (GET /api/betreuung/status, Modul → Token → Berechtigung),
    │                     #   Verwaltung routes/admin/betreuung.ts (/api/admin/betreuer); Check-Skripte in
    │                     #   apps/frontend/public/betreuung/. Wächter: betreuung-zugang.test.ts,
    │                     #   check-skript.test.ts (Frontend)
    │                     #   support-bundle.ts (ADR 0515): baueNeutralesBundle/baueProtokollBundle (pur),
    │                     #   erzeugeSupportBundle (gegen das Schema geprüft); Routen GET /api/admin/support-bundle
    │                     #   und GET /api/betreuung/bundle (bundle:read). Wächter: support-bundle.test.ts
    │                     #   push.ts (ADR 0516, Mig. 294): richtePushEin (Geheimnis im Speicher), sendePush
    │                     #   (signiert X-Hub-Signature-256, guardedFetch), pushRunde/pushAlarm,
    │                     #   startBetreuungPush (nur index.ts). Wächter: betreuung-push.test.ts
    │                     #   leitstand.ts (ADR 0517, Mig. 295): Einträge anlegen/widerrufen, empfangeMeldung
    │                     #   (Token → Signatur → Vertrag → Zeitfenster → Wiederholung → Bindung), Zustand
    │                     #   (veraltet nach 45 min). Eingang routes/leitstand.ts, Verwaltung
    │                     #   routes/admin/leitstand.ts; UI AdminLeitstand + StatusberichtAnsicht. Wächter: leitstand.test.ts
    │                     #   totp.ts (ADR 0518): TOTP nach RFC 6238 (pur). wartung.ts: Faktor einrichten,
    │                     #   Fenster öffnen/schließen, fuehreHandlungAus (Faktor → Fenster → Handlung → Code →
    │                     #   AUSFUEHRUNG), Protokoll in betreuer_handlung (Mig. 296). Wächter: wartungsfenster.test.ts
    │                     #   rueckweg.ts (ADR 0519): Auftrag für den Host-Timer scripts/rueckweg.sh
    │                     #   (<BACKUP_DIR>/auftraege, feste Liste, Lebenszeichen). Wächter: rueckweg*.test.ts
    ├── betriebs-check/  # Betriebs-Check (ADR 0376): register.ts (registerBetriebsCheck, Frist je Prüfung,
    │                     #   werfend/hängend ⇒ `unbekannt`, Ampel + Sortierung), pruefungen.ts (die eingebauten
    │                     #   Prüfungen, Registrierung beim Import über index.ts), bewertungen.ts (pure,
    │                     #   geteilt mit setup-status.ts: devLoginAktiv, bewerteAlarmEmpfaenger, bewerteHttps),
    │                     #   start-warnungen.ts (index.ts merkt collectKeyWarnings). Route GET
    │                     #   /api/admin/operations/check; UI AdminBetriebsCheck (erster Reiter im Betrieb-Bündel)
    │                     #   + Banner auf dem StartScreen + Zähler im Menü (nav-status liest betriebsCheckStand,
    │                     #   Zwischenstand 5 min). connector-konten.ts: Prüfung connectorKonten (aktive
    │                     #   REST-API mit verbundenem Konto, unverbunden/neu zu verbinden, ADR 0442).
    │                     #   bestandteile.ts: Prüfung bestandteile (Abgleich der Bestandteile, ADR 0451 —
    │                     #   Fehler/„läuft noch“/fehlender Core-Schlüssel, nie ok ohne Zeile dieses Starts).
    │                     #   Wächter: betriebs-check.test.ts
    │                     #   Host-Meldungen (ADR 0377) liegen in ops/host-meldungen.ts: <BACKUP_DIR>/meldungen/
    │                     #   <job>.json, geschrieben von Host-Jobs per docker exec (Synology: sicherung-extern,
    │                     #   scripts/meldung-updates.sh: updates mit `werte`). Phase 2 (ADR 0378):
    │                     #   bewertungen-phase2.ts (pure: Morfira-Stand, Betriebssystem, Zertifikat),
    │                     #   ops/zertifikat.ts (TLS zur eigenen https-Origin). Wächter: betriebs-check-phase2.test.ts
    │                     #   Wurzel der eigenen CA (ADR 0584): bewertungen-wurzel.ts (pure), ops/wurzelzertifikat.ts
    │                     #   (/morfira-root.crt, Kette mit dieser Wurzel, gemerkter Fingerabdruck tls.wurzel). Wächter:
    │                     #   wurzelzertifikat.test.ts
    │                     #   Core (ADR 0464, Thema `core`): core-bewertung.ts (pure, ohne Registrierung —
    │                     #   CORE_PRUEFUNGEN Core-Prüfung → Punkt/Schwere/Seite, coreZiel aus der Gliederung,
    │                     #   coreAusfaelle auch für den Alarm `core-zustand`), core-pruefungen.ts (coreErreichbar
    │                     #   + je Prüfung ein Punkt, eine geteilte Abfrage über ai/core-status.ts, `operations`
    │                     #   mit Netzproben aus Cores Zwischenspeicher, Core ADR-064/072; ohne Core `entfaellt`).
    │                     #   Wächter: betriebs-check-core.test.ts
    │                     #   Messwerte (ADR 0513): CheckBefund.werte (nur Zahlen/Wahrheitswerte unter
    │                     #   Schlüsseln) — gehen in den Statusbericht; `detail` bleibt in der Instanz.
    │                     #   Benachrichtigungen (ADR 0465): ops/core-ereignisse.ts (Ereignisse des Core jede
    │                     #   Minute abholen, `core_ereignis`, Behandlung nach CORE_EREIGNIS_BEHANDLUNG — Alarm,
    │                     #   Meldung an Instanz-Admins, Protokoll; Entprellung über die Tabelle),
    │                     #   ops/alarm-empfaenger.ts (Empfängerliste ops.alertEmails, alte Form lesbar),
    │                     #   ops/benachrichtigungen.ts („Wer bekommt was?“). Wächter: core-ereignisse.test.ts,
    │                     #   core-ereignisse-pg.test.ts
    ├── skills/sandbox/  # wasm-runner.ts (reine WASM-Transform, LEERER Import-Satz — nur env.memory) und
    │                     #   js-runner.ts (QuickJS-in-WASM fuer js_transform, ADR 0068). Zwei Runner, weil das
    │                     #   QuickJS-Modul 19 Emscripten-Importe mitbringt und der strenge Import-Satz des
    │                     #   WASM-Pfads dafuer aufgeweicht werden muesste. Beide: Worker-Thread + harte Limits.
    │                     #   Beim JS-Runner ist der Worker PFLICHT — nach einem Stack-Overflow bricht
    │                     #   QuickJS' dispose() unfangbar ab und riss im Spike den Prozess mit; ebenso der
    │                     #   Deadline-Interrupt (ein Speicherlimit haelt keine Endlosschleife).
    │                     #   worker-slots.ts: prozessweiter Semaphor vor JEDEM Worker-Start
    │                     #   (SANDBOX_MAX_WORKERS, begrenzte Warteschlange, ADR 0176).
    ├── secrets/         # Secrets-Provider-Seam (G1): service.ts (resolveSecret/parseSecretRef +
    │                     #   setSecret/listSecrets/deleteSecret), registry.ts (registerSecretProvider),
    │                     #   crypto.ts (AES-256-GCM, SECRETS_KEY), providers/{env,db}.ts
    ├── workflows/       # Workflow-Engine (Phase 11): engine.ts (startWorkflow + resumeWorkflowRun mit
    │                     #   optionalem Daten-Output), automatik-herkunft.ts (agent_stand/eingeschaltet an
    │                     #   Workflow und Aktion — wer als Agent baute, wer einschaltete; ADR 0448), registry.ts, steps.ts (Step-Typen in 5 Kategorien —
    │                     #   Steuerung/Daten/Integration/KI/Orchestrierung; Daten-/IO-/KI-Steps nutzen die
    │                     #   geteilten Helfer transform-ops/validate-ops/http-fetch/email/report-service/ai/
    │                     #   data-enrich — kein Engine-Sonderfall, ADR 0019), assignment.ts (canActOnStep —
    │                     #   Step-Zuweisung), interaction.ts (buildInteractionColumns/applyInteractionOutput —
    │                     #   user_interaction-Step, ADR 0037), event-bus.ts (emit/subscribe +
    │                     #   matchesEventPattern), triggers.ts (initWorkflowTriggers — nur aus index.ts, nie createApp/Tests)
    │                     #   wartepunkte.ts (wartepunktBruch/wartendeLaeufeSichern — trägt die Fassung den Wartepunkt
    │                     #   wartender Läufe? Prüfung beim Fortsetzen und Speicher-Sperre, ADR 0309)
    │                     #   lauf-gedaechtnis.ts (protokollWert/variablenAbbild/variablenUnterschied — Endstand und
    │                     #   Unterschied je Schritt als Abbild, Dateien ohne Inhalt, ADR 0414)
    │                     #   aufgabe.ts (Aufgabe = wartender user_interaction-Knoten durch seinen Vertrag:
    │                     #   taskView/checkTaskReturn/taskVisibleFiles — einzige Stelle, an der Lauf-Daten eine
    │                     #   Seite erreichen, ADR 0415), lauf-dateien.ts (Lauf-Ablage: dateienAuslagern am
    │                     #   Wartepunkt, dateienEinlesen beim Fortsetzen, Upload/Download, ADR 0415),
    │                     #   meine-aufgaben.ts (actingUserInApp mit Fachrollen, meineAufgaben, laufProtokoll —
    │                     #   ADR 0416), aufgaben-meldung.ts (aufgabeMelden: Benachrichtigung bei Zuweisung),
    │                     #   fristen.ts (Fristen-Wächter: overdue-Kante oder einmalige Erinnerung, ADR 0417)
    │                     #   abfrage/ (Abfrage-Trigger `poll`, ADR 0445, Mig. 263): kern.ts (rein: was neu ist,
    │                     #   Marke/Merkliste, Zurückweichen, Fehler-Art, Abdruck, Start-Variablen), abruf.ts (über
    │                     #   runOperation/runHttpStep; Delta-Runde mit gespeicherter Folgeadresse), speicher.ts
    │                     #   (Stand-Tabelle: Sperre + Fencing, Läufe und Stand in einer Transaktion, Protokoll),
    │                     #   poller.ts (Ticker aus initWorkflowTriggers, abfrageAusfuehren, angelegte Läufe starten),
    │                     #   verweise.ts (Speicher-Prüfung und OPERATION_IN_USE-Fundstellen); dazu
    │                     #   services/prozess.ts (Kennung dieses Backend-Prozesses, Lebenszeichen-Frist — verwaiste
    │                     #   Läufe und Sperren, ADR 0445 M4/K5)
    │                     #   Persistentes Event-Log (P3.8r, Mig. 071): services/events/event-log.ts hängt per
    │                     #   subscribeWorkflowEvents einen Subscriber an, der jedes Event durabel in application_event
    │                     #   schreibt (Event-Bus bleibt pur) — initEventLog() nur aus index.ts; read-only GET /api/admin/events;
    │                     #   Schlüssel, die ein Ereignis als `unprotokolliert` markiert (Webhook-Körper), nur als Platzhalter (ADR 0441)
    ├── skills/          # Skill-Modell (Agentic Low Code, Stufe A+B / ADR 0032): seam-registry.ts
    │                     #   (registerSkillSeam — der Skill-Mechanismus ist selbst ein Seam), seams/
    │                     #   {element-type,action-step-macro}.ts (deklarativer Apply/Remove über die
    │                     #   bestehenden Manifest-Tabellen), manifest.ts (pure parseSkillManifest),
    │                     #   capabilities.ts (pure: Step→Capability, genutzt⊆deklariert⊆gehalten,
    │                     #   Runtime-Grant-Check; B/AL3), signature.ts (pure Ed25519-Provenienz, B/AL4),
    │                     #   catalog.ts (lokal seedbarer Skill-Katalog, B/AL4), seams/transform-fn.ts +
    │                     #   sandbox/wasm-runner.ts (WASM-Sandbox: Worker-Thread/Timeout/Memory-Cap/leere
    │                     #   Imports für reine Transforms, C/AL5), seams/remote-step.ts (Out-of-Process-
    │                     #   Plugin-Service, C/AL6 — Adapter in actions/steps-remote.ts), seams/build-time-plugin.ts
    │                     #   (deklariert Abhängigkeit auf ein geladenes In-Process-Plugin, C/AL7), seams/http-connector.ts
    │                     #   (liefert Konnektor-Vorlagen, legt nichts an; Hook `pruefen`, ADR 0449), beispiele/
    │                     #   (beispiel-konnektor.skill.json — Muster für Systemhäuser, im Katalog), service.ts (install/
    │                     #   activate/deactivate/uninstall/update/restore/approve — transaktional, kein eval)
    ├── plugins/         # Build-Zeit-Plugin-Loader (Agentic Low Code, C/AL7, ADR 0003/0032): types.ts
    │                     #   (BuildTimePlugin-Contract + kuratierte PluginRegistrationApi), registry.ts
    │                     #   (geladene Plugins, reiner Index), loader.ts (loadBuildTimePlugins — nur aus
    │                     #   index.ts beim Start, BACKEND_PLUGINS, dynamischer Import, fail-fast)
    └── ai/              # KI (Phase 16 + G2): agenten-automatik.ts (was ohne Menschen läuft und was ein
                         #   Agent davon einschalten darf: workflowWirkung/aktionsWirkung = deriveActionRisk,
                         #   ohneMenschenErreichbar, bindungsProblem — ADR 0448), providers/ (LLM-Provider-Registry: neutraler
                         #   LlmProvider-Contract + registerLlmProvider + anthropic-Treiber +
                         #   openai-compatible-Treiber (Morfira Core/jedes OpenAI-kompatible Gateway, reines fetch)),
                         #   llm-client.ts (provider-neutrale Fassade, Auswahl über die Verbindung — und die EINE
                         #     Zählstelle: jeder Modellaufruf schreibt eine ai_usage-Zeile, ADR 0180, samt
                         #     Kosten zum Aufrufzeitpunkt, ADR 0182, und dem PII-Schutz für externe
                         #     Verbindungen vor dem Versand, ADR 0186/0255),
                         #   pii-schutz.ts (PII-Schutz ADR 0255: je Verbindung pseudonymize/redact/block/measure,
                         #     Platzhalter ⟦TYP_n⟧, Zuordnung je KI-Lauf nur im Speicher, Rückübersetzung von
                         #     Text/Strom/Werkzeug-Argumenten, signierte Denkblöcke unberührt, Fehlschlag laut),
                         #   pii-messung.ts (Nachweis-Form, Obergrenze PII_MESS_GRENZE, Fehlerzähler, ADR 0186),
                         #   ai-pii-sicht.ts (Auswertung „Personenbezogene Daten an externe Verbindungen", ADR 0186),
                         #   cost-bearer.ts (Kostenträger-Kontext per AsyncLocalStorage: gesetzt von requireAuth,
                         #     runAction, der Workflow-Engine; runInAiRun ordnet Aufrufe ihrer ai_run-Klammer zu;
                         #     trägt auch den Nachweis — verantwortlich/ausfuehrend, geerbt statt ersetzt,
                         #     nachweisLuecken zählt Schreibvorgänge ohne Verantwortlichen, ADR 0420),
                         #   ai-usage.ts (Verbrauchsnachweis schreiben + Sicht „KI-Verbrauch": heute/30 Tage je App,
                         #     Kostenträger, Art, Modell, Tagesverlauf in der Instanz-Zeitzone, ADR 0180),
                         #   ai-cost.ts (KI-Kosten, ADR 0182: kostenErmitteln — gemeldet vor Preisliste vor keinen —,
                         #     Preisliste ai_price, Kurse ai_exchange_rate, Instanz-Währung ai.cost.currency,
                         #     umrechnen (ohne Kurs getrennt, nie 0), Nachberechnung mit Vorschau),
                         #   ai-budget.ts (KI-Kontingent, ADR 0181: Regeln pflegen + assertWithinAiBudget —
                         #     die Prüfstelle vor jedem Modellaufruf, aufgerufen nur aus llm-client.ts;
                         #     strengste Regel, 429 AI_BUDGET_EXHAUSTED, entprellter ops:alert,
                         #     withAiBudgetNotice für den Hinweis der Laufzeit-Routen),
                         #   ai-runs.ts (die Klammer um einen KI-Lauf, ai_run — ADR 0120/0176),
                         #   ki-nutzung.ts (wo eine App KI nutzt: modellBezuege über Elemente/Fragmente/
                         #     Aktionen/Berichte, Urteil der Laufzeit je Stelle, ungenutzte Freigaben,
                         #     Kontingent der App — ADR 0471),
                         #   app-standards.ts (Modell-Standards je App: ai.app.<id>.default_model[.<fn>],
                         #     appDefaultModelFor — die App-Stufe der Kette, ADR 0470), ai-functions.ts
                         #     (KI-Funktionen + Vererbung, geteilt von llm-client und app-standards),
                         #   standard-ueberdeckung.ts (welche Modell-Standards mit anderem @slug die geltende
                         #     Standardverbindung überdecken — für den Hinweis der Verbindungsseite, ADR 0467),
                         #   core-status.ts (Statusfrage an Morfira Core für den Inbetriebnahme-Status:
                         #     trägt der Schlüssel act_as? sucht jede Wissensbasis nach Bedeutung? — ADR 0155),
                         #   core-kosten.ts (KI-Kosten ohne Doppelzählung, ADR 0463: holt die eigenen Läufe des
                         #     Core über GET /v1/morfira/usage ab — Marke = jüngste Core-Zeile, ON CONFLICT,
                         #     Ticker alle 5 min, POST …/ai-usage/core-import; ohne Core nichts),
                         #   replacement-advisor.ts (KI-Ersetzungs-Assistent: schlägt ai_*-Steps für manuelle Schritte vor; rein heuristisch/read-only über GET /api/admin/actions/:id/ai-suggestions, proaktiv im Action-Builder via features/admin/AiSuggestionsPanel sichtbar — P2.4),
                         #   data-enrich.ts (geteilte classify/extract/summarizeRows — Action+Workflow KI-Steps;
                         #     onlySchemaFields: Modellausgabe nur auf die Schema-Schlüssel, ADR 0172),
                         #   element-context-sources.ts + element-model.ts (Laufzeit-KI: Kontextquellen und
                         #     erlaubtes Modell aus der gespeicherten Element-Konfiguration, ADR 0162/0172),
                         #   document-extract.ts (Scan→Daten, ADR 0033: extractDocumentText OCR via tesseract.js/pdf-parse,
                         #     extractDocumentFields Vision-LLM — geteilt für load_resource/ocr_extract/ai_vision_extract-Steps),
                         #   tools.ts (validierte Tools, kein Roh-Write — Überblick/Inspizieren
                         #   get_app_overview (App-Meta+Seiten/Elemente+Collections+Actions+Workflows in einem Aufruf) +
                         #   list_collections/describe_collection/list_page_elements/list_actions/list_workflows,
                         #   Edit update_element/update_page + layout_page (semantische Sections→alle Breakpoints)
                         #   + set_app_theme (app-scoped+audit), dazu list_app_templates +
                         #   suggest_ai_replacements),
                         #   tools-daten.ts (ADR 0252: write_record/run_action — Datensätze ändern, gestuft
                         #     nach deriveActionRisk, Löschen/Seiteneffekt nur mit Code, nur im Datenlauf;
                         #     ADR 0390: $date/$datetime-Ausdrücke, shift_demo_dates mit Code; ADR 0446:
                         #     Stufe mit dem Connector von jetzt, Grenze „nur lesende Operationen“),
                         #   kanonisch.ts (ADR 0642: JSON mit sortierten Schlüsseln, Grundlage der Bestätigungscodes),
                         #   neu-definieren.ts (PUR, ADR 0642: define_collection behält Ungenanntes, nennt Weggefallenes),
                         #   tools-connector-lesen.ts (ADR 0446: read_connector_operation — lesende
                         #     Operationen eines Connectors; assertKeinFreierPfad für test_data_source),
                         #   tools-rechte.ts (ADR 0333: list_access, set_page_roles, save_role — keine Personen);
                         #   tools-blick.ts + blick-befunde.ts (ADR 0396: look_at_page — Seite im Dienst „Blick“
                         #     als der Mensch des Laufs öffnen, Rohwerte zu Befunden bewerten, Text fürs Modell);
                         #   bild-regel.ts + bild-an-modell.ts + bild-pruefliste.ts (ADR 0490: darf ein
                         #     Foto an die Verbindung, Bild-Kanal des Laufs mit Deckel und Rückfall,
                         #     Begleittext, Prüflisten-Kondensat aus pruefliste-v2.json);
                         #   abnahme.ts (ADR 0398: Abnahme der Plattform nach dem Bau — geänderte Seiten
                         #     ansehen, einmal zurückspielen, Vermerk unter der Antwort);
                         #   tools-aufbau.ts (ADR 0285/0286: layoutSicht für list_page_elements,
                         #     list_reports/get_report, set_navigation + listPagesSicht — Menübaum, Icons, Startseite),
                         #   tools-helfer.ts (reqAppId/capJson, geteilt ohne Ringimport),
                         #   bestandteil-werkzeuge.ts (ADR 0450: jedes Werkzeug eingeordnet — baut/
                         #     betreiber/liest/instanz; vor dem Handler in agent.ts und mcp/build-tools.ts),
                         #   layout-defaults.ts (pur: typ-bewusste Slot-Größen + Größen-Constraints
                         #     + Zeilen-Packer placeElement für add_element — Design-Defaults Phase 0, ADR 0016),
                         #   layout-composer.ts (pur: composePageLayout — Section-Grammatik → Grid-v3-Layouts
                         #     für default/tablet/mobile, Layout-Grammatik Phase 1, ADR 0016;
                         #     ADR 0391: linter-frei per Eigenschaftsprüfung),
                         #   layout-befunde.ts (ADR 0391: Design-Linter-Befunde + Gegenvorschlag in der
                         #     Antwort von layout_page), design-meldung.ts (deutsche Reparatur-Texte je
                         #     Design-Befund, geteilt von builder-validate und layout-befunde),
                         #   action-sql-findings.ts (ADR 0641: SQL-Befunde der Aktionen für check_app und
                         #     als sqlProblems in der Antwort von create_action/update_action),
                         #   page-archetypes.ts (Seiten-Muster als Registry-Daten für layout_page),
                         #   theme-presets.ts (kuratierte Theme-Paletten als Daten für set_app_theme, ADR 0007/0016),
                         #   agent.ts (Builder-Tool-Loop),
                         #   chat.ts (Runtime-Chat), system-prompt.ts, conversations.ts (Fäden des
                         #   Admin-Assistenten je Admin, E2/ADR 0086); skill-gespeister Laufzeit-Agent
                         #   (ADR 0032/AL8): skill-tools.ts (dynamische Tool-Komposition aus aktiven
                         #   Skill-Makros), skill-runtime.ts (runSkillMacro — ein Makro auf eigener TX,
                         #   AL3-Grant-Check + Audit + dry-run; Werkzeug-Eingaben sind Werte, ADR 0184),
                         #   runtime-agent.ts (Tool-Loop, RBAC editor)
```

> Router-Mounts sind in `app.ts` definiert; die Reihenfolge dort ist maßgeblich. `notFoundHandler` + `errorHandler` müssen **als Letztes** registriert bleiben. Neue Routen werden in einen bestehenden Router einsortiert, nicht als loser Router daneben.

## Dienst „Blick“ (`apps/blick/`, ADR 0396)

Eigenes Workspace-Paket mit eigenem Abbild (Overlay `docker-compose.morfira.blick.yml`, nur im Netz
`blick-net` ohne Ausgang). `server.ts` — `POST /blick`, `GET /health`, höchstens zwei Blicke zugleich;
`blick.ts` — Auftrag prüfen (nur Pfade), Seite als der Mensch öffnen, auf `data-page-ready` warten,
fremde Ursprünge abbrechen, füllende Elemente und gescheiterte Quellen aus der Seiten-Antwort;
`roh-messung.ts` — läuft im Browser (ohne Importe): Leerraum, innerer Überhang, Tipp-Ziele (mit Art,
Ort und `ref`, ADR 0397), Wortumbrüche. `fonts-local.conf` — `sans-serif`/`system-ui` = Liberation Sans
(ADR 0397). Browser-Test über `pnpm test:blick`.

## Frontend Structure (`apps/frontend/src/`)

```
src/
├── main.tsx                    # App bootstrap (TanStack Router + Query providers)
├── router.tsx                  # Route tree
├── index.css                   # Tailwind entry
├── lib/
│   ├── api-client.ts           # Fetch wrapper — unwraps { data } / throws ApiClientError
│   │                           #   (code, details, status, requestId)
│   ├── resource-links.ts       # Klick-Wächter: Links auf /api/resources/… mit Token laden — aufbewahrte
│   │                           #   Dateien gibt es ohne Anmeldung nicht (ADR 0320); in main.tsx installiert
│   ├── api-error-text.ts       # PUR: Fehler → Meldung + HANDLUNGSEMPFEHLUNG + Diagnose-Code
│   │                           #   (ADR 0069). Uebersetzt Schema-Issues/Lesefehler ueber ihren
│   │                           #   `code`, nicht ueber die englische Servermeldung; Correlation-Id
│   │                           #   nur, wo der Nutzer selbst nichts tun kann. Anzeige:
│   │                           #   features/admin/ErrorNotice.tsx
│   ├── record-issue-text.ts    # PUR: ein Befund des Datenmodells als Satz, für Formular, Zelle und
│   │                           #   Lauf-Meldung (ADR 0641)
│   ├── i18n.ts                 # i18next-Init (Sprachen aus dem Manifest, ADR 0026); der Erkenner merkt nichts
│   ├── locale-preferences.ts   # PUR: welche Sprache gilt — chooseLocale/applyLocalePreferences (ADR 0589)
│   ├── format-locale.ts        # Formatieren mit Sprache plus Region (en + DE → en-DE) und Instanz-Währung:
│   │                           #   useFormatLocale(), currentFormatLocale(), currentCurrency() (ADR 0590)
│   ├── local-id.ts             # Id fuer client-lokale Zwecke (Flow-Knoten/-Kanten). crypto.randomUUID
│   │                           #   gibt es NUR im Secure Context; im LAN ueber HTTP fehlt sie — genau
│   │                           #   der Normalfall einer On-Prem-Instanz ohne Zertifikat (Regel 30a)
│   └── clipboard.ts            # Kopieren mit execCommand-Rueckfallebene (navigator.clipboard ist
│                               #   ebenfalls Secure-Context-only) — meldet, OB es geklappt hat
├── stores/
│   └── auth-store.ts           # Zustand auth state (token, user)
└── features/
    ├── auth/                   # LoginPage; GeraetPage + geraet-pin.ts (Personenauswahl eines geteilten Geräts, ADR 0328)
    ├── shell/                  # AppShell, AppNav, AppSwitcherModes (chrome around pages);
    │                           #   assistent-knoepfe.ts (welche Assistenten-Knöpfe: bei eingeschaltetem
    │                           #   Schalter nur die Leiste, mit Bezug „diese App“, ADR 0605);
    │                           #   **Layout-Anordnung:** Das SYSTEMLOGO (ohne eigenes das Morfira-
    │                           #   Zeichen /favicon.svg, SystemMarke.tsx) steht ganz oben links — in der
    │                           #   App-Leiste, ohne Leiste vor dem Namen ueber dem Seiten-Menue (ADR 0472;
    │                           #   es gehoert zur Instanz, nicht zum Inhalt) und fuehrt
    │                           #   zurueck auf den Startbildschirm; das per-App HEADER-BILD sitzt an
    │                           #   seiner frueheren Stelle in der Kopfzeile (vorher absolut mittig,
    │                           #   was bei breiten Werkzeugleisten schief wirkte).
    │                           #   AppSwitcherModes.tsx = fuenf Darstellungen der App-Auswahl, gewaehlt
    │                           #   ueber die instanzweite Einstellung `ui.app_switcher`: sidebar (Kachel-
    │                           #   leiste links, Default/bisheriges Verhalten), sidebar-wide (mit Namen),
    │                           #   dropdown (ueber dem Menue — dann traegt die Menue-Spalte auch die
    │                           #   Auswahl), tabs (Reiter in der Kopfzeile), none (nur Startbildschirm).
    │                           #   Jeder Modus rendert DIESELBE Liste (die Apps des Kunden, kundenApps);
    │                           #   keiner versteckt Apps. fester-einstieg.ts + FesterEinstieg.tsx = der
    │                           #   feste Einstieg von Wissen (ADR 0453, Platz seit ADR 0472): einstiegsOrt
    │                           #   (modus) — Leiste unten ueber dem Instanz-Symbol mit Trennlinie, tabs
    │                           #   erster Reiter, dropdown/none Zeile unten in der Menuespalte ueber
    │                           #   „Instanz verwalten“ (menueFussClass); nie in der Liste der Apps.
    │                           #   nav-collapse.ts = pure Klapp-Logik des Menues (ADR-los, Regel: ein
    │                           #   Eintrag verschwindet, sobald IRGENDEIN Vorfahre zu ist — nicht nur der
    │                           #   direkte Elternteil); der Modus haengt als `meta.collapseMode` an der
    │                           #   ELTERN-Seite, Anfangszustand aus der Konfiguration, danach gewinnt der
    │                           #   Nutzer-Klick. `badgeCount` = Zaehler am Eintrag (ADR 0192; zugeklappt
    │                           #   mit der Summe der Unterseiten), Quelle: GET /apps/:appId/nav-counts.
    │                           #   start-page.ts = Startseite einer App (ADR 0190; seit ADR 0330 nennt
    │                           #   /nav sie je Person: Fachrolle, sonst App, nur wenn sichtbar; sonst
    │                           #   erste Menueseite) + mergeAppMeta (App-Formular behaelt fremde Felder).
    │                           #   start-app.ts = welche App `/` oeffnet (ADR 0352): ui.start_app, wenn
    │                           #   sie in der App-Liste der Person steht (auch Wissen), sonst die erste
    │                           #   App des Kunden, ohne sie fuer Nicht-Admins Wissen (ADR 0453).
    │                           #   mobile-nav.ts = Menuespalte unter md als Overlay (ADR 0191), Werkzeuge
    │                           #   hinter „Mehr“ (ADR 0194), Zeile des festen Einstiegs (ADR 0453), Titel im Modus
    │                           #   tabs + Trennlinie der Leiste (ADR 0454). KeinZugang.tsx = Auskunft unter /<app>
    │                           #   und /<app>/<seite>, wenn die App nicht in der Liste der Person steht (ADR 0454).
    │                           #   ShareTargetPage/share-target.ts = /teilen
    │                           #   leitet Geteiltes an die Seite mit meta.shareTarget weiter (ADR 0193).
    │                           #   OAuthZustimmung = /oauth/authorize, Zustimmung für einen fremden Agenten (ADR 0426).
    │                           #   ConnectorOAuthCallback = /oauth/connector-callback/<Schlüssel>, Rückruf-Seite
    │                           #   des Connector-Verbindens (außerhalb der Anmeldeschranke: merkt code/state vor
    │                           #   der Login-Umleitung, schließt angemeldet ab; ADR 0442).
    │                           #   AppNav nimmt `embedded`, wenn die Shell die Spalte stellt;
    │                           #   AppNav rendert ein MEHRSTUFIGES Menü (Baum aus application_page.parent_id,
    │                           #   Tiefen-Einrückung via page-editor/page-tree.flattenTree); Seiten mit
    │                           #   meta.showInMenu===false sind ausgeblendet (nur per Link erreichbar);
    │                           #   Seiten ohne Seitenrecht (meta.roles, ADR 0330) liefert /nav gar nicht;
    │                           #   theme-vars.ts (G5: meta.theme → --app-accent/Logo, pur+getestet);
    │                           #   shellStyle = Shell der INSTANZ (Stil + Farb-Setting) über resolveShell aus
    │                           #   builder-shared/shell.ts; Farben der Shell nur aus Rollen --shell-*/--kopf-*
    │                           #   in index.css; Rahmen + Inhaltsfläche (rahmenFlaecheClass, data-shell-*)
    │                           #   (ADR 0537–0539).
    │                           #   **Kopfzeile in drei Zonen (ADR 0338):** Suchfeld · Bau-Werkzeuge
    │                           #   (umrandeter Block: Ansehen als, KI-Assistent, Inspektion) · Anwender-
    │                           #   Assistent, HilfeMenue (Hilfe-Center + Session & Diagnose), Glocke,
    │                           #   KontoMenue (Initialen; Hell/Dunkel, Sprache, „Konto & Berechtigungen …“,
    │                           #   Abmelden). HeaderMenu.tsx = gemeinsames Aufklappmenü; kopfzeile.ts =
    │                           #   istApple (⌘K vs. Strg K).
    │                           #   UserInfoModal (über das KontoMenue → Tab-Pop-up Profil/
    │                           #   Berechtigungen/Einstellungen inkl. Dark-Mode+Sprache+Abmelden; Logik pur
    │                           #   in user-display.ts, getestet; Reiter „Agenten“ = AgentenZugaenge.tsx + AgentEinbinden.tsx/einbindung.ts (Einbindung je Client, ADR 0425), Zugang
    │                           #   für den eigenen Agenten, nur mit Instanz-Schalter, ADR 0423);
    │                           #   features/aufsicht/: AufsichtPage (/aufsicht) + AufsichtKnopf (Kopfzeile, Zähler),
    │                           #   ConnectorAufrufe + AufrufTabelle (Connector-Aufrufe, ADR 0446; die Tabelle nutzt
    │                           #   auch admin/ConnectorAufrufUebersicht am REST-Connector),
    │                           #   features/verwaltung/ (ADR 0432): Verwaltung als Modus der Seitenleiste —
    │                           #   register.ts (Menüpunkte, Einstiegsziel je Ebene), modus.ts (Modus aus der
    │                           #   Adresse + Kontext), VerwaltungNav (Leiste im Modus), VerwaltungEinstiege
    │                           #   („Verwalten“, Instanz-Symbol, Kopfzeilen-Titel), VerwaltungRahmen (Pfad + Titel
    │                           #   über der Reiterleiste), use-nav-status.ts (Zähler); NavCount.tsx (shell/);
    │                           #   Übersicht je Ebene (ADR 0433): VerwaltungUebersicht (Rechte-Tor),
    │                           #   UebersichtApp/UebersichtInstanz, UebersichtTeile (Wert, Hinweise, Kacheln),
    │                           #   uebersicht-quellen.ts (Abfragen der Reiter, gleiche Query-Schlüssel);
    │                           #   Instanz-Ebene ohne App (ADR 0434): weiterleitungen.ts (UMGEZOGEN + Routen
    │                           #   der alten Adressen), rueckweg.ts (zuletzt geöffnete App je Tab, Rückweg);
    │                           #   Core-Verwaltung in der Verwaltung (ADR 0452): Abschnitt „KI & Wissen“ im
    │                           #   Register (Einträge aus BESTANDTEIL_EINTRAEGE, @morfira/zod-schemas, dazu
    │                           #   der gemischte Eintrag „KI-Modelle“ /admin-global/ai-models, ADR 0462),
    │                           #   bestandteil-routen.tsx (je reinem Eintrag /admin-global/ai-…),
    │                           #   BestandteilEintragSeite (Rahmen + Reiterleiste), BestandteilReiter (ADR 0461:
    │                           #   eine Seite eines Bestandteils als Reiter — App aus GET /api/admin/bestandteile
    │                           #   und Hinweis je Reiter, auch in gemischten Einträgen), reiter-aliasse.ts (alter
    │                           #   ?tab= → neuer Ort, ADR 0461; Gliederung Seite → (Eintrag, Reiter) =
    │                           #   BESTANDTEIL_SEITEN_ORTE), coreConsoleRouten in weiterleitungen.ts
    │                           #   (/core-console[/<seite>] → Reiter); shared/anwender-apps.ts (drei
    │                           #   Listen: kundenApps ohne Bestandteile, anwenderApps ohne die
    │                           #   Core-Verwaltung, festeEinstiege = Wissen — ADR 0452/0453, Wächter
    │                           #   anwender-apps.test.ts); shared/app-name.ts (appAnzeigeName: ein Bestandteil
    │                           #   heißt, wie das Produkt ihn nennt — ADR 0454); UebersichtInstanz zeigt „Wissen noch niemandem
    │                           #   freigegeben“ aus dem Inbetriebnahme-Schritt `wissen` (ADR 0453);
    │                           #   ADR 0424;
    │                           #   Inspektions-Knopf (ScanSearch, nur isAdmin) schaltet den Laufzeit-Inspektionsmodus
    │                           #   (stores/inspect-store.ts) → ElementWrapper blendet je Element einen Lupen-Knopf ein
    │                           #   (ScanSearch, kein Zahnrad), der den Element-Blick öffnet (features/diagnose/ElementBlick.tsx);
    │                           #   von dort springt „Im Builder öffnen“ in den Page-Builder + selektiert das Element vor
    │                           #   (EditorShell verbraucht pendingSelect) — an Bestandteilen nur Diagnose (ADR 0142, 0452);
    │                           #   der Knopf sitzt ÜBER dem Element (bottom-full), damit er dessen Inhalt nicht verdeckt —
    │                           #   dafür löst LayoutGrid im Modus das Clipping der Rasterzelle (Wächter: inspect-overlay.test.tsx);
    │                           #   zusätzlich lädt der PageRenderer dann mit ?debug=1 und gibt über
    │                           #   page-viewer/inspect-logger.ts strukturiert in die Browser-Konsole aus
    │                           #   (Context-Variablen, ausgeführte SQL+$n-Bindings, aufgelöste Daten, Reloads);
    │                           #   Header-Button Sparkles (nur isAdmin) öffnet AiAssistantPanel — von rechts
    │                           #   einfahrendes Fenster mit dem geteilten Chat-Kern AiAgentChat (= KI-Builder-Agent,
    │                           #   features/admin/), Kontext = aktuell geöffnete App (siehe ADR 0016)
    │                           #   Header-Button BookOpen (jeder Nutzer) öffnet das Hilfe-Center (features/help/)
    ├── help/                   # Hilfe-System (ADR 0060). HelpButton/HelpDialog = Baustein-Hilfe im
    │                           #   Eigenschaften-Panel der vier Builder (Katalog + FTS + Admin-Edit);
    │                           #   HelpCenterPage = derselbe Bestand als eigene Seite (/help bzw.
    │                           #   /$appSlug/help): nach Kategorie gruppierter Katalog + Suche, öffnet für
    │                           #   den Einzeltreffer denselben HelpDialog (kein zweiter Renderer);
    │                           #   PageHelpDialog = Endnutzer-Hilfe einer Seite aus page.meta.help —
    │                           #   der einzige Hilfe-Kanal, der sich NICHT an die Bauenden richtet;
    │                           #   geöffnet aus dem Hilfe-Menü der Kopfzeile (ADR 0364), gemeldet vom
    │                           #   PageRenderer über stores/page-help-store.ts;
    │                           #   help-markdown.tsx (Markdown + <details>-Vorverarbeitung + Suchtreffer-
    │                           #   Hervorhebung), use-help-doc.ts (Lesen/Suche über /api/help — alle Rollen;
    │                           #   Abfrageschlüssel mit i18n.language), HelpLanguageBadge.tsx (Thema nur in
    │                           #   der anderen Sprache, AP6); der Admin-Editor hat DE/EN-Reiter
    │                           #   StartScreen.tsx = Startbildschirm ohne geoeffnete App (drei Wege:
    │                           #   Vorlage/KI/leer; eigener Bereich „Teil von Morfira“ mit Wissen, nie im
    │                           #   Raster „Alle Apps“, ADR 0453; KI-Karte folgt dem features.ai-Schalter, Nicht-Admins
    │                           #   bekommen eine Erklaerung statt 403-Knoepfen) + Banner fuer offene
    │                           #   Einrichtungsschritte (services/setup-status.ts) und offene Muss-Punkte
    │                           #   des Betriebs-Checks (services/betriebs-check/, ADR 0376);
    │                           #   CommandPalette.tsx = Schnellsuche ⌘K/Strg+K ueber drei getrennt gehaltene
    │                           #   Quellen: feste Oberflaechen-Ziele, Instanz-Objekte (/api/search, RBAC-gescoped)
    │                           #   und die Baustein-Hilfe (/api/help/search) — Tailwind-only, keine Dependency
    ├── notifications/          # SSE Real-Time (Phase 10): notifications-store (reduceSse + leader
    │                           #   election), use-notifications, NotificationBell, RunProgressToasts
    ├── shared/                 # Querschnitts-UI ohne fachlichen Bereich (Regel 19d).
    │                           #   AiMarkdown.tsx = der Text eines Sprachmodells als Markdown, an EINER Stelle
    │                           #   (Chats, Agenten-Läufe, Zusammenfassung, Gremium; Tabellen scrollen, kein
    │                           #   HTML, keine Bilder — ADR 0599; ESLint lässt react-markdown sonst nur für
    │                           #   verfassten Inhalt zu)
    │                           #   Belege.tsx (+ belege-text.ts, belege-typen.ts) = die Belegleiste unter der Antwort
    │                           #   beider Assistenten: je Abfrage ein Eintrag, aufgeklappt die Tabelle der Seite, mit den
    │                           #   Rechten von heute nachgelesen (ADR 0600; die Ladefunktion kommt vom Assistenten)
    │                           #   ConfirmDialog.tsx = die EINE Sicherheitsabfrage der Plattform
    │                           #   use-dialog-fokus.ts = Tastatur eines modalen Dialogs (Escape mit
    │                           #   `vorDemSchliessen` — fragt vor dem Verwerfen, verbrauchtes Escape zählt nicht —,
    │                           #   Fokus-Falle, Fokus hinein/zurück auf den Auslöser; schweigt, wenn ein anderer aria-modal darüber liegt —
    │                           #   ADR 0449; Connector-Dialoge, Bauform dazu in admin/connector-vorlagen/
    │                           #   dialog-bauform.ts)
    │                           #   (i18n, Dark-Mode, Escape bricht ab, Fokus auf dem Bestaetigen-Knopf);
    │                           #   ConfirmProvider.tsx = Provider (einmal in main.tsx) + useConfirm(),
    │                           #   das die Abfrage als Promise liefert — `if (await confirm({ text }))`
    │                           #   ersetzt das native window.confirm ueberall in Admin/Builder/Runtime.
    │                           #   use-floating-panel.ts = schwebende Fenster am Knopf, im Bild gehalten
    │                           #   (Portal + fixed, unten oder oben, nie ueber den Rand; ADR 0266) —
    │                           #   Icon-Wahl, Mehrfachauswahl-Filter, Speicherfehler der Tabellenzelle.
    │                           #   use-bestandteil.ts / bestandteil-im-cache.ts = ist die App ein Bestandteil von
    │                           #   Morfira (ADR 0450)? — die zweite liest stores/bestandteil-store.ts (die AppShell
    │                           #   legt die Kürzel ab), für Laufzeit-Bausteine ohne Abfrage-Kontext;
    │                           #   BestandteilHinweis.tsx = der Satz an Stelle eines gesperrten Editors.
    ├── elements/               # registry.ts + one folder per element type (text, kpi, table, …);
    │                           #   element-icons.ts = Emoji je Element-Typ fuer die Editor-Palette
    │                           #   (loeste die lokale getEmoji-Funktion ab, die 11 von 60 Typen abdeckte —
    │                           #   der Rest war ein leeres Quadrat). Pendant fuer Steps:
    │                           #   admin/flow-builder/step-icons.ts; Report-Bloecke sind ueber
    │                           #   `Record<ReportBlockType, string>` bereits am Compiler gesichert.
    │                           #   Waechter gegen neue Luecken: element-icons.test.ts;
    │                           #   input/BarcodeScan.tsx = Kamera-Scan per BarcodeDetector (input.scan, ADR 0400);
    │                           #   table/DataTable.tsx = zentraler Tabellen-Baustein (App + Admin, siehe Architektur);
    │                           #   table/CardList.tsx = Darstellung „Als Karten“ der Tabelle (options.cards, ADR 0392):
    │                           #   rendert die Zellen + Aktionszelle der Tabelle als Karten, keine eigene Datenwelt;
    │                           #   table/RowToggle.tsx = Aufklapp-Pfeil einer Zeile, füllt die Zelle (ADR 0636);
    │                           #   EmptyState.tsx = sprechender Leerzustand der Datenelemente: unterscheidet
    │                           #   „keine Datenquelle konfiguriert" (Bauzustand — es wurde nie etwas angefragt)
    │                           #   von „Quelle lieferte nichts"; fuer Admins ein Knopf in den Page-Builder
    │                           #   (Vorselektion ueber den Inspect-Store, gleicher Weg wie das Inspect-Zahnrad).
    │                           #   Pure Helfer hasDataSource/emptyReason (getestet). DataTable nimmt ihn
    │                           #   ueber `emptyContent`; die Admin-Tabellen behalten den schlichten Text
    │                           #   ai-budget.ts + AiBudgetNotice.tsx = KI-Kontingent im KI-Element (ADR 0181):
    │                           #   Hinweis „85 % des heutigen KI-Kontingents verbraucht" aus `budgetNotice`,
    │                           #   Sperre (429 AI_BUDGET_EXHAUSTED) als übersetzter Satz mit Bereich und Stand
    ├── sql/                    # Geteilter, dialekt-fähiger SQL-Baustein (Editor/Viewer-neutral):
    │                           #   SqlEditor (CodeMirror+Dialekt+Schema-Autocomplete), SqlBuilder (visuell:
    │                           #   Diagramm-Pane + Form-Raster), SqlCanvas + TableNode (MS-Access-artiger
    │                           #   React-Flow-Diagramm-Editor: Tabellen per DnD, Joins per Handle-Connect,
    │                           #   Spalten per Checkbox; lazy), sql-canvas-model.ts (pure Modell-Mutationen),
    │                           #   SqlField (Modus-Umschalter Text/Grafisch), SqlEditorModal + SqlPopupField
    │                           #   (Admin: Editor im Pop-up, SQL-String zurück ins Textfeld), build-sql.ts (pure),
    │                           #   dialect.ts, use-schema/use-sql-runner. Genutzt von DataSourceEditor,
    │                           #   ActionStepFields und den sql-editor/sql-builder-Elementen — kein Import aus page-editor
    ├── json-editor/            # Geteiltes CodeMirror-JSON-Editorfeld (E1, Editor/Viewer-neutral):
    │                           #   JsonEditor (Syntax-Highlight, Dark-Mode) + jsonError (pure Prüfung).
    │                           #   Genutzt vom json-field-Element und dem record-form-Feldtyp 'json'
    ├── icons/                  # Icon-Set-Registry (Plugin): registry.ts (registerIconSet/renderIcon),
    │                           #   types.ts (IconSet, parseIconValue `<setId>:<name>`), Icon.tsx,
    │                           #   IconPicker.tsx (generischer, set-agnostischer Picker), sets/boxicons.tsx
    │                           #   (Namen aus builder-shared/icon-names.ts, ADR 0286). Genutzt von AppSwitcherModes + AppFormModal.
    ├── page-context/           # PageContextProvider, page-context-state (ref-pub/sub + overrides + bus),
    │                           #   use-page-context, use-element-value (reaktive Hooks),
    │                           #   event-bus (TypedEventBus; `receive` hält ein Ereignis, bis sein Empfänger
    │                           #   geladen ist, ADR 0641), flow-store (sessionStorage flow-Scope)
    ├── page-viewer/            # Runtime renderer — PageRenderer, ElementRenderer, LayoutGrid,
    │   │                       #   dependency-graph + collect-token-refs, UiRulesEngine, ElementWrapper,
    │   │                       #   PageEventBridge (Bus→Aktion); hooks/ (use-page-data, use-breakpoint…; UI-Regeln kommen mit dem Seiten-Load, ADR 0178)
    │   │                       #   ausgeblendete-zeilen.ts: Sichtbarkeit für das Raster — ab Gen. 2 fallen Zeilen ausgeblendeter Elemente zusammen (ADR 0502)
    │   └── hooks/
    ├── page-editor/            # Visual editor — EditorShell, EditorCanvas, ConfigForm, editor-store
    │   │                       #   (Zustand + zundo); imports page-viewer for live preview.
    │   │                       #   Phase 13: token-completion (CodeMirror ${…}-Autocomplete), DebugPanel.
    │   │                       #   config-path.ts (buildConfigPatch — dotted keys → nested config);
    │   │                       #   ADR 0082 — Eigenschaften-Ordnung: config-facets.ts (die sechs Fächer,
    │   │                       #   Duden, Nummernkreis, dependsOn-Auswertung), config-field-render.tsx
    │   │                       #   (ein Feld: FieldRow/DynamicField), AllSettingsDialog (Vollansicht),
    │   │                       #   PlacementFacet (Fach 7: Geometrie + Auto-Aktualisierung, am Ende);
    │   │                       #   ADR 0362/0363 — Container-Kinder: container-bearbeiten.ts (PUR: Fächer,
    │   │                       #   Eltern, Einfügen mit Zyklus-Sperre), ContainerFaecherEditor (Feldtypen
    │   │                       #   container-slots/-children), ContainerBuehne (Bühne auf der Leinwand,
    │   │                       #   Ziele vor Zellen über buehneZuerst in EditorDndContext), ElternHinweis;
    │   │                       #   strukturierte config_schema-Feldtypen: TableColumnsEditor +
    │   │                       #   table-config/ (Aktions-/Spalten-/Sortier-Editoren mit Aktions-/Icon-Picker, ADR 0028;
    │   │                       #   AddRowIssues + add-row-fix.ts (PUR): Befunde der Anlege-Prüfung mit
    │   │                       #   Wegen hinaus, column-focus-store: Sprung zur Spalte, ADR 0258);
    │   │                       #   PageRolesField: „Sichtbar für“ = Seitenrecht meta.roles (ADR 0330);
    │   │                       #   PageManagerBar: Seiten per Drag-and-Drop sortieren + verschachteln
    │   │                       #   (parent_id, mehrstufiges Menü) über die puren Helfer in page-tree.ts
    │   │                       #   (flattenTree/getProjection/buildReorder, dnd-kit-Tree-Projektion, getestet);
    │   │                       #   Reorder/Create/Delete/Save invalidieren ['app-nav'] → Menü sofort aktuell
    │   └── hooks/
    └── admin/                  # AdminPages, CreatePageModal (App-bezogen) +
                                #   AdminApps (Bündel Apps/Versionen/Werkszustand über AdminTabs), AppFormModal, AppVersionsPanel (app-weite Versionen, global, app-unabhängig) +
                                #   ActionBuilderShell (+ integrierte ActionManagerBar-Liste links), ActionStepFields, action-steps (Phase 8) +
                                #   action-step-fields/ (Regel 15a: eine Feld-Komponente je Step-Typ + Registry `index.ts`;
                                #     ActionStepFields.tsx ist reiner Dispatcher. Datei-Gruppierung = die thematischen
                                #     `services/actions/steps-*.ts` des Backends; Wächter: action-step-fields.test.ts) +
                                #   AdminDataSources (Tab „Datenquellen" = ein Container, zwei Abschnitte:
                                #     AdminConnectors/ConnectorFormModal = Datenbank (Phase 9) und
                                #     AdminHttpConnectors/HttpConnectorFormModal = REST-API, ADR 0039 (mit
                                #     HerkunftZeile: woraus angelegt, Skill fehlt/neuer, ADR 0449);
                                #     connector-vorlagen/ = „Aus Vorlage“ (Werk, Datei, Skill), Export-Vorschau,
                                #     dialog-bauform.ts (Hülle/Kopf/Inhalt/Fuß aller Connector-Dialoge), ADR 0447/0449;
                                #     token-fehler.ts = Satz zum gescheiterten Token-Abruf, ADR 0435, und zur
                                #     abgelehnten Mail-Anmeldung, ADR 0438;
                                #     OAuth2ClientFields + oauth2-client-form.ts = OAuth2-Felder und -Prüfungen,
                                #     geteilt von REST-API und Dokument-Eingang (IntakeFormModal), ADR 0438;
                                #     OAuth2UserFields + oauth2-user-form.ts = Felder des verbundenen Kontos,
                                #     OAuth2UserConnection = Zustand/Verbinden/Trennen unter dem Connector,
                                #     connector-oauth.ts = Rückweg und Fehlersatz (geteilt mit der Rückruf-Seite
                                #     shell/ConnectorOAuthCallback), ADR 0442;
                                #     connector-operations/ = Operations-Editor (Entwurf ↔ Operation, übersetzte
                                #     Befunde issue-text.ts, Fundstellen operation-usages.ts) + Probelauf +
                                #     OperationParamInput (ein Feld je Parameter, auch im Schritt und in der
                                #     Datenquelle), ADR 0439; OperationImport = „Aus API-Beschreibung
                                #     übernehmen“ (ADR 0444);
                                #     ConnectorCallForm = Formular des Schritts connector_call für Aktion und
                                #     Workflow, ADR 0440; Satz eines Schrittfehlers: shared/schritt-fehler-satz.ts) +
                                #   AdminLlm, LlmConnectionFormModal (Verbindungen + Modell-Standards der Instanz,
                                #     ADR 0065; Reiter „Verbindungen“ von „KI-Modelle“, ADR 0462) +
                                #   AdminAppKi („Diese App › KI“, ADR 0471: LlmGrantsSection lesend, AppKiStandards
                                #     = Modell-Standards der App aus dem Erlaubten (ADR 0470), Nutzungsverzeichnis,
                                #     Kontingent der App) +
                                #   AdminKiModellePage (KI & Wissen › „KI-Modelle“, gemischter Eintrag, ADR 0462:
                                #     Verbindungen + Freigaben (AdminLlmFreigaben, Matrix App × Verbindung, ADR 0468)
                                #     + Preise der Apps, Modelle im Core/Assistenten/Playground des
                                #     Bündels; Liste ki-modelle-gliederung.ts, Kopfzeile KiModelleKopf.tsx, Reiter
                                #     AdminKiPreise = ai-usage/AiCostSettings; ModelSelect: Assistenten (Core) als
                                #     eigene Gruppe) +
                                #   connections/ (geteilt über beide Ebenen: scope.tsx = App- oder globaler
                                #     Geltungsbereich als Kontext (ADR 0064), section-parts.tsx, llm-presets.ts) +
                                #   AdminVariables (Inline-Batch-Editor persistenter App-Variablen, ${app.KEY}) +
                                #   database/ (Arbeitsplatz „Datenbank", ADR 0230 — erster Reiter des Daten-Bündels, löst
                                #     die Reiter „Tabellen" und „Abfragen" ab): AdminDatabase (Seite + Dialoge),
                                #     DatabaseTree (eigenes Schema: Tabellen/Abfragen · freigegebene fremde Schemata ·
                                #     externe Quellen, lazy introspiziert · Konsole), ObjectPanel (Kopf mit Aktionen +
                                #     Reiter je Objektart: Struktur/Daten/Beziehungen/Verwendung/Zugriff/Verlauf/SQL),
                                #     StructureEditor (Reiter „Struktur" einer eigenen Tabelle = Bearbeitungsort des
                                #       Datenmodells, ADR 0264: Feldliste, Klick klappt StructureFieldForm auf,
                                #       Änderungen sammeln sich, Leiste „Nicht gespeichert" → Speichern über den
                                #       Impact-Weg), StructureTab (nur lesbare Objekte: Spalten der Introspektion),
                                #     RelationsTab, AccessTab (wer darf auf dieses Schema, `…/schema-grants/
                                #     incoming`), HistoryTab (`…/audit?objectType=&objectId=`, ADR 0229), PreviewTable,
                                #     ExportMenu (CSV/XLSX/JSON über `…/db/export`, ADR 0231),
                                #     SnapshotPanel (Papierkorb: Schnappschuss ansehen, als neue Tabelle zurückholen, ADR 0232),
                                #     TransferDialog (Übernahme aus externer Quelle: Ziel, Zuordnung, Schlüssel, Prüfen, ADR 0233),
                                #     DuplicateDialog (Tabelle duplizieren: Name, Ziel-App, mit Daten, ADR 0234),
                                #     use-database.ts (Hooks über vorhandene Endpunkte), database-model.ts (PUR: Objekte,
                                #     Freigabe-Abschnitte, Beziehungen, Vorschau-SQL je Dialekt, Verlaufszeilen) +
                                #   UsagesList (Fundstellen der Verwendungssuche, geteilt von UsagesDialog und Reiter) +
                                #   records/ (Bausteine des Arbeitsplatzes):
                                #     RecordImportModal (Import IN eine Tabelle: Datei wählen, Kodierung,
                                #       Format-Einstellungen + schreibfreie Vorschau über `.../import/preview`),
                                #     ImportOptionFields (rendert die vom Parser DEKLARIERTEN Einstellungen —
                                #       kein Zweig je Format, ADR 0069),
                                #     ColumnMappingFields (Datei-Spalte → Feld des Datenmodells; der Vorschlag
                                #       kommt vom Server, damit Vorschau und Import dieselbe Regel benutzen),
                                #     import-options.ts (PUR: Vorgaben, Abweichungen, Custom-Wert,
                                #       mergeMappingSuggestion = Vorschlag übernehmen ohne getroffene Wahl zu
                                #       überschreiben), TableDeleteDialog (Tabelle ganz entfernen:
                                #       Datensätze + Schema, Historie bleibt), read-file-content.ts (PUR:
                                #       Datei→Nutzlast, Kodierung utf-8/cp1252, Format-Rateung, Grenze) +
                                #   schema-editor/ (Datenmodell einer Tabelle, ADR 0016 Phase 2 / ADR 0069; bearbeitet
                                #     wird bestehendes im Reiter „Struktur", der Dialog bleibt fürs Anlegen und für
                                #     den Sprung aus der Anlege-Prüfung, ADR 0264):
                                #     use-schema-editor.ts (Laden, Prüfen, Messen, Speichern — EINMAL für Dialog und
                                #       Reiter), SchemaSaveDialogs (Impact- und Abfragen-Rückfrage dazu),
                                #     SchemaEditorDialog (Hülle: Name feststehend, Probleme aus `collectDraftProblems`,
                                #       Speichern über den Impact-Weg), SchemaFieldTable (Zeile = Feld,
                                #       Herkunftsfahne), SchemaOptionList (Auswahlwerte als Liste),
                                #       SchemaSuggestNotice (Ergebnis „Bedeutung vorschlagen"),
                                #       schema-changes.ts (PUR: neu/geändert/entfernt je Zeile),
                                #       schema-reference.ts (PUR: Löschregel eines Verweises),
                                #       SchemaInferPanel (Ableitung aus Bestand/Tabelle/Datei),
                                #       SchemaFocusPanel + schema-focus.ts (PUR): nächste Schritte, wenn der
                                #       Dialog aus einem Befund der Anlege-Prüfung kommt (ADR 0258),
                                #       SchemaFieldAuto (Auto-Wert eines Feldes: Format, Neubeginn, lückenlos,
                                #       Vorschau der nächsten Werte, ADR 0259),
                                #       SchemaPreview (echte Datensätze in der Spaltenform des Entwurfs),
                                #       SchemaImpactDialog (Auswirkungs-Vorschau vor dem Speichern: je Änderung
                                #         die Zahl betroffener Datensätze + Verwendungen + „Daten mitziehen“),
                                #       schema-draft.ts (PUR: Entwurf, Zeilen-Identität, Herkunft, Linter,
                                #         detectRenames = Umbenennung über die Zeilen-Identität) +
                                #   AdminStepTypes (codelose Makro-Step-Typen CRUD, G7 v2) +
                                #   AdminSkills (Skills: Manifest-JSON-Editor + Aktivieren/Deaktivieren + KI-Generator, Agentic Low Code Stufe A, ADR 0032; Konnektor-Vorlagen eines Skills mit Rechnern in Details und Aktivier-Rückfrage, ADR 0449) +
                                #   AdminSecrets (DataTable, verschlüsselte App-Geheimnisse, db:-Provider, G1) +
                                #   ReportBuilderShell (+ integrierte ReportManagerBar-Liste links), ReportBlockFields, report-blocks +
                                #   report-block-fields/ (Regel 15k: eine Feld-Komponente je Block-Typ + Registry `index.ts`;
                                #     ReportBlockFields.tsx ist reiner Dispatcher. Je Komponente die verengte Union-Variante;
                                #     dazu die geteilten Editoren DataSourceFields/TableColumnsEditor/KeyValueRowsEditor.
                                #     Wächter: report-block-fields.test.ts) +
                                #     report-builder/ (WYSIWYG: ReportCanvas (dnd-kit), ReportBlockView, BlockPalette, ReportPreview (lazy @react-pdf)) — Bericht-Editor +
                                #   WorkflowBuilderShell (+ integrierte WorkflowManagerBar-Liste links), WorkflowStepFields, workflow-steps (Phase 11) +
                                #   workflow-step-fields/ (Regel 15c: dasselbe Registry-Muster wie action-step-fields/) +
                                #   workflow-abfrage/ (Abfrage-Trigger, ADR 0445: AbfrageAusloeser = Felder des Auslösers, AbfrageZustand =
                                #     Zustand + „jetzt abrufen“/„Stand zurücksetzen“/„Angelegte Läufe verwerfen“, abfrage-form.ts =
                                #     Formular ↔ Deklaration, stand-rueckfrage.ts = Rückfrage bei 409 POLL_STATE_RESET_REQUIRED) +
                                #   flow-builder/ (geteilter React-Flow-Node-Editor: FlowEditor (Palette mit Kategorie-Unter-Tabs), StepNode, node-adapter, step-categories (stepCategory/CATEGORY_TABS — Action+Workflow), auto-layout (pures `withReadableLayout` — re-layoutet beim Laden nur überlappende Graphen, z. B. KI-generierte, in eine lesbare layered Anordnung), siehe Architektur) + WebhookPanel (Token; darunter WebhookDeklaration + webhook-form.ts = Signatur/Handshake/Kopfzeilen aus config.webhook mit Vorlagen, WebhookZustellungen = letzte Zustellungen, ADR 0441) +
                                #   AdminRoles (Personen + Fachrollen + Seitenrechte-Matrix, roles/{PersonRolesDialog,RoleDialog,PageRightsMatrix,use-app-roles}, ADR 0329/0333; auch als /<app>/admin/rollen für App-Verwalter), AdminAudit (RBAC + Audit, Phase 14) +
                                #   AdminInstanceSettings („Branding & Funktionen": instanzweites System-Branding Logo+Name, instance_setting) +
                                #   AdminRetention, RetentionPolicyFormModal (Löschkonzept: Aufbewahrungsregeln + Probelauf/Ausführen, global, ADR 0045) +
                                #   AdminOperationsHubPage (Bündel „Betrieb", mit dem Reiter AdminAiUsage „KI-Verbrauch" + ai-usage/ Diagramm, ADR 0180, und den Kontingent-Regeln ai-usage/AiBudgetRules + AiBudgetFormModal samt Zeitzone des Tages, ADR 0181, „Preise und Kurse" ai-usage/AiCostSettings + AiPriceFormModal + AiCostBackfillModal, ADR 0182 — seit ADR 0462 Reiter „Preise“ unter „KI-Modelle“, im Verbrauch nur ai-usage/PreiseVerweis; Gruppe „KI-Kosten“ dazu mit „Budgets im Core“ aus dem Bündel), AdminSettingsPage (Bündel „Einstellungen"), AdminPageShell (Bauform aller Verwaltungsseiten, ADR 0098), AdminBackups (Backup-Status mit Alter-Ampel + Sofort-Lauf + Protokoll, global, ADR 0046) +
                                #   App-Export/Import + Template-Bibliothek (TemplateLibrary: browse/instantiate/save, R9) in AdminApps (Phase 15) + AdminLlm (Phase 16, ADR 0065)
```

> **Feature-first:** neue UI lebt unter `features/<bereich>/`, nicht in einem globalen `components/`-Ordner. Querschnitts-Utilities → `lib/`, globaler Zustand → `stores/`. Die Editor/Viewer-Isolation (siehe unten) ist hier physisch abgebildet.

> **Admin-Ebenen:** `features/admin/` umfasst zwei Ebenen. **Die Verwaltung ist ein eigener Modus der Seitenleiste** (ADR 0432, `features/verwaltung/`): Die Shell zeigt entweder die Seiten der App (`AppNav`) oder die Verwaltung (`VerwaltungNav`) — der Modus folgt allein aus der Adresse (`modus.ts`), die Menüpunkte stehen an einer Stelle (`register.ts`), Einstiege sind „Verwalten“ in der Kopfzeile und das Instanz-Symbol in der App-Leiste. Jede Ebene beginnt mit einer **Übersicht** (ADR 0433, `VerwaltungUebersicht.tsx`, nur für Instanz-Admins): Kennzahlen bzw. Betriebs-Check-Band und Betriebswerte, Hinweise mit Sprung in den Reiter, Kacheln aus dem Register; ihre Abfragen (`uebersicht-quellen.ts`) tragen dieselben Query-Schlüssel wie die Reiter. **Einträge mit konkretem App-Bezug** (Endpunkt `/apps/:appId/…` bzw. an die offene App gebunden) bilden die Ebene „Diese App“ (Adressen `admin/…`), **app-übergreifende/instanzweite** Einträge die Ebene „Instanz“ (Adressen `/admin-global/…` **ohne App**, ADR 0098/0434 — ohne Ausnahme, auch der Workflow-Editor; den Rückweg in die App kennt die Shell über die zuletzt geöffnete App je Tab, `rueckweg.ts`). **Tab-Bündelung (Übersichtlichkeit):** thematisch verwandte „leichte" Verwaltungsseiten (Listen/Formulare, **kein** Vollbild-Editor) werden über die generische Komponente `AdminTabs` unter **einem** Nav-Eintrag zusammengefasst — jeder Tab rendert die bestehende, app-selbstauflösende Admin-Komponente (auf der App-Ebene zieht sie ihre `appId` über `useParams` aus der app-eingebetteten Route; die beiden app-gebundenen Reiter des Instanz-Bündels „Bausteine“ — Rechenvorschriften, Optimierungsmodelle — wählen ihre App sichtbar über `?app=`, `baustein-app.ts`, ADR 0434), nur der aktive Tab wird gemountet. **Der aktive Reiter steht als `?tab=<key>` in der URL** (ADR 0098): Deep-Link, Reload-Erhalt und Browser-Zurück; ein unbekannter Wert fällt auf den ersten Reiter — außer der Eintrag kennt für ihn einen **Reiter-Alias** (umgezogen, umbenannt, nur zeitweise da; `features/verwaltung/reiter-aliasse.ts`, ADR 0461), dann wird mit `replace` dorthin weitergeleitet. Welche Suchparameter beim Wechsel mitwandern, sagt der Ziel-Reiter (`AdminTab.parameter`: `alle`/`keine`/Liste, ADR 0461). Mit `gruppen` steht statt der Reiterzeile eine senkrechte Zweitnavigation (unter `md` eine Auswahl) — heute in „Betrieb“. **Seiten-Bauform:** Jede Verwaltungsseite — Bündel-Reiter wie Einzelseite, **nicht** die vier Editoren — rendert in `AdminPageShell` (Titel nur bei Einzelseiten, Intro-Satz, Ebenen-Badge „Gilt nur für ‚⟨App⟩'" / „Gilt instanzweit" nur, wo die Seite von der Ebene des Modus abweicht, Primäraktionen, Breite je Bündel `default`/`wide`/`full`). Der Titel steht genau einmal: im Bündel trägt ihn der Rahmen über der Reiterleiste (`VerwaltungRahmen`, Pfad + `<h1>` aus dem Register, über `AdminTabs bereich=…`, ADR 0432), die Tab-Komponente hat kein eigenes `<h1>`. Padding kommt genau einmal aus dem `<main>` der `AppShell` (`p-6`). Wächter: `admin-page-shell.test.ts`, `admin-tabs-url.test.tsx`. Container: `AdminDataPage` (Tabs **Datenbank/Dateien/Variablen**), `AdminConnectionsPage` (**Datenquellen/Dokumenteneingang/KI-Modelle/Geheimnisse/MCP-Zugänge** — dieselbe Seite trägt über `ConnectionScopeProvider` auch die übergreifende Ebene unter `/admin-global/connections`, ADR 0064), `AdminAccessPage` (**Rollen/Zugriffsanfragen/Audit**) — App-Ebene — sowie auf der Instanz-Ebene `AdminApps` (**Apps/Versionen/Werkszustand**), `AdminBuildingBlocksPage` (**Step-Typen/Skills/Rechenvorschriften/Vorlagen**), `AdminOperationsHubPage` (vier Gruppen aus `betrieb-gliederung.ts`, ADR 0461: **Zustand** — Betriebs-Check/Inbetriebnahme, solange offen/Selbstüberwachung/Läufe/Datenbank-Zustand · **Sicherung & Aufbewahrung** — Sicherungen/Aufbewahrung · **KI-Kosten** — KI-Verbrauch · **Werkzeuge** — SQL-Konsole; `/admin-global/operations`, Adress-Schlüssel unverändert) und `AdminSettingsPage` (**Branding & Funktionen/Erscheinungsbild**, `/admin-global/settings`). Die letzten beiden Bündel ersetzen vier frühere Einzel-Menüpunkte (Monitoring, Aufbewahrung, App-übergreifend, Datenbank-Konsole) — die Global-Gruppe war auf neun Einträge gewachsen; ihre Adressen leiten weiter (`UMGEZOGEN` in `features/verwaltung/weiterleitungen.ts`, direkt auf die app-lose Adresse). **Die Core-Verwaltung** (Bestandteil `core-verwaltung`, früher App „Core Console“) steht auf der Ebene „Instanz“ im Abschnitt **„KI & Wissen“** (ADR 0452): sieben Einträge `/admin-global/ai-…`, deren Reiter die Seiten des Bündels sind (Gliederung `BESTANDTEIL_SEITEN_ORTE`: Seite → Eintrag + Reiter, auch in gemischten Einträgen wie „Betrieb“, ADR 0461), gerendert von `BestandteilReiter` mit dem `PageRenderer` in voller Breite ohne `AdminPageShell` (die eine begründete Ausnahme im Wächter `admin-page-shell.test.ts`), nur für Instanz-Admins (am Server: `requireRole` in `middleware/rbac.ts`). Alle Instanz-Seiten liegen **nur app-los** unter `/admin-global/…` (ADR 0434) — die Inbetriebnahme (`/setup`) verlinkt dorthin, bevor die erste App existiert; die früheren app-eingebetteten Adressen `/<app>/admin-global/…` und `/<app>/admin/workflows…` leiten weiter. (1) **Ebene „Diese App“** (app-bezogen): `AdminPages` (Seiten der App, `/$appSlug/page-builder`), **Aktionen** (`application_action`, Phase 8, `/admin/actions`) als **eine** Seite gebaut (node-basierter Flow-Editor, siehe _Node-Flow-Editor_): `ActionBuilderShell` integriert die Objektliste **links** über `ActionManagerBar` (auswählen/neu/löschen ohne Seitenwechsel, analog `PageManagerBar` im Page-Builder); dazu **Berichte** (`/admin/reports`) und die drei Tab-Bündel **Daten** (`/admin/data`), **Verbindungen** (`/admin/integrations` — inkl. dem app-gebundenen **KI-Builder-Agent**, `runAgent` baut aus natürlicher Sprache **vollständige Apps inkl. Logik** in der via Kontext übergebenen `appId` — der Agent kennt zuerst den **Ist-Zustand** der App (Read-Tools `get_app_overview` = App-Meta+Seiten/Elemente+Collections+Actions+Workflows in einem Aufruf, plus `describe_collection`/`list_page_elements`/`list_actions`/`list_workflows`/`list_collections`/`query_database`), erstellt mit `create_page`/`add_element`/`create_action` (Verzweigung, mehrstufige Zweige, KI-/Vision-/Webhook-Steps) plus global `create_workflow` (event-getriggert, cross-app via `targetAppId`, `approval`-Wartepause) und **ändert Bestehendes** mit `update_element` (Config flach gemergt) / `update_page`, alle validiert+app-scoped+audit-geloggt; eval-belegt T1–T11 × K1/K2/K3, siehe ADR 0016. **Schnellzugriff:** ein admin-only Header-Button (`AppShell`, Sparkles-Icon) öffnet das von rechts einfahrende `AiAssistantPanel` (`features/shell/`) mit demselben Chat-Kern `AiAgentChat` wie die Vollbild-Seite — der Agent bekommt die aktuell geöffnete App als Kontext) und **Zugriff & Audit** (`/admin/access` — Audit app-gefiltert, `/apps/:appId/audit`). (2) **Ebene „Instanz“** (app-übergreifend/instanzweit): `AdminApps` (Apps anlegen/pflegen; zwei Tabs **Apps** = Liste und **Versionen** = `AppVersionsPanel`: app-weite Versions-Snapshots — der Admin sichert den aktuellen Stand der gewählten App mit Kurz-/Langtext und stellt einen früheren Stand wieder her; Snapshot = Export-Bündel, Restore via `replaceAppFromBundle`, Records/Historie bleiben, der aktuelle Stand wird vor dem Restore automatisch als Sicherungs-Version abgelegt — `application_version`, Mig. 057), **Workflows** (`WorkflowBuilderShell` + `WorkflowManagerBar` unter `/admin-global/workflows[/$workflowId]`, ohne App — jeder Schritt wählt seine Ziel-App selbst, Spike V2 in ADR 0434; Phase 11 — cross-app Wurzeltyp ohne `app_id`, orchestriert mehrere Apps über `targetAppId` im Step), das Tab-Bündel **Bausteine** (`/admin-global/building-blocks` — Step-Typen `action_step_type_manifest`, **Skills** `skill` (Agentic Low Code Stufe A, ADR 0032) + `app_template`-Vorlagen, alle flach/instanzweit) und **Monitoring** (`/api/admin/monitoring?range=&appId=` — read-only Observability-Dashboard mit Zeitraum-Filter/App-Filter/Auto-Refresh, KPIs+Zeitreihe+Pro-App+Top-Fehl-Aktionen+Step-Fehler+Audit-Breakdown, Drill-down `/monitoring/runs/:kind/:id`; aggregiert Action-/Workflow-Runs + Audit **über alle Apps**, ADR 0024), **Aufbewahrung** (`AdminRetention`, Reiter im Betrieb-Bündel — Löschkonzept ADR 0045: instanzweite Aufbewahrungsregeln je App-Collection/Systemtabelle mit Datumsanker, Frist und Aktion delete/archive/anonymize; Probelauf + manuelle Ausführung, Policies `retention_policy`, Läufe `retention_run`) und **Branding & Funktionen** (`AdminInstanceSettings`, Reiter im Einstellungen-Bündel — instanzweite Einstellungen für das gesamte Multi-App-System, gespeichert in `instance_setting`; **System-Branding** (Logo als URL oder `data:image`-Upload + System-Name) die **Darstellung der App-Auswahl** (`ui.app_switcher`: sidebar/sidebar-wide/dropdown/tabs/none — ein unbekannter Wert wird beim Schreiben mit 400 abgewiesen statt still ersetzt, beim Lesen fällt er auf den Default zurück; der Default wird gelöscht statt gespeichert, damit ein späterer Default-Wechsel überall greift) und die **Start-App** (`ui.start_app`, App-Kennung, nur aktive Apps, ADR 0352). Gelesen über `GET /api/branding` (requireAuth, **alle** Rollen — der Header zeigt es jedem), geschrieben admin-only über `PUT /api/admin/instance-settings`; `AppShell` rendert das Logo oben links **über dem Seiten-Menü** — das per-App-Header-Bild sitzt an dessen früherer Stelle in der Kopfzeile). Diese Seiten liegen unter `/admin-global/{…}` ohne App in der Adresse (innerhalb der `AppShell`, ADR 0434) und stehen im Verwaltungs-Modus auf der Ebene „Instanz“ (eigene Akzentfarbe, keine App markiert, ADR 0432), weil ihr Datenraum nicht app-gescopt ist. `AdminApps` liegt unter `/admin-global/apps` — auch für die erste App-Erstellung, wenn es noch keine App gibt; wohin „Zurück zu ⟨App⟩“ führt, weiß die Shell aus der zuletzt geöffneten App des Tabs, nicht aus der Adresse. App-CRUD läuft admin-only über `GET/POST/PUT/DELETE /api/admin/apps` (Zod-validiert via `createApplicationSchema`/`updateApplicationSchema`). Der `AppShell`-Auto-Redirect greift nur auf exaktem Root `/` (damit app-unabhängige Seiten nicht weggeleitet werden) und führt in die Start-App, ohne Zugang in die erste App des Kunden — nie ein Bestandteil; wer keine App, aber Wissen öffnen darf und kein Admin ist, landet in Wissen (`features/shell/start-app.ts`, ADR 0352/0453); `/?auswahl=true` leitet nicht weiter und zeigt die App-Übersicht.

## Database Schema (PostgreSQL, schema `app`)

All configuration lives in JSONB columns. Relational columns are only used for indexing, foreign keys, and access control. See the migrations in `db/migrations/` for complete definitions.

### Tabellen-Namenshierarchie (verbindlich)

**Der Tabellenname bildet die vollständige Objekt-Hierarchie ab.** Jede untergeordnete Tabelle trägt den Namen ihres Parents als Präfix (`<parent>_<child>`), beginnend bei der Wurzel `application`. So ist die Zugehörigkeit eines Objekts unmittelbar am Namen ablesbar. Neue Tabellen folgen diesem Schema zwingend.

```
application                              # Wurzel: eine App (Spalte is_public: opt-in read-only public, C1, Mig. 046;
                                         #   db_schema: Datenbank-Schema der App, bei der Anlage fest, Mig. 169 / ADR 0210)
                                         #   system_key: Bestandteil von Morfira — core-verwaltung | wissen, sonst NULL;
                                         #   je Schlüssel einmal, reist in keinem Bündel, Mig. 268 / ADR 0450)
├── application_page                     # Seite einer App (parent_id = Menü-Verschachtelung/mehrstufig; meta.showInMenu=false → versteckt;
│                                        #   meta.roles = Seitenrecht, Fachrollen die sie sehen, Unterseiten erben — ADR 0330)
│   ├── application_page_element         # Element einer Seite
│   │   └── application_page_element_template   # wiederverwendbare Vorlage eines Elements
│   ├── application_page_layout          # Grid-Layout einer Seite (pro Breakpoint)
│   ├── application_page_ui_rule         # UI-Regel einer Seite
│   └── application_page_version         # Versions-Snapshot einer Seite
├── aktion_vorlage                       # Vorlage eines fremden Agenten zur Freigabe: Aktion, eingefrorene Parameter, Begründung, Zugang, Stand, Entscheider, Lauf (Mig. 253, ADR 0422); vom persönlichen Assistenten mit Person, Wortlaut, Befleckung (Mig. 307, ADR 0562); Stand `ungewiss` mit Vermerk (Mig. 308, ADR 0564); Vorschau per Probelauf mit Wirkung, `<schema>.morfira_wirkung()` (Mig. 309, ADR 0566); `core_lauf` für die gemeinsame Freigabe (Mig. 310, ADR 0569)
├── application_action                   # Aktion einer App (Action-Engine, Phase 8; verantwortlich = wer zuletzt gespeichert hat, steht für Webhook-Läufe ein, Mig. 252, ADR 0420)
│                                        #   agent_stand/eingeschaltet wie am Workflow (Mig. 266, ADR 0448)
│   ├── application_action_run           # Lauf-Instanz einer Aktion (`dry_run` = Probelauf, Mig. 231)
│   │   └── application_action_run_step  # Step-Ergebnis innerhalb eines Laufs
│   └── application_action_version       # Versions-Snapshot einer Aktion (G4, Migration 024)
├── application_connector                # externe SQL-Datenquelle (Phase 9; Passwort via secret_ref). app_id NULL = ÜBERGREIFEND, für alle Apps (ADR 0064, Mig. 107)
├── application_http_connector           # wiederverwendbarer REST-API-Deskriptor (N1, ADR 0039, Mig. 076; Auth-Geheimnisse via ${secret:…}-Refs, kein Klartext). app_id NULL = übergreifend (ADR 0064)
│   ├── application_http_connector_oauth       # verbundenes Konto eines `oauth2_user`-Connectors (ADR 0442, Mig. 259/260/261): Erneuerungstoken verschlüsselt, gebundene Token-Adresse/Client, wer/wann, Generation, Zustand. Reist in keinem Bündel; Sperrliste der Leserolle
│   ├── application_http_connector_oauth_state # begonnenes Verbinden: state als Hash, an Connector + Admin, 10 min, einmalig; PKCE-Verifier verschlüsselt
│   └── application_http_connector_oauth_rueckruf # Schlüssel der Rückruf-Adresse je Connector (/oauth/connector-callback/<schluessel>, ADR 0442, Mig. 260); reist in keinem Bündel, überlebt das Zurückholen
├── application_intake                   # Eingangskanal Dokumenteneingang (ADR 0038/0040, Mig. 075+077; imap/filesystem/webdav; Passwort via secret_ref, sync_state = UID- bzw. Datei-Signatur)
├── application_secret                   # verschlüsseltes Geheimnis (db:-Provider, Migration 019). app_id NULL = globaler Bestand; bei Namensgleichheit gewinnt das App-Geheimnis (ADR 0064)
├── llm_connection                       # Sprachmodell-Backend als Datensatz (ADR 0065, Mig. 108): provider (Registry-Typ) + config (Basis-URL/Standardmodell/Header) + secret_ref; slug instanzweit eindeutig, weil er im Modellbezeichner `@<slug>/<modell>` steckt. app_id NULL = übergreifend
├── mcp_client                           # MCP-Zugang eines fremden Projekts (ADR 0063, Mig. 106): Token-Hash, Scopes, App-Positivliste, Ablauf, last_used_at, Soft-Delete. Flacher Wurzeltyp (instanzweit, mehrere Apps) ⇒ kein application-FK; fachrolle = optional an eine Fachrolle gebunden (Mig. 217, ADR 0331); verantwortlich = Mensch, der für den Zugang einsteht, Pflicht für aktive Zugänge (Mig. 252, ADR 0420); besitzer = persönlicher Zugang einer Person, trägt je Aufruf ihre Rechte, verantwortlich = besitzer, höchstens 90 Tage (Mig. 254, ADR 0423)
├── application_variable                 # persistente App-Variable (${app.KEY}, Migration 018)
│   └── application_variable_version     # Versions-Snapshot des gesamten Variablensatzes (G4, Migration 036)
├── application_fragment                 # parametrisiertes Fragment (B8, ADR 0062, Migration 100): wiederverwendbare Element-Gruppe, von Seiten per fragment-Element referenziert (server-expandiert)
├── application_report                   # Berichtsvorlage einer App (PDF-Report-Editor, Migration 015)
│   └── application_report_version       # Versions-Snapshot einer Berichtsvorlage (G4, Migration 024)
├── application_notification             # persistente Benachrichtigung je Nutzer (Phase 10)
├── application_resource                 # server-seitige Datei-/Bild-Ablage (R5, Migration 020; Bytes über den Storage-Seam: Disk-Default oder S3/MinIO, ADR 0035; sha256 Mig. 210; retain_until + Schutz-Trigger Mig. 211, ADR 0320)
├── application_access_request           # RBAC-Selbstbedienung: Zugriffsanfrage (R6, Migration 021)
├── application_record_alt               # ehemals application_record: JSONB-Record-Store (Mig. 034, ADR 0030) — seit Mig. 170
│   │                                    #   nur noch Altbestand/Rückweg; die Daten liegen in <db_schema>.<collection> (ADR 0211)
│   ├── application_record_schema        # Felder/Schlüssel je Collection — die Wahrheit, der die Tabelle folgt (ADR 0211/0212); Bedeutung der Felder in `fields`, der Tabelle in `meta` (ADR 0245)
│   ├── application_record_history       # Änderungs-Historie eines Records (wer/wann/was, A3, Mig. 043; FTS-Trgm-Index Mig. 044; KI-Lauf, Rücknahme, Stand vorher Mig. 188; für app_rt nur anhängend, Mig. 211; Workflow-Lauf `workflow_run_id` Mig. 246; verantwortlich/ausfuehrend aus morfira.nachweis, Mig. 251)
│   ├── application_record_archive       # kaltes Archiv-Ziel der Retention-archive-Aktion (ohne GIN-Index, ADR 0045, Mig. 078)
│   ├── application_record_snapshot      # Sicherheitsnetz: Schnappschuss einer Tabelle vor Löschen/Ersetzen/Verlust (ADR 0232, Mig. 181)
│   ├── application_record_counter       # Zähler der Auto-Werte je Feld und Zeitraum (ADR 0259, Mig. 191; Trigger morfira_auto)
│   │   └── application_record_snapshot_row  # ihre Zeilen als JSONB (`to_jsonb(t)`), CASCADE mit dem Schnappschuss
│   └── application_collection_rename    # Zuordnung alt → neu je Umbenennen; übersetzt ältere Versionen bei der Rückgabe (ADR 0235, Mig. 183)
├── application_rename                   # alte Kürzel/Schemanamen je Umbenennen (ADR 0269, Mig. 196) — Umleitung, MCP, Seed-Skripte
├── application_schema_grant             # Freigabe: App darf fremdes App-Schema lesen/schreiben (ADR 0217, Mig. 172) — wird zu GRANT an <schema>__lesen/__schreiben
├── application_connector_grant          # Freigabe: App darf globalen DB-/HTTP-Connector nutzen (ADR 0222, Mig. 176) — geprüft bei jedem Laden des Connectors
├── application_llm_grant                # Freigabe: App darf Modell(e) einer globalen KI-Verbindung außerhalb der Standard-KI nutzen (ADR 0223, Mig. 177) — geprüft bei jedem Modellaufruf
├── application_saved_view               # benannter Param-Snapshot je viewKey (Saved Views, B2, Mig. 045)
├── application_saved_query              # gespeicherte Abfrage = View <db_schema>.<name>, Zeile ist die Wahrheit (ADR 0219, Mig. 173)
├── application_version                  # app-WEITER Versions-Snapshot (ganzes Export-Bündel + Kurz-/Langtext, Mig. 057); `is_factory` = der ausgezeichnete Auslieferungsstand, Ziel des Rückwegs (ADR 0066, Mig. 109)
│                                        #   Restore setzt die App-Config zurück (Records/Historie bleiben) — anders als die
│                                        #   objekt-bezogenen <objekt>_version-Tabellen (ein einzelnes Config-Objekt)
└── application_user_role                # SICHT (Mig. 215, ADR 0329): Stufe je Person und App = höchste ihrer Fachrollen;
                                         #   jeder Rollen-Check liest hier, geschrieben wird nur app_role_member

<db_schema> (ein Schema je App, ADR 0210; Eigentümer app_owner)
├── <collection>                         # je Collection eine Tabelle (ADR 0211): record_key PK, typisierte Feldspalten,
│                                        #   _erstellt/_geaendert/_anonymisiert; Bedingungen c_<md5>; Trigger morfira_geaendert
│                                        #   + morfira_protokoll (Historie, Suche — ADR 0213); FKs der Verweise NOT VALID (ADR 0212)
└── _suche                               # Such-Tabelle (collection, record_key, text = nur Werte), Trigramm-Index (ADR 0213)
```

**Flache Querschnitts-Tabellen** (kein App-Parent, daher bewusst ohne `application_`-Präfix):

```
config_schema                            # globales Editor-Meta-Schema (Config-Formfelder pro scope)
diagnostic_error                         # rollierender Fehlerpuffer für Server UND Browser (Migration 138,
                                         #   ADR 0144): at/source/request_id/username/app_id/route/status/code/
                                         #   message/stack_head — redigiert BEIM SCHREIBEN, Aufbewahrung über
                                         #   die Retention-Regeln (Systemziel `diagnostic_errors`)
instance_setting                         # instanzweite, laufzeit-änderbare KV-Settings (key→value, Migration 053);
                                         #   z. B. ai.default_model (KI-Standardmodell, UI-änderbar statt AI_MODEL-Env) +
                                         #   branding.logo_url/branding.title (App-übergreifendes System-Logo + Name im Header) +
                                         #   features.<key> (instanzweite Feature-/Modul-Schalter, Opt-out-Default, ADR 0034)
user_session                             # Session-Tabelle (Altbestand aus Mig. 001, ungenutzt)
user_preference                          # Sprachwahl je Person (Mig. 316, ADR 0589): person (Benutzername), locale NULL =
                                         #   keine Wahl; Teil von „Meine Daten“ (TABELLEN_DER_PERSON, ADR 0578)
user_account                             # lokale Benutzerkonten (Mig. 199, ADR 0280): Anmeldename = Rollen-Schlüssel,
                                         #   Argon2id-PHC, Stufe/Sperre/Wechsel-Pflicht/Fehlversuche; für app_reader gesperrt;
                                         #   kind person|geraet + pin_hash (Mig. 214, ADR 0328)
app_role                                 # Fachrollen je App (Mig. 215, ADR 0329): Name (Schlüssel), Beschriftung, Stufe;
                                         #   drei Grundrollen viewer/editor/admin je App (Trigger application_grundrollen);
                                         #   start_page = Seiten-Kürzel, mit dem die App für die Rolle öffnet (Mig. 216, ADR 0330)
app_role_member                          # wer welche Fachrolle hat: kind person|gruppe (Gruppen erst später ausgewertet)
device_person                            # Personen eines geteilten Geräts mit PIN-Fehlversuchen/Sperre je Gerät+Person
                                         #   (Mig. 214, ADR 0328); für app_reader gesperrt
revoked_token                            # JWT-Revocation-Denylist (jti → exp; Logout/Sperrung, Migration 037)
revoked_user_session                     # Widerruf je Nutzer (username → revoked_before; „Sitzungen beenden“, Migration 151, ADR 0171)
audit_log                                # app-übergreifendes Änderungsprotokoll (Phase 14; app_id als FK-Spalte; für app_rt nur anhängend, Mig. 211;
                                         #   device = Gerät einer PIN-Sitzung, aus dem Anfrage-Kontext, Mig. 214;
                                         #   verantwortlich/ausfuehrend = wer einsteht, wer ausführt, Mig. 251, ADR 0420)
bestandteil_abgleich                     # Abgleich der Bestandteile mit der Version (ADR 0451, Mig. 269): je system_key
                                         #   Prüfsumme/Fassung/Software des zuletzt ANGEWANDTEN Bündels, letzter_fehler,
                                         #   geheimnisse (was fehlte), geprueft_am; ohne FK — gibt es auch, wenn Anlegen scheiterte
core_ereignis                            # Ereignisse des Core, abgeholt über /v1/morfira/events (ADR 0465, Mig. 273):
                                         #   core_id eindeutig (Marke = höchste), event, payload, core_at, zustellung
                                         #   offen|alarm|meldung|protokoll|entprellt|verspaetet|unbekannt, alarm_key
                                         #   (Entprellung 24 h); 90 Tage; für app_reader gesperrt
connector_aufruf                         # Je Aufruf einer Connector-Operation eine Zeile (ADR 0446, Mig. 264): wer
                                         #   (Art/Name/verantwortlich/Läufe), Connector, Operation, Wirkung, Methode, Status,
                                         #   Dauer, Zeilen — nie Werte, Adresse oder Antwort; anzahl > 1 = gebündelte
                                         #   Datenquellen-Abrufe; app_id SET NULL; 90 Tage, Systemziel `connector_calls`;
                                         #   für app_reader gesperrt; automatik = Herkunft eines Automatismus, den ein
                                         #   Agent baute (Mig. 266, ADR 0448)
ai_conversation                          # Gesprächsfäden des Admin-Assistenten je Admin (E2/ADR 0086; messages-JSONB
                                         #   inkl. build-Info je Antwort, Ownership über (id, username), Mig. 126)
ai_run                                   # Klammer um einen KI-Lauf (ADR 0120, Mig. 135; app_id SET NULL, Mig. 137):
                                         #   Werkzeug-Verlauf, Budget, Checkpoint, Summe der Turns — Erklärung, keine Zählung;
                                         #   verantwortlich = beim Start festgehalten, Mig. 251, ADR 0420
ai_usage                                 # Verbrauchsnachweis je Modellaufruf (ADR 0180, Mig. 153): Kostenträger, App, Art,
                                         #   run_id → ai_run, Modell/Verbindung, Tokens, Kosten+Währung+cost_source
                                         #   (provider/price_list/none, Mig. 155 — Schnappschuss zum Aufrufzeitpunkt),
                                         #   geschätzt ja/nein, ok/error_code — ohne Wortlaut; EINZIGE Quelle für Summen.
                                         #   Mig. 157/190 (ADR 0186/0255): data_location local/external, pii_mode (angewandte
                                         #   Aktion: measure/pseudonymize/redact/block),
                                         #   pii_counts je Typ (nie Werte), pii_files (Bild/PDF), pii_incomplete
                                         #   app_id SET NULL wie ai_run; Retention-Systemziel `ai_usage`
                                         #   Mig. 272 (ADR 0463): source apps|core (core = eigener Lauf des Core,
                                         #   abgeholt; Art `core`, Träger core:<herkunft>) + core_booking_id
                                         #   (eindeutig, nur bei core); Kontingent und Nachberechnung nur apps
                                         #   Mig. 274 (ADR 0466): workflow_run_id / action_run_id (der Lauf, in dem
                                         #   der Aufruf geschah; SET NULL) + an_core (ging an die Core-Verbindung) —
                                         #   KI-Kosten eines Laufs über diese Spalten, nie über request_id
ai_budget                                # KI-Kontingent (ADR 0181, Mig. 154): Tagesgrenze je Bereich (instance/app/
                                         #   user/function + scope_ref, eindeutig), Tokens Pflicht, Kosten nur mit
                                         #   Währung, warn_percent, enforce, active, Entprellung last_alert_state/_day;
                                         #   Seed: eine Instanz-Regel, die nur warnt (E5); Kostengrenze in der
                                         #   Instanz-Währung zählt umgerechnet (ADR 0182); per_bearer (Mig. 156,
                                         #   nur function): Grenze je Kostenträger, eindeutig mit (scope, ref) —
                                         #   so das Assistent-Budget (ADR 0183)
ai_price                                 # KI-Preisliste (ADR 0182, Mig. 155): je connection_slug + model (NULL = Rückfall
                                         #   der Verbindung, eindeutig) Preis je 1 Mio. Ein-/Ausgabe-Tokens + Währung;
                                         #   Slug statt FK (die Env-Verbindung hat keine Zeile)
ai_exchange_rate                         # Umrechnungskurse von Hand (ADR 0182, Mig. 155): 1 from = rate to, PK (from, to),
                                         #   updated_at/_by; gilt nur mit to = ai.cost.currency — keine Online-Abfrage
retention_policy                         # Aufbewahrungsregel des Löschkonzepts (Ziel + Datumsanker + Frist + Aktion;
                                         #   app_id nullable-CASCADE — Systemziele sind nicht app-gescopt, ADR 0045, Mig. 078)
└── retention_run                        # Lauf-Protokoll je Regel (Status/betroffene Zeilen = Löschnachweis, Mig. 078)
backup_run                               # Protokoll je Sicherungslauf des Backup-Schedulers (Status/Größe/Verzeichnis —
                                         #   trägt die Backup-Alter-Überwachung, ADR 0046, Mig. 079)
application_js_function                  # gespeicherte Rechenvorschrift fuer js_transform (Mig. 111, ADR 0068):
                                         #   name/code/code_hash/input_example/timeout_ms/is_active, UNIQUE(app_id,name),
                                         #   CASCADE-FK. Der Hash reist in Ergebnis und Audit — ohne ihn liesse sich
                                         #   nicht belegen, WELCHE Fassung ein Ergebnis erzeugt hat
application_solver_model                 # gespeichertes Optimierungsmodell fuer den Solver (Mig. 139, ADR 0147):
                                         #   name/label/structure/structure_hash/engine_default/time_budget_ms/seed/
                                         #   value_example/is_active, UNIQUE(app_id,name), CASCADE-FK. `structure` haelt
                                         #   NUR die Struktur — Werte reisen je Lauf mit. `seed` ist Pflicht, weil die
                                         #   Sandbox Math.random stubbt: Heuristiken bekommen ihren Zufall gespeichert,
                                         #   statt ihn sich zu nehmen
app_template                             # wiederverwendbare App-Vorlage (Export-Bündel, R9, Migration 022 — legte sie in `public` an,
                                         #   seit Mig. 167 / ADR 0207 im Schema `app`;
                                         #   Migration 052/072 seedeten die ersten Vorlagen — dünn: teils Elemente ganz OHNE Datenquelle;
                                         #   Migration 110 (ADR 0067) hebt sie auf Substanz und ergänzt neue: jede Vorlage bringt
                                         #   Collection-Schema, Grid-Layout, konfigurierte Tabelle, Formular, Endnutzer-Seitenhilfe
                                         #   (meta.help) und kuratierte Beispieldaten (bundle.sampleRecords) mit. Ab Werk dabei:
                                         #   „Morfira entdecken" (6-seitige Lern-App), Kontaktverwaltung, Urlaubsantrag, Antrags-Workflow,
                                         #   Wartungs-Checkliste, Inventar, Besprechungsprotokolle, Rechnungseingang, KPI-Dashboard;
                                         #   Migration 212 (ADR 0321) „Rechnungen (Handwerk)" — E-Rechnung mit Festschreiben, Versand
                                         #   und Eingang (Quelle db/templates/handwerk-rechnungen.mjs; neue Vorlagen bekommen eine eigene
                                         #   Migration über `seed-templates.mjs --nur`, Wächter vorlage-rechnungen-handwerk.test.ts);
                                         #   Migration 240 (ADR 0401) „Dorfladen" und „Architekturbüro" — aus den gepflegten Demo-Apps
                                         #   erzeugt (db/templates/dorfladen.mjs, architekturbuero.mjs: Export + Beispieldaten mit
                                         #   relativen Daten), Migration 333 (ADR 0634) ebenso „Dachdeckerei", „Elektrohandwerk" und
                                         #   „Garten- und Landschaftsbau"; seit ADR 0639 ist bei diesen fünf die Datei die Quelle —
                                         #   korrigieren, nicht neu erzeugen. bundle-checks.mjs = was nicht mitreisen darf (Aktions-Nummern,
                                         #   Probe-Datensätze), Wächter vorlagen-aus-demo-apps.test.ts;
                                         #   QUELLE der Sammlung ist db/templates/ (Liste katalog.mjs mit lesbaren JS-Literalen, Generator
                                         #   seed-templates.mjs), NICHT die .sql — die Migration ist das erzeugte Artefakt. Englisch liegt
                                         #   daneben als Overlay db/templates/i18n/<slug>.json (Mig. 317, Mehrsprachigkeit AP5d, ADR 0026;
                                         #   Werkzeug vorlagen-texte.mjs extract|merge, Wächter vorlagen-zweisprachig*.test.ts) und, für
                                         #   Auswahlwerte, Meldungen und Wörter in Abfragen, als Tabelle db/templates/i18n/content/<slug>.json
                                         #   (Mig. 338, ADR 0640; Wächter template-content-*.test.ts); shipped.mjs setzt alles zusammen.
                                         #   Wächter: app-templates-seed*.test.ts (Schema) und
                                         #   seed-template-configs.test.ts (Element-Configs gegen die echten Renderer-Vokabulare))
element_type_manifest                    # Runtime-Element-Typ (abgeleitet von Kern-Typ, G7, Migration 025)
action_step_type_manifest                # Runtime-Action-Step-Typ (codeloses Makro: params+body, G7 v2, Migration 035)
workflow                                 # globaler, cross-app Orchestrierungs-Wurzeltyp (Phase 11; verantwortlich = wer zuletzt gespeichert hat, verantwortet Ereignis-/Zeitplan-Läufe, Mig. 252, ADR 0420;
                                         #   agent_stand/eingeschaltet = zuletzt von welchem Agenten gebaut, von wem eingeschaltet, Mig. 266, ADR 0448;
                                         #   workflow_run.ausloesende_aktion = die Aktion, deren Ereignis den Lauf startete)
├── workflow_subscription                #   Event-Abo eines Workflows
├── workflow_version                     #   Versions-Snapshot eines Workflows (G4, Migration 024)
└── workflow_run                         #   Lauf-Instanz (+ due_at/reminded_at = Frist, subject_* = Datensatzbezug, Mig. 249;
    #                                     #    config = Fassung ab dem ersten Pausieren, Mig. 250, ADR 0418;
    #                                     #    verantwortlich = beim Start festgehalten, gilt nach dem Fortsetzen, Mig. 251, ADR 0420;
    #                                     #    ausgeloest_durch = beim Ereignis der Verantwortliche des Auslösers, Mig. 252;
    #                                     #    resume_state JSONB für Approval/Waiting, R12, Migration 023;
    #                                     #    bei `user_interaction` zusätzlich `resume_state.draft` = Zwischenstand, ADR 0037;
    #                                     #    `vars` = Abbild der Variablen am Ende/Wartepunkt, Mig. 246, ADR 0414)
    ├── workflow_run_step                #   Step-Ergebnis (+ `vars_diff` = Unterschied der Variablen, Mig. 246;
    │                                     #    `anzeige` = Protokollzeile für Anwender, Mig. 248)
    └── workflow_run_file                #   Lauf-Ablage: Dateien am Wartepunkt/aus Aufgaben als bytea (Mig. 247, ADR 0415)
skill                                    # instanzweiter Fähigkeits-Bündel-Wurzeltyp (Agentic Low Code, ADR 0032, Mig. 047; +approved_by/at Mig. 048)
├── skill_version                        #   Versions-Snapshot je Aktivierung/Update (G4-Konvention, Rollback-fähig)
├── skill_grant                          #   erteilte Capability je Zeile (Enforcement an bestehenden Guards, AL3)
├── skill_wasm_fn                        #   reine WASM-Transform-Funktion eines Skills (transform-fn-Seam, AL5, Mig. 049)
├── skill_remote_step                    #   Out-of-Process-Step eines Skills (remote-step-Seam, service_url+secret_ref, AL6, Mig. 050)
└── skill_build_time_plugin              #   deklarierte Abhängigkeit auf ein geladenes In-Process-Plugin (build-time-plugin-Seam, AL7, Mig. 051)
```

> `workflow` ist ein **zweiter flacher Wurzeltyp** (neben `application`): bewusst nicht app-gescopt, weil ein Workflow App-übergreifend orchestriert (Ziel-App steht als `targetAppId` im Step-JSON). Seine Kinder folgen der `<parent>_<child>`-Regel ab `workflow`. `skill` ist der **dritte flache Wurzeltyp**: instanzweit, weil ein Skill mehrere Apps erweitert; ein Skill ist ein versioniertes Bündel **deklarativer** Seam-Artefakte (`manifest.provides[]`), das transaktional über die bestehenden Manifest-Pfade appliziert wird (kein eval).
