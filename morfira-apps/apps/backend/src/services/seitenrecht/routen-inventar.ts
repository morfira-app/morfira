// ── Page permission: inventory of all HTTP entry points (ADR 0330, from spike V1) ────────────────
// “Die Seite ist die Berechtigung” (the page is the permission) (E3b) holds only if **every** entry point knows what its page
// follows from. This table assigns every route that `createApp()` registers to exactly one category;
// the guard `__tests__/seitenrecht-routen-inventar.test.ts` reads the routes from the Express
// router stack and fails as soon as a route is missing or a route is listed here that does not exist.
// A second guard (`seitenrecht-routen.test.ts`) calls every `seite-direkt` route with a
// locked page and expects the rejection; a third (`seitenrecht-vererbung.test.ts`)
// puts the offering element once on a locked, once on a free page for every route of the categories `aktion`, `workflow`, `bericht`, `element-angebot` and
// `tabelle`. The
// category is thus a promise.
//
// Whoever adds a new route must therefore decide here how the page permission reaches it. That is
// the intent: a new entry point without a category is exactly the side entrance at which hiding a menu
// entry becomes worthless.
//
// State of phase 5 (ADR 0332): all categories apply the page permission — via the one derivation
// `elementeDerSeiten`; the table entry points additionally via the write mask (`tabellenDerSeiten`).

/** What the page of an entry point follows from. */
export type SeitenrechtKategorie =
  /** pageId/slug in the path or body; element via scopedElement/scopedPageElements/scopedRuntimeElement. */
  | 'seite-direkt'
  /** The response is a list whose entries each carry a page — filter instead of 403 (menu, counters, views). */
  | 'seiten-liste'
  /** Page via `seitenAktionen()` (ADR 0253). */
  | 'aktion'
  /** Page via the embedding of a workflow element (`appWorkflowIds`/`assertWorkflowInApp`). */
  | 'workflow'
  /** Page via an element that shows the report (`pdf-preview` with `config.reportId`). */
  | 'bericht'
  /** Page via elements that read/write a table or offer the entry point (mask-scope pattern, ADR 0166). */
  | 'tabelle'
  /**
   * An element of a visible page names what the entry point reaches — connector or file
   * (`services/seitenrecht/angebote.ts`, ADR 0331).
   */
  | 'element-angebot'
  /** Reveals nothing page-related (justification in the comment). */
  | 'app-weit-unkritisch'
  /** Belongs to the signed-in user themselves. */
  | 'person'
  /** No derivation present — a finding (justification in the comment). */
  | 'offen'
  /** Global admin only (`requireAdmin`) — page permission does not apply, the admin sees `'alle'`. */
  | 'admin'
  /** App manager only (`requireRole('admin')`) — sees every page of their app, like the admin. */
  | 'app-verwalter'
  /** No person involved: before login, token/machine access, anonymous capability. */
  | 'ohne-person';

/**
 * Everything under this prefix sits behind `adminRouter.use(requireAuth, requireAdmin)` and counts as
 * `admin`. The guard checks that this barrier stands in front of every sub-router — otherwise the
 * prefix rule would be an assertion.
 */
export const ADMIN_PRAEFIX = '/api/admin/';

/** Method + full path (without trailing slash) → category. */
export const ROUTEN_KATEGORIE: Record<string, SeitenrechtKategorie> = {
  // ── Before login / without a person ────────────────────────────────────────────────────────
  'GET /api/health': 'ohne-person',
  'GET /metrics': 'ohne-person',
  'GET /api/auth/providers': 'ohne-person',
  'POST /api/auth/login': 'ohne-person',
  // Shared device (ADR 0328): the device session selects a person — no person involved yet.
  'GET /api/auth/geraet/personen': 'ohne-person',
  'POST /api/auth/geraet/person': 'ohne-person',
  'POST /api/auth/geraet/entsperren': 'ohne-person',
  'GET /api/auth/oidc/login': 'ohne-person',
  'GET /api/auth/oidc/callback': 'ohne-person',
  'GET /api/appearance/stylesheet.css': 'ohne-person', // released instance stylesheets, also anonymous
  'POST /api/hooks/:token': 'ohne-person', // token = action, system context “webhook”
  'POST /api/solver/jobs/:jobId/result': 'ohne-person', // one-time token of the solver service
  'GET /api/betreuung/status': 'ohne-person', // caretaker token instead of person, reads only the status report (ADR 0514)
  'GET /api/betreuung/bundle': 'ohne-person',
  'POST /api/betreuung/wartung/:handlung': 'ohne-person', // caretaker token + TOTP in the open maintenance window (ADR 0518)
  'POST /api/leitstand/eingang/:token': 'ohne-person', // token + signature per entry instead of person (ADR 0517) // caretaker token with bundle:read, only the neutral bundle (ADR 0515)
  'POST /mcp': 'ohne-person', // MCP access instead of person; E10: default as today, optionally role
  'GET /mcp': 'ohne-person', // only 405 with Allow: POST, reads nothing (ADR 0431 addendum)
  'DELETE /mcp': 'ohne-person', // only 405 with Allow: POST, reads nothing (ADR 0431 addendum)
  'GET /api/resources/:appId/by-name/:storedName': 'ohne-person', // capability URL without login
  'GET /api/public/apps/:appId': 'app-weit-unkritisch', // metadata of the public app

  // ── Instanz-Ebene, angemeldet ──────────────────────────────────────────────────────────────
  'POST /api/auth/logout': 'person',
  'POST /api/auth/password': 'person', // own password (ADR 0280)
  // Second factor of the own local account (ADR 0616): the step of the sign-in and its management.
  'POST /api/auth/totp': 'person',
  'GET /api/auth/totp/status': 'person',
  'POST /api/auth/totp/setup': 'person',
  'POST /api/auth/totp/confirm': 'person',
  'DELETE /api/auth/totp': 'person',
  // OAuth for foreign agents (ADR 0426): discovery, registration and token talk to the client,
  // not to a person; checking and deciding on the consent belong to the signed-in person.
  'GET /.well-known/oauth-protected-resource': 'ohne-person',
  'GET /.well-known/oauth-protected-resource/mcp': 'ohne-person',
  'GET /.well-known/oauth-authorization-server': 'ohne-person',
  'POST /api/oauth/register': 'ohne-person',
  'POST /api/oauth/token': 'ohne-person',
  'GET /api/oauth/anfrage': 'person',
  'POST /api/oauth/entscheidung': 'person',
  // Accesses for the own agent (ADR 0423): per call the rights of the person, never more.
  'GET /api/auth/agent-access': 'person',
  'POST /api/auth/agent-access': 'person',
  'DELETE /api/auth/agent-access/:id': 'person',
  'GET /api/session-info': 'person',
  'GET /api/branding': 'app-weit-unkritisch', // logo/title of the instance, language settings (ADR 0589)
  'PUT /api/branding/locale': 'person', // own language choice (ADR 0589)
  'GET /api/features': 'app-weit-unkritisch', // feature switches of the instance
  'GET /api/help': 'app-weit-unkritisch', // platform documentation of the building blocks
  'GET /api/help/search': 'app-weit-unkritisch',
  'GET /api/help/:category/:typeKey': 'app-weit-unkritisch',
  'GET /api/help/pages/:appId': 'seiten-liste', // app members (ADR 0279), filtered by page permission
  'GET /api/search': 'seiten-liste', // command palette: pages of the accessible apps
  'GET /api/bootstrap': 'seiten-liste', // filtered by page permission like /nav (also showInMenu=false pages)
  'POST /api/client-errors': 'app-weit-unkritisch', // accepts only error reports
  'GET /api/stream': 'person', // own SSE connection; note: app:event push is app-wide (no page reference)
  'GET /api/notifications': 'person',
  'POST /api/notifications/read-all': 'person',
  'POST /api/notifications/:id/read': 'person',

  // ── agentenRouter (/api/agenten, ADR 0510) ─────────────────────────────────────────────────
  // Core agents belong to no page: the rights follow from role (admin, app manager of the agent's
  // app) and ownership (personal agent) — checked in `routes/agenten.ts`.
  'GET /api/agenten': 'person',
  'GET /api/agenten/katalog': 'person',
  'GET /api/agenten/rezepte': 'person',
  'GET /api/agenten/einstellungen': 'person',
  'PUT /api/agenten/einstellungen': 'admin',
  'GET /api/agenten/:name': 'person',
  'POST /api/agenten': 'person',
  'PUT /api/agenten/:name': 'person',
  'DELETE /api/agenten/:name': 'person',
  'GET /api/agenten/:name/laeufe': 'person',
  'GET /api/agenten/:name/laeufe/:runId': 'person',
  'POST /api/agenten/:name/test': 'person',
  'POST /api/agenten/:vorlage/persoenlich': 'person',
  'POST /api/agenten/:name/verlaengern': 'person',
  'POST /api/agenten/:name/vorschlag-uebernehmen': 'person',
  'POST /api/agenten/:name/werkzeugkasten': 'person',
  // Pause/continue (ADR 0594): whoever may edit the agent, or is responsible for it.
  'POST /api/agenten/:name/pausieren': 'person',
  // Approval rules (ADR 0511): the route checks rights itself (admin or responsible person).
  'GET /api/agenten/:name/regeln': 'person',
  'POST /api/agenten/:name/regeln': 'person',
  'PUT /api/agenten/:name/regeln/:id': 'person',
  'DELETE /api/agenten/:name/regeln/:id': 'person',
  // ── assistentRouter (/api/assistent, ADR 0546) ─────────────────────────────────────────────
  // My assistant belongs to no page: every route acts for the signed-in person and only for them.
  'GET /api/assistent': 'person',
  'POST /api/assistent': 'person',
  'PUT /api/assistent': 'person',
  'DELETE /api/assistent': 'person',
  'GET /api/assistent/einstellungen': 'person',
  'PUT /api/assistent/einstellungen': 'admin',
  'PUT /api/assistent/einstellungen/email-domains': 'admin',
  'PUT /api/assistent/einstellungen/heute-modell': 'admin',
  'PUT /api/assistent/einstellungen/routinen-max': 'admin',
  'POST /api/assistent/chat': 'person',
  // Dictation of the bar (ADR 0574): the person's audio, text back to them — no page involved.
  'GET /api/assistent/diktat/status': 'person',
  'POST /api/assistent/diktat': 'person',
  'GET /api/assistent/vorlesen/status': 'person',
  'GET /api/assistent/meine-daten': 'person',
  'GET /api/assistent/bericht-mitbestimmung': 'admin',
  'GET /api/assistent/pruefstand': 'admin',
  'POST /api/assistent/pruefstand': 'admin',
  'GET /api/assistent/auswahl/:runId': 'person',
  'DELETE /api/assistent/meine-daten': 'person',
  'POST /api/assistent/vorlesen': 'person',
  'GET /api/assistent/faeden': 'person',
  'GET /api/assistent/faeden/:id': 'person',
  // Evidence of an answer (ADR 0600): own thread only; the reading itself checks the page right
  // of the person through the tool (`sichtDerPerson` in `queryView`).
  'GET /api/assistent/faeden/:id/belege/:lauf/:n': 'person',
  'DELETE /api/assistent/faeden/:id': 'person',
  // ── assistentGedaechtnisRouter (/api/assistent/gedaechtnis, ADR 0551) ──────────────────────
  // The memory of the signed-in person; the administration sees only the extent (E5).
  'GET /api/assistent/gedaechtnis': 'person',
  'GET /api/assistent/gedaechtnis/download': 'person',
  'POST /api/assistent/gedaechtnis': 'person',
  'POST /api/assistent/gedaechtnis/vergessen': 'person',
  'POST /api/assistent/gedaechtnis/:id/bestaetigen': 'person',
  'PUT /api/assistent/gedaechtnis/:id': 'person',
  'DELETE /api/assistent/gedaechtnis/:id': 'person',
  'DELETE /api/assistent/gedaechtnis/agenten/:id': 'person',
  'GET /api/assistent/gedaechtnis/umfang': 'admin',
  'POST /api/assistent/gedaechtnis/von/:person/vergessen': 'admin',
  // ── heuteRouter (/api/heute, ADR 0548) ─────────────────────────────────────────────────────
  // Across all apps of the person; each row follows from `sichtbareSeiten` of the respective app (tables,
  // notebooks) or from `wartetAufMich` — filtered instead of 403, like the oversight.
  'GET /api/heute': 'seiten-liste',
  'POST /api/heute/gesehen': 'person',
  // Recalculates the collection itself (like GET /api/heute) and has a model phrase it.
  'POST /api/heute/text': 'seiten-liste',
  'GET /api/heute/einstellungen': 'person',
  'GET /api/heute/erinnerungen/entfallen': 'person',
  'POST /api/heute/rueckkehr/gelesen': 'person',
  'GET /api/push/stand': 'person',
  'POST /api/push/abo': 'person',
  'POST /api/push/abmelden': 'person',
  'DELETE /api/push/abo/:id': 'person',
  'POST /api/push/test': 'person',
  'PUT /api/push/einstellungen': 'admin',
  'PUT /api/heute/einstellungen': 'person',
  // “Später” (later) (ADR 0558): per person a key and a day, no data of an app.
  'POST /api/heute/spaeter': 'person',
  'DELETE /api/heute/spaeter/:schluessel': 'person',
  // Reminders to oneself (ADR 0571): only one's own, no page and no app involved.
  'GET /api/heute/erinnerungen': 'person',
  'POST /api/heute/erinnerungen': 'person',
  'POST /api/heute/erinnerungen/:id/erledigt': 'person',
  'POST /api/heute/erinnerungen/:id/uebernehmen': 'person',
  'DELETE /api/heute/erinnerungen/:id': 'person',
  // Routines (ADR 0572): only one's own; what a routine reads is checked by the read tools per
  // call with the rights of the person.
  'GET /api/heute/routinen': 'person',
  'POST /api/heute/routinen': 'person',
  'POST /api/heute/routinen/:id/probelauf': 'person',
  'GET /api/heute/routinen/:id/vorschau': 'person',
  'POST /api/heute/routinen/:id/einschalten': 'person',
  'POST /api/heute/routinen/:id/ausschalten': 'person',
  'POST /api/heute/routinen/pausieren': 'person',
  'DELETE /api/heute/routinen/:id': 'person',
  // Handover (ADR 0573): recalculates the own collection (like GET /api/heute); the note is created on the
  // page via the notebook routes, with their rights.
  'GET /api/heute/uebergabe': 'seiten-liste',
  // ── appsRouter (/api/apps) ─────────────────────────────────────────────────────────────────
  'GET /api/apps': 'app-weit-unkritisch', // app list of the instance (L14, no page reference)
  'GET /api/apps/share-targets': 'seiten-liste',
  // Shared oversight (ADR 0424): collects per app via the paths that already filter (offeneVorlagen,
  // meineAufgaben with appWorkflowIds of the visible pages) — no rights rule of its own.
  'GET /api/apps/aufsicht': 'seiten-liste',
  'GET /api/apps/aufsicht/zaehler': 'seiten-liste',
  // Connector calls of the own agents (ADR 0446) — what the person is responsible for, no page content.
  'GET /api/apps/aufsicht/connector-aufrufe': 'person',
  // Runs for which the person vouches (ai_run.verantwortlich), and approvals assigned to them by name.
  'GET /api/apps/aufsicht/laeufe/:runId/ruecknahme': 'person',
  'POST /api/apps/aufsicht/laeufe/:runId/ruecknahme': 'person',
  'POST /api/apps/aufsicht/laeufe/:runId/zurueck': 'person',
  'POST /api/apps/aufsicht/aufgaben/:runId/entscheiden': 'person',
  // Core agents (ADR 0510): approvals and runs for which the person vouches or which they
  // started — the emergency stop only for global admins (checked in the service).
  'POST /api/apps/aufsicht/agenten-freigaben/:id/entscheiden': 'person',
  'POST /api/apps/aufsicht/agenten-freigaben/:id/klaeren': 'person',
  'POST /api/apps/aufsicht/agenten-laeufe/:runId/abbrechen': 'person',
  'POST /api/apps/aufsicht/agenten-rueckfragen/:id/antworten': 'person',
  'POST /api/apps/aufsicht/agenten/not-aus': 'person',
  'POST /api/apps/aufsicht/agenten/wieder-zulassen': 'person',
  'GET /api/apps/element-types': 'app-weit-unkritisch', // type manifests, instance-wide
  // Connector entry points (ADR 0331): attachments via a note editor, images via an image element
  // of a visible page; no element offers the download proxy — global admins only.
  'GET /api/apps/:appId/knowledge/notes/:noteId/attachments/:filename': 'element-angebot',
  'POST /api/apps/:appId/knowledge/notes/:noteId/attachments': 'element-angebot',
  'GET /api/apps/:appId/images/:connectorId': 'element-angebot',
  'GET /api/apps/:appId/downloads/:connectorId': 'admin',
  'POST /api/apps/:appId/resources': 'tabelle', // file-upload/knowledge element of a page (ADR 0332)
  'POST /api/apps/:appId/parse-table': 'app-weit-unkritisch', // parses only the bytes sent along
  'GET /api/apps/:appId/records/:collection/schema': 'tabelle', // shown tables (ADR 0332)
  'GET /api/apps/:appId/records/:collection/options': 'tabelle',
  'GET /api/apps/:appId/records/:collection/:recordKey/references': 'tabelle', // where deleting is offered
  'POST /api/apps/:appId/records/:collection': 'tabelle', // write mask E4: create/change
  'DELETE /api/apps/:appId/records/:collection/:recordKey': 'tabelle', // write mask E4: delete
  'GET /api/apps/:appId/solver-models/:name/fields': 'app-weit-unkritisch', // only parameter declaration (ADR 0150)
  'GET /api/apps/:appId/saved-views': 'person',
  'POST /api/apps/:appId/saved-views': 'person',
  'POST /api/apps/:appId/saved-views/:id/apply': 'person', // writes the own layout of a pageId
  'DELETE /api/apps/:appId/saved-views/:id': 'person',
  'GET /api/apps/:appId/search': 'tabelle',
  'GET /api/apps/:appId/records/:collection/:recordKey/history': 'tabelle',
  // Knowledge at the workplace (ADR 0349): only tables that a `knowledge-context` element shows.
  'GET /api/apps/:appId/knowledge/context': 'tabelle',
  'GET /api/apps/:appId/knowledge/context/notes/:noteId': 'tabelle',
  'POST /api/apps/:appId/knowledge/context/notes': 'tabelle', // plus `allowCreate` on the element
  // Coverage (ADR 0350): only where a `knowledge-coverage` element stands; the tables in it are narrowed
  // by the service per app to what the person may see there. Re-parenting writes into every note.
  'GET /api/apps/:appId/knowledge/coverage': 'tabelle',
  'POST /api/apps/:appId/knowledge/coverage/retarget': 'admin',
  // Interview (ADR 0351): page and element in the call, like the AI help in the note editor.
  'GET /api/apps/:appId/knowledge/interview/tables': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/interview/questions': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/interview/answers': 'seite-direkt',
  // Notebook (ADR 0380): element via pageId/elementId, area and read mode on the element.
  'GET /api/apps/:appId/knowledge/notebook/notes': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId': 'seite-direkt',
  'PUT /api/apps/:appId/knowledge/notebook/notes/:noteId': 'seite-direkt',
  'DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/panel/:panel': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/graph': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/presence': 'seite-direkt',
  'DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId/presence': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/revisions/:version/restore':
    'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/links': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/folders': 'seite-direkt',
  'DELETE /api/apps/:appId/knowledge/notebook/folders': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/folders/rename': 'seite-direkt',
  'PUT /api/apps/:appId/knowledge/notebook/folders/order': 'seite-direkt',
  'PUT /api/apps/:appId/knowledge/notebook/folders/style': 'seite-direkt',
  'PUT /api/apps/:appId/knowledge/notebook/order': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/move-block': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/mail': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/search': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/tasks': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/tasks/toggle': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/templates': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/from-template': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/daily': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/revisions/:version': 'seite-direkt',
  'PUT /api/apps/:appId/knowledge/notebook/notes/:noteId/stewardship': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/stewardship/claim': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/proposals': 'seite-direkt',
  // Comments on text passages (ADR 0521): the same element; reading suffices, also in read mode.
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/comments': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/comments': 'seite-direkt',
  'PATCH /api/apps/:appId/knowledge/notebook/notes/:noteId/comments/:commentId': 'seite-direkt',
  'DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId/comments/:commentId': 'seite-direkt',
  // Cleanup (ADR 0504): keywords and bulk actions, area of the element to core.
  'GET /api/apps/:appId/knowledge/notebook/tags': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/tags/rename': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/tags/remove': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/bulk': 'seite-direkt',
  // Restructuring (ADR 0505): both sides in the area of the element.
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/merge': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/extract': 'seite-direkt',
  // Between areas (ADR 0506): targets only from WISSEN_ZIELBEREICHE of the app.
  'GET /api/apps/:appId/knowledge/notebook/move-targets': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/move-collection': 'seite-direkt',
  // Structure suggestion (ADR 0507): AI only with aiAssist on the element, items in the area.
  'POST /api/apps/:appId/knowledge/notebook/structure': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/structure-proposals': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId/items/:index/accept':
    'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId/items/:index/reject':
    'seite-direkt',
  // Import of a vault (ADR 0503): the same element, target in the area, write permission as above.
  'GET /api/apps/:appId/knowledge/notebook/imports': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/imports': 'seite-direkt',
  'GET /api/apps/:appId/knowledge/notebook/imports/:importId': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/parts': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/prepare': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/start': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/cancel': 'seite-direkt',
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/undo': 'seite-direkt',
  'GET /api/apps/:appId/nav': 'seiten-liste',
  'GET /api/apps/:appId/nav-counts': 'seiten-liste',
  'POST /api/apps/:appId/pages/:pageId/resolve': 'seite-direkt',
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/page': 'seite-direkt',
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/filter-values': 'seite-direkt',
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/field-options': 'seite-direkt',
  'POST /api/apps/:appId/export/xlsx': 'app-weit-unkritisch', // builds only from rows sent along
  'GET /api/apps/:appId/pages/:pageId/elements/:elementId/layout': 'person',
  'PUT /api/apps/:appId/pages/:pageId/elements/:elementId/layout': 'person',
  'DELETE /api/apps/:appId/pages/:pageId/elements/:elementId/layout': 'person',
  'GET /api/apps/:appId/pages/:pageId/elements/:elementId/stream': 'seite-direkt',
  'POST /api/apps/:appId/actions/:actionId/run': 'aktion',
  'POST /api/apps/:appId/access-requests': 'person', // own request, deliberately without app access
  // Ad-hoc SQL/catalog: locally admin only; with a connector only via an SQL element of a page (ADR 0279).
  'GET /api/apps/:appId/schema': 'seite-direkt',
  'POST /api/apps/:appId/query': 'seite-direkt',
  'POST /api/apps/:appId/reports/preview-data': 'admin', // requireAdmin an der Route (ADR 0167)
  'POST /api/apps/:appId/reports/:reportId/render': 'bericht',
  'GET /api/apps/:appId/workflow-runs': 'workflow',
  'GET /api/apps/:appId/workflow-runs/:runId': 'workflow',
  'GET /api/apps/:appId/workflow-status': 'workflow',
  'POST /api/apps/:appId/workflows/:workflowId/run': 'workflow',
  'GET /api/apps/:appId/approvals': 'workflow',
  'POST /api/apps/:appId/workflow-runs/:runId/resume': 'workflow',
  'GET /api/apps/:appId/workflow-runs/:runId/interaction': 'workflow',
  'POST /api/apps/:appId/workflow-runs/:runId/interaction': 'workflow',
  // Tasks with a contract (ADR 0415): the same path as the interaction — run via its workflow.
  'GET /api/apps/:appId/workflow-runs/:runId/task': 'workflow',
  'POST /api/apps/:appId/workflow-runs/:runId/task': 'workflow',
  'POST /api/apps/:appId/workflow-runs/:runId/task/files': 'workflow',
  'GET /api/apps/:appId/workflow-runs/:runId/task/files/:fileId': 'workflow',
  // “Meine Aufgaben” (my tasks) and log (ADR 0416): workflows of the app, run via its workflow.
  'GET /api/apps/:appId/tasks': 'workflow',
  // Templates of foreign agents (ADR 0422): visible and decidable only for actions that a visible
  // page of the asker offers — the same boundary as at the button (`anwenderAktionen` → `seitenAktionen`).
  'GET /api/apps/:appId/proposals': 'aktion',
  'POST /api/apps/:appId/proposals/:id/decide': 'aktion',
  'POST /api/apps/:appId/proposals/:id/korrigieren': 'aktion',
  'GET /api/apps/:appId/proposals/:id/preview': 'aktion',
  'POST /api/apps/:appId/proposals/:id/decide-lauf': 'aktion',
  // Note on the own approval (ADR 0564): whoever approved starts nothing — no triggering.
  'POST /api/apps/:appId/proposals/:id/clarify': 'person',
  // Taking over a group task (ADR 0417).
  'POST /api/apps/:appId/workflow-runs/:runId/task/claim': 'workflow',
  'DELETE /api/apps/:appId/workflow-runs/:runId/task/claim': 'workflow',
  'GET /api/apps/:appId/workflow-runs/:runId/protocol': 'workflow',
  'GET /api/apps/:appId/assistant/views': 'seiten-liste',
  'POST /api/apps/:appId/assistant/views/rows': 'seiten-liste', // queryView checks the page of the view
  'POST /api/apps/:appId/assistant/chat': 'seiten-liste', // views carry page, actions via seitenAktionen
  'GET /api/apps/:appId/assistant/runs/:runId/data-rollback': 'person',
  'POST /api/apps/:appId/assistant/runs/:runId/data-rollback': 'person',
  'GET /api/apps/:appId/assistant/conversations': 'person',
  'GET /api/apps/:appId/assistant/conversations/:id': 'person',
  // Evidence (ADR 0600): reads a released view again — the view carries its page, like the chat.
  'GET /api/apps/:appId/assistant/conversations/:id/belege/:runId/:n': 'seiten-liste',
  'DELETE /api/apps/:appId/assistant/conversations/:id': 'person',
  'GET /api/apps/:appId/ai/status': 'app-weit-unkritisch',
  'POST /api/apps/:appId/ai/chat': 'seite-direkt', // Befund: pageId/elementId heute optional
  'POST /api/apps/:appId/ai/council': 'seite-direkt',
  // Element `agent` (ADR 0510): page and element in the call, agent and task only from the configuration.
  'POST /api/apps/:appId/agenten/lauf': 'seite-direkt',
  'GET /api/apps/:appId/agenten/info': 'seite-direkt',
  'GET /api/apps/:appId/agenten/laeufe': 'seite-direkt',
  'GET /api/apps/:appId/agenten/uebersicht': 'seite-direkt',
  // Cancel as in the oversight: only starter, responsible person or admin — no page content.
  'POST /api/apps/:appId/agenten/laeufe/:runId/bewertung': 'seite-direkt',
  'POST /api/apps/:appId/agenten/laeufe/:runId/abbrechen': 'person',
  'POST /api/apps/:appId/ai/chat/stream': 'seite-direkt',
  // AI help in the note editor (ADR 0343): pageId/elementId required, read pages rejected.
  'POST /api/apps/:appId/ai/note-assist': 'seite-direkt',
  'POST /api/apps/:appId/ai/dictation': 'seite-direkt',
  'GET /api/apps/:appId/ai/dictation/status': 'app-weit-unkritisch', // only: does the service exist?
  'GET /api/apps/:appId/ai/agent/tools': 'app-weit-unkritisch', // names of the skill tools, instance-wide
  'POST /api/apps/:appId/ai/agent': 'offen', // skill agent without element, tools with write effect
  'GET /api/apps/:appId/pages/:slug': 'seite-direkt',
  // Roles of the app (ADR 0329): app manager or global admin.
  'GET /api/apps/:appId/rollen': 'app-verwalter',
  'POST /api/apps/:appId/rollen': 'app-verwalter',
  'PUT /api/apps/:appId/rollen/personen/:username': 'app-verwalter',
  'PUT /api/apps/:appId/rollen/seiten/:pageId': 'app-verwalter', // Seitenrecht (ADR 0333)
  'PUT /api/apps/:appId/rollen/elemente/:elementId': 'app-verwalter', // Element-Recht (ADR 0336)
  'GET /api/apps/:appId/papierkorb': 'app-verwalter', // Papierkorb (ADR 0612)
  'POST /api/apps/:appId/papierkorb/:eintragId/wiederherstellen': 'app-verwalter',
  'PATCH /api/apps/:appId/rollen/:roleId': 'app-verwalter',
  'DELETE /api/apps/:appId/rollen/:roleId': 'app-verwalter',

  // ── Resources ──────────────────────────────────────────────────────────────────────────────
  'GET /api/resources/:appId/:id': 'admin', // sequential id — no element uses the path (ADR 0331)

  // ── Public apps (anonymous) ────────────────────────────────────────────────────────────────
  'GET /api/public/apps/:appId/nav': 'seiten-liste',
  'GET /api/public/apps/:appId/pages/:slug': 'seite-direkt',
  'POST /api/public/apps/:appId/pages/:pageId/resolve': 'seite-direkt',
};

/**
 * “Ansehen als Rolle” (view as role) (ADR 0334) is **read-only**: in the preview a request that is not
 * GET only gets through if it is listed here — POST routes that exclusively read or calculate. Whoever
 * adds a new reading POST route enters it here; if they forget, the preview blocks it
 * (fail-closed). The guard `ansicht-als.test.ts` checks that every entry is in the inventory.
 *
 * Deliberately **not** here: AI calls (`ai/*`, `assistant/chat`) — they cost, write history and
 * can trigger actions; `saved-views/:id/apply` writes the own layout.
 */
export const VORSCHAU_LESEND: ReadonlySet<string> = new Set([
  'POST /api/apps/:appId/pages/:pageId/resolve',
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/page',
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/filter-values',
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/field-options',
  'POST /api/apps/:appId/query', // read-only (`enforceReadOnly`), locally only admin anyway
  'POST /api/apps/:appId/reports/:reportId/render', // calculates the PDF, stores nothing
  'POST /api/apps/:appId/export/xlsx', // builds only from rows sent along
  'POST /api/apps/:appId/parse-table', // parses only the bytes sent along
]);
