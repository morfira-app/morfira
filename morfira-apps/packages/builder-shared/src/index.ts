/**
 * @morfira/builder-shared — the pure builder helpers that frontend AND backend need
 * (ADR 0087):
 *
 * - `builder-problems`: the linters of the "Probleme" panel — since ADR 0087 the same set also runs
 *   server-side in the agent tool `check_app` (one source, two places where it is used).
 * - `config-field-rules`: interactions between config fields from the `config_schema`
 *   (ADR 0072) — consumed by the editor, the problem list and the help generator.
 * - `appearance`: the token layer of the appearance (ADR 0091) — curated palettes,
 *   instance→app cascade and the resolution to CSS custom properties. The frontend sets it on the
 *   shell wrapper, the agent tool `set_app_theme` reads the same presets.
 * - `assistant-views`: the release check of the views for the user assistant —
 *   the editor shows the blockers live, the save route rejects the same ones.
 * - `assistant-guard`: hardening of the rows read — text that disguises itself as an instruction is
 *   marked before it reaches the model (the prompt rule alone did not work).
 * - `redact`: the redaction of free text (ADR 0061/0144) — the browser's session bundle and
 *   the server's error buffer talk about the same patterns.
 * - `geheime-pfade`: addresses whose path itself carries the secret (webhook token,
 *   resource storage name), masked to their route pattern (ADR 0184) — server logger,
 *   error buffer and `redact` draw on the same list.
 * - `laufzeit-hinweise`: the deterministic findings of the runtime diagnosis (ADR 0145) — pure
 *   rules over trace, instruction and elements; the text travels as an i18n key, so that the same
 *   finding can appear in the window and in the assistant's tool.
 * - `element-initial-values`: the initial value of the input elements (ADR 0161) — the element
 *   registers it in the browser, the server uses it to prefill missing values on first load.
 * - `client-sicht`: what the browser gets to see of a page (ADR 0175) — the server
 *   delivers this view to non-admins, the viewer's tests run against the same one.
 * - `ref-rename`: token-aware rewriting of `${page.elements.<ref>}` references
 *   (ADR 0059) — the editor's follow-along AND the tool path's follow-along in `update_element`.
 * - `csv-formel-schutz`: neutralize formula injection in CSV exports (ADR 0173) — the
 *   table and sheet export in the browser and the server's audit export write the same rule.
 * - `pii-erkennung`: the TS port of Core's PII detection (ADR 0186, Core ADR-040) — both run
 *   against the shared test cases in `shared/pii/`; the server uses it to measure `llm-client.ts`.
 * - `datenort`: whether an AI connection leaves the house (ADR 0186) — default from the address,
 *   computed the same in the administration (form) and on the server — and what then happens to
 *   personal-data patterns (`PiiAction`, ADR 0255).
 * - `layout-fill`: filling elements in the page grid (ADR 0187) — the viewer renders the tracks
 *   from it, the design linter checks the same calculation.
 * - `farbsehen`: color distance with normal vision and with red/green deficiency (ADR 0495) — the
 *   chart series picks its gray with it, its guard measures every neighborhood.
 * - `fach-raster`: width within a compartment (ADR 0370) — `slotSpan` on the child, rows of a
 *   compartment; the viewer lays out the children accordingly, height estimation and design linter
 *   compute the same rows.
 * - `overlay-rows`: elements that float above the page (dialog) occupy no grid rows
 *   (ADR 0295) — the viewer takes them out of the grid and closes up the rest.
 * - `icon-names`: the names of the icon sets (ADR 0006) — the icon picker shows them, the tool
 *   `set_navigation` rejects unknown ones (ADR 0286).
 * - `menue-icons`: menu pages without a valid icon in a mixed menu (ADR 0480) — `check_app`,
 *   `create_page` and the Problems panel (through the interface linter, ADR 0486).
 * - `formel`: the formula language (ADR 0049, ADR 0310) — the spreadsheet computes cells
 *   with it, the `computed` element computes named values.
 * - `formel-sql`: the same language in the database (ADR 0405) — type check against the fields of a
 *   table and translation to PostgreSQL for rules on the record (`CHECK`).
 * - `interaktion-rueckgabe`: what a human may return at a `user_interaction` wait point — the
 *   element checks with it before submitting, the server before
 *   resuming; read-only values always come from the input.
 * - `aufgaben-vertrag`: the contract of a task (`fields` on the `user_interaction` step) — what a
 *   human sees, changes and fills in; page and server read and check against it.
 * - `workflow-variablen`: which variables a workflow step writes and reads — the context inspector
 *   and the Problems panel of the workflow builder compute with it.
 * - `connector-call-problems`: `connector_call` steps whose connector, operation or required value
 *   is missing (ADR 0440) — Problems panel, `check_app` and the server's save check; the same
 *   check for data sources on operations, there only read ones (ADR 0443).
 * - `abfrage-problems`: the query trigger of a workflow (ADR 0445) — connector, read operation,
 *   parameters and mark parameters; the same three places of use.
 * - `spalten-format`: the display format of a table column from its field in the data model (ADR 0477) —
 *   `deriveColumn`, the build tools `add_element`/`update_element` and the editor button "Formate
 *   aus dem Datenmodell übernehmen" (apply formats from the data model) compute the same rule.
 * - `spalten-rangfolge`: which table column yields first on a narrow screen (ADR 0494/0501) — the
 *   table's runtime (default from generation 2) and `generate_crud_page` compute the same rule.
 * - `seiten-kopf`: whether a page begins with a header and which heading the shell sets
 *   (ADR 0478) — `PageRenderer` today, design linter and assistant later, the measuring tool always.
 * - `abschnittskarte`: which elements stand on the section card from look generation 2 on and when
 *   it applies (ADR 0479) — frontend, migration and help read the same list.
 * - `oberflaechen-hinweise`: the interface linter (ADR 0486) — hints on columns, empty texts,
 *   tiles, links, anchors and chart colors; Problems panel and `check_app`, never the self-repair.
 *   One path per rule and one item in the guide `design.feinschliff` (`OBERFLAECHEN_REGELN`, ADR 0491).
 * - `vorlagen-texte`: the texts of a shipped template in two languages (Mehrsprachigkeit AP5d) — overlay
 *   per template for the seed script and the guard, flattening of data model and sample rows on
 *   instantiation.
 * - `template-content`: what an app from a template contains, in the language of the person who creates it
 *   (ADR 0640) — one table per language, applied to every place where a value or a text of the app stands.
 * - `formular-aufbau`: how a `record-form` places its fields (ADR 0485) — the form draws
 *   accordingly, `layout_page` computes the height with it (ADR 0491).
 * - `column-edit`: the edit rule of a table column (`columns[].edit`) and how a field of the data model is
 *   entered (ADR 0641) — table, page generator, editor and the checks read the same one.
 * - `add-row-plan`: what the create form of a table asks for — the columns plus the required fields the
 *   configuration leaves out (ADR 0641); `add-row-check` says it to the builder in the editor (ADR 0258).
 * - `form-fields`: the field list of a `record-form`, completed from the data model (ADR 0641).
 * - `create-problems`: ways to create or change a record that can never work (ADR 0641) — “Problems” panel,
 *   `check_app` and self-repair.
 * - `ton`: the tones critical/warning/good/info/neutral (ADR 0484) — colors light and dark, tone from
 *   thresholds, tone on the tab counter; tile, badge, row format and guard read the same table.
 */
export * from './builder-problems.js';
export * from './connector-call-problems.js';
export * from './pfad-an-basis.js';
export * from './abfrage-problems.js';
export * from './config-felder.js';
export * from './config-field-rules.js';
export * from './ref-rename.js';
export * from './design-problems.js';
export * from './appearance.js';
export * from './shell.js';
export * from './farbsehen.js';
export * from './assistant-views.js';
export * from './assistant-guard.js';
export * from './redact.js';
export * from './geheime-pfade.js';
export * from './laufzeit-hinweise.js';
export * from './element-initial-values.js';
export * from './client-sicht.js';
export * from './csv-formel-schutz.js';
export * from './pii-erkennung.js';
export * from './datenort.js';
export * from './layout-fill.js';
export * from './stapel-layout.js';
export * from './overlay-rows.js';
export * from './container-kinder.js';
export * from './formular-aufbau.js';
export * from './container-hoehe.js';
export * from './fach-raster.js';
export * from './http-huelle.js';
export * from './icon-names.js';
export * from './menue-icons.js';
export * from './calendar-range.js';
export * from './calendar-problems.js';
export * from './zeilen-format.js';
export * from './invoice-problems.js';
export * from './formel.js';
export * from './formel-sql.js';
export * from './lesende-konfig.js';
export * from './interaktion-rueckgabe.js';
export * from './aufgaben-vertrag.js';
export * from './workflow-variablen.js';
export * from './spalten-format.js';
export * from './spalten-rangfolge.js';
export * from './seiten-kopf.js';
export * from './abschnittskarte.js';
export * from './ton.js';
export * from './oberflaechen-hinweise.js';
export * from './sichtbare-texte.js';
export * from './template-content.js';
export * from './vorlagen-texte.js';
export * from './relative-datum.js';
export * from './tabellen-builtins.js';
export * from './column-edit.js';
export * from './add-row-plan.js';
export * from './add-row-check.js';
export * from './form-fields.js';
export * from './create-problems.js';
