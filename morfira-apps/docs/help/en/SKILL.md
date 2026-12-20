---
name: morfira-apps-building-blocks
description: >-
  Reference of all configurable Morfira building blocks (page elements, action steps,
  report blocks, workflow steps): configuration keys, valid JSON examples, limits
  and pitfalls. Use it when a building block is to be configured, created or explained.
---

# Morfira building blocks

Every building block has a file of its own, `<category>/<type>.md`, with a fixed structure
(Overview · Requirements & limits · Options & parameters · Examples · Tips · In depth).
First pick the matching type in the index below, then read **only its file**.
All ```json examples are complete and schema-validated (```jsonc = deliberately illustrative).

## Page elements

- [`text`](element/text.md) — Shows a token-resolved text — as plain text, Markdown, or HTML.
- [`kpi`](element/kpi.md) — A large metric with a label — optionally with an icon, subtitle, tone, trend, and click target.
- [`button`](element/button.md) — A button that navigates, reloads data, sends an event, or triggers an action.
- [`datepicker`](element/datepicker.md) — A date input field whose value filters other elements via the reference name.
- [`dropdown`](element/dropdown.md) — A single select whose value filters other elements via the reference name.
- [`multiselect`](element/multiselect.md) — A multiple selection; the chosen values filter data sources (IN list).
- [`table`](element/table.md) — The central data table with column formatting, sorting, filters, paging, and row actions.
- [`spreadsheet`](element/spreadsheet.md) — An editable spreadsheet grid with range selection, Excel copy/paste, fill handle, keyboard navigation, and multiple sheets.
- [`chart`](element/chart.md) — Visualizes data series as a bar, line, pie, or donut chart.
- [`computed`](element/computed.md) — Calculates a value from other element values on the page (without a query of its own).
- [`container`](element/container.md) — A layout element that groups other elements and arranges them together.
- [`form`](element/form.md) — Groups input elements into a filter or input form with a shared “Apply”.
- [`gauge`](element/gauge.md) — Shows a value as a gauge/scale between `min` and `max`.
- [`progress`](element/progress.md) — Shows a value as a progress bar relative to `max`.
- [`status`](element/status.md) — Maps a value via `mappings` to a colored status indicator (traffic light/badge).
- [`link`](element/link.md) — A link to an internal or external page.
- [`page-header`](element/page-header.md) — The head of a page: title, a one-sentence purpose, and up to two buttons on the right — the main action emphasized, a second one understated.
- [`html`](element/html.md) — Renders an HTML block — sanitized with DOMPurify (XSS-safe).
- [`iframe`](element/iframe.md) — Embeds an external page via a sandboxed iframe.
- [`sql-editor`](element/sql-editor.md) — A read-only SQL console that runs a query and shows the result as a table.
- [`sql-builder`](element/sql-builder.md) — Assembles a query graphically (tables/columns/filters) instead of hand-written SQL.
- [`markdown`](element/markdown.md) — Renders Markdown text — from the configuration or from a data column.
- [`image`](element/image.md) — Shows an image from a URL or a data column.
- [`json`](element/json.md) — Shows data as a formatted, collapsible JSON tree.
- [`diff`](element/diff.md) — Shows a line diff (unified) of two values — added/removed lines in color.
- [`property-grid`](element/property-grid.md) — Typed key/value editor — per row, the field that matches the value_type.
- [`wizard`](element/wizard.md) — Guided multi-step layout (stepper) — steps made of child elements with Next/Back.
- [`graph`](element/graph.md) — Draws a node/edge graph (force-directed) as SVG.
- [`tabs`](element/tabs.md) — A layout with several tabs, each containing a group of elements.
- [`detail-card`](element/detail-card.md) — Shows a single record as a labeled list of fields.
- [`date-range`](element/date-range.md) — A from/to date filter that publishes both bounds under its reference name.
- [`file-upload`](element/file-upload.md) — Uploads a file and makes it available as a resource/value for actions.
- [`transfer-list`](element/transfer-list.md) — Two lists for moving items back and forth (selecting large sets).
- [`record-form`](element/record-form.md) — Creates or edits app records (record store CRUD).
- [`record-history`](element/record-history.md) — Shows the change history of an app record (record store).
- [`knowledge-context`](element/knowledge-context.md) — Shows the notes from Morfira Core that are attached to this table, one of its fields or the record currently being edited — and creates new ones with this anchor.
- [`notebook`](element/notebook.md) — The knowledge from Morfira Core as a notebook: sections and pages on the left, the open page for writing on the right, next to it outline, graph, links, comments, versions, proposals and related pages.
- [`knowledge-coverage`](element/knowledge-coverage.md) — Shows, per table, how much knowledge from Morfira Core is attached to it, its fields and records — and which anchors point to an app, table or field that no longer exists.
- [`knowledge-interview`](element/knowledge-interview.md) — The AI asks, the human answers: a program searches the data of a table for what can only be explained with experience, the AI asks one question per finding, and every answer becomes a note on a field or table.
- [`search`](element/search.md) — A search field over the app records (record store) with a result list.
- [`saved-views`](element/saved-views.md) — Saves the current page parameters as a named, reloadable view.
- [`sparkline`](element/sparkline.md) — A compact mini trend (line) without axes — ideal in cards/tables.
- [`metric-group`](element/metric-group.md) — Several metrics side by side in compact form — from one data row.
- [`comparison`](element/comparison.md) — Contrasts two values (e.g. target/actual, previous year/current) including the difference.
- [`pivot-table`](element/pivot-table.md) — A cross table that aggregates data by row/column fields.
- [`timeline`](element/timeline.md) — Shows events chronologically on a time axis.
- [`tree`](element/tree.md) — Shows hierarchical data as an expandable/collapsible tree.
- [`kanban`](element/kanban.md) — A column board that groups records into columns by a status field (view).
- [`calendar`](element/calendar.md) — Shows dated records as a month, week or resource plan — single-day or as a bar across a period.
- [`swimlane`](element/swimlane.md) — A kanban board with an additional row axis (lane per category).
- [`sankey`](element/sankey.md) — A flow diagram that shows quantity flows between nodes as bands.
- [`pdf-preview`](element/pdf-preview.md) — Renders a report template live as a PDF on the page.
- [`workflow-status`](element/workflow-status.md) — A run × step matrix of a workflow with a jump to the interaction page.
- [`workflow-trigger`](element/workflow-trigger.md) — A button/form that triggers a workflow with optional start variables.
- [`approval-inbox`](element/approval-inbox.md) — Shows open approvals (approval steps) and allows approving/rejecting.
- [`task-list`](element/task-list.md) — The approvals and tasks waiting for the viewer — across all workflows of the app, with a jump to the page of the step.
- [`workflow-interaction`](element/workflow-interaction.md) — Renders the editable interaction page of a `user_interaction` workflow step.
- [`ai-chat`](element/ai-chat.md) — A chat window with the configured LLM — optionally with app data as context.
- [`solver-input`](element/solver-input.md) — Assembles the **values** of an optimization model and provides them as one object for the `solve` step.
- [`solver-result`](element/solver-result.md) — Shows the result of a `solve` step: status, objective value, the solution as a table, and the bottlenecks.
- [`council`](element/council.md) — Several AI roles deliberate on the same question; the page shows the synthesis, the level of agreement, and each voice individually.
- [`agent`](element/agent.md) — A Core agent works on the page: the person gives it a task, sees its steps, can cancel it, and is told when something is waiting for approval.
- [`agent-workspace`](element/agent-workspace.md) — Build, test, and observe Core agents — the hierarchy on the left, the selected agent on the right with tabs instead of JSON.
- [`agent-overview`](element/agent-overview.md) — One tile per agent: state, last and next run, what is waiting, daily limit — with pause and cancel.
- [`knowledge`](element/knowledge.md) — Answers questions based on stored knowledge (RAG in Morfira Core).
- [`ai-summary`](element/ai-summary.md) — Automatically summarizes connected data as text — the dashboard commentary.
- [`input`](element/input.md) — A free text input field whose value filters other elements via the reference name.
- [`number-input`](element/number-input.md) — A numeric input field whose value filters other elements via the reference name.
- [`toggle`](element/toggle.md) — A yes/no switch whose value filters other elements via the reference name.
- [`json-field`](element/json-field.md) — An editable JSON/code field (CodeMirror) with syntax highlighting and error display.
- [`dialog`](element/dialog.md) — A modal or drawer window that shows and hides embedded child elements via the event bus.
- [`note-editor`](element/note-editor.md) — Write Markdown with a live preview, `[[` completion for links, and automatic saving.

## Action steps

- [`query`](action_step/query.md) — Runs a parameterized SELECT; the rows end up under `${vars.resultKey}`.
- [`write`](action_step/write.md) — Runs an INSERT/UPDATE/DELETE; the affected row count ends up under `${vars.resultKey}`.
- [`upsert_record`](action_step/upsert_record.md) — Creates a record in the app record store or updates it (patch merge).
- [`delete_record`](action_step/delete_record.md) — Removes a record from the app record store.
- [`query_records`](action_step/query_records.md) — Reads records from the app record store as an array under `${vars.resultKey}`.
- [`macro`](action_step/macro.md) — Runs a registered macro (`action_step_type_manifest`) with parameters.
- [`condition`](action_step/condition.md) — Compares two token-resolved values; on `false`, stop or continue the run.
- [`set_variable`](action_step/set_variable.md) — Sets a run variable `${vars.key}` — from a token-resolved text or, with a single placeholder, from a whole record or a list.
- [`emit_event`](action_step/emit_event.md) — Collects an event that is played onto the event bus after a successful run.
- [`delay`](action_step/delay.md) — Waits (cancelable) for a number of milliseconds.
- [`notify`](action_step/notify.md) — Persists a notification and pushes it via SSE after commit.
- [`reject`](action_step/reject.md) — Ends the run on business grounds with a message to the user — everything is rolled back, and the form and button show the message and keep the inputs.
- [`http_request`](action_step/http_request.md) — Outgoing HTTP call (token-resolved, SSRF-protected); the response as an envelope `{ status, ok, headers, body }` → `${vars.resultKey}` — the remote system's JSON is under `.body`.
- [`connector_call`](action_step/connector_call.md) — Calls a named **operation** of an HTTP connector (e.g. “Create issue” for Jira, “Read events” for Microsoft Graph); the result — rows or response — lands under `${vars.resultKey}`.
- [`send_email`](action_step/send_email.md) — Sends an email via the (env-gated) SMTP transport — with attachments on request.
- [`excel_export`](action_step/excel_export.md) — Serializes a row array from `${vars.sourceKey}` as an .xlsx download.
- [`pdf_export`](action_step/pdf_export.md) — Serializes a row array from `${vars.sourceKey}` as a .pdf table.
- [`render_report`](action_step/render_report.md) — Renders a report template of the app to a PDF download artifact.
- [`transform`](action_step/transform.md) — Declaratively reshapes a row array from `${vars.sourceKey}` → `${vars.resultKey}`.
- [`aggregate`](action_step/aggregate.md) — Computes metrics over `${vars.sourceKey}` (optionally `groupBy`) → `${vars.resultKey}`.
- [`switch`](action_step/switch.md) — Multi-way branching based on a token-resolved value (N named outputs).
- [`validate`](action_step/validate.md) — Checks the rows from `${vars.sourceKey}` against declarative rules → `${vars.resultKey}`.
- [`ai_classify`](action_step/ai_classify.md) — Assigns a category to each row from `${vars.sourceKey}` → `${vars.resultKey}`.
- [`ai_extract`](action_step/ai_extract.md) — Pulls structured fields from free text per row → `${vars.resultKey}`.
- [`ai_summarize`](action_step/ai_summarize.md) — Summarizes all rows from `${vars.sourceKey}` into one text → `${vars.resultKey}`.
- [`ai_generate`](action_step/ai_generate.md) — Free LLM text generation; the response lands as text under `${vars.resultKey}`.
- [`agent`](action_step/agent.md) — An agent of Core handles a task; its result — text, structured data, pending approvals — then lies in a variable.
- [`knowledge_check`](action_step/knowledge_check.md) — Has a model check the section pairs of the knowledge base that Morfira Core has flagged as possible contradictions; the verdict appears in the gardening report.
- [`invoke_action`](action_step/invoke_action.md) — Runs a sub-action once, inline; its variables end up under `${vars.resultKey}`.
- [`for_each`](action_step/for_each.md) — Iterates over `${vars.sourceKey}` and runs a sub-action inline for each row.
- [`try`](action_step/try.md) — Runs a sub-action inside a SAVEPOINT; errors follow the `error` branch instead of aborting the run.
- [`log`](action_step/log.md) — Writes a token-resolved diagnostic line to the server log (no DB effect).
- [`html_extract`](action_step/html_extract.md) — Reads an HTML page into **rows** using selectors — declarative, no browser.
- [`import_file`](action_step/import_file.md) — Parses file text from `${vars.sourceKey}` and uses it to replace a table in the record store.
- [`parse_file`](action_step/parse_file.md) — Reads a file into **rows** under `${vars.resultKey}` via the parser registry — without writing.
- [`save_resource`](action_step/save_resource.md) — Persists a generated export artifact (Excel/PDF/report) in `application_resource`.
- [`e_invoice`](action_step/e_invoice.md) — Creates an e-invoice (XRechnung CII/UBL, CII EN 16931 or ZUGFeRD as PDF/A-3) from invoice data using the BT numbers of EN 16931, and validates it with the validation service.
- [`e_invoice_read`](action_step/e_invoice_read.md) — Reads an incoming e-invoice — XRechnung/EN 16931 as XML (CII or UBL) or a PDF with an embedded invoice (ZUGFeRD/Factur-X) — by BT numbers, validates it with the validation service and optionally generates a readable view.
- [`solve`](action_step/solve.md) — Solves a saved optimization model and returns the best assignment found as rows (ADR 0147/0148).
- [`js_transform`](action_step/js_transform.md) — Runs a saved JavaScript calculation in a sandbox and stores the result and status under `resultKey`.
- [`wasm_transform`](action_step/wasm_transform.md) — Applies a skill-provided, sandboxed WASM transform to `${vars.sourceKey}`.
- [`remote_call`](action_step/remote_call.md) — Delegates to a skill-provided out-of-process step (its own service).
- [`load_resource`](action_step/load_resource.md) — Stores `{ base64, mimeType, filename }` of an app resource under `${vars.resultKey}`.
- [`ocr_extract`](action_step/ocr_extract.md) — Extracts plain text from a document (images via OCR, digital PDFs via the text layer).
- [`ai_vision_extract`](action_step/ai_vision_extract.md) — Extracts structured fields directly from a (scanned) document using the vision model.

## Report blocks

- [`heading`](report_block/heading.md) — A section heading in three size levels.
- [`text`](report_block/text.md) — A paragraph of running text with font and alignment options.
- [`keyValue`](report_block/keyValue.md) — A two-column list of label and value (document header).
- [`list`](report_block/list.md) — A bulleted or numbered list.
- [`table`](report_block/table.md) — A data-driven table from a data source or from action variables.
- [`chart`](report_block/chart.md) — A bar, line or pie chart (rendered as SVG).
- [`kpi`](report_block/kpi.md) — A single, highlighted metric with a label.
- [`image`](report_block/image.md) — An image (logo, graphic) as PNG or JPEG — from a URL, an own resource or a data URL.
- [`qrcode`](report_block/qrcode.md) — A QR code from a (token-capable) value.
- [`callout`](report_block/callout.md) — A note or total box with a colored background.
- [`divider`](report_block/divider.md) — A horizontal dividing line for visual structure.
- [`spacer`](report_block/spacer.md) — A vertical gap of fixed height.
- [`signature`](report_block/signature.md) — A signature line with a label (contracts/forms).
- [`columns`](report_block/columns.md) — A multi-column layout — one list of blocks per column, side by side.
- [`watermark`](report_block/watermark.md) — A diagonal watermark across the whole page (e.g. “DRAFT”).
- [`pageBreak`](report_block/pageBreak.md) — Forces a switch to a new page at this point.

## Workflow steps

- [`invoke_action`](workflow_step/invoke_action.md) — Runs an action of a (target) app; its result vars optionally under `${vars.resultKey}`.
- [`invoke_workflow`](workflow_step/invoke_workflow.md) — Starts another workflow and waits for it to finish.
- [`condition`](workflow_step/condition.md) — Compares two token-resolved values and branches via true/false.
- [`switch`](workflow_step/switch.md) — Multi-way branching based on a token-resolved value (N named outputs).
- [`set_variable`](workflow_step/set_variable.md) — Sets a run variable `${vars.key}` — from a token-resolved text or, with a single placeholder, from a whole record or a list.
- [`delay`](workflow_step/delay.md) — Pauses the run for a number of milliseconds (up to 300 s).
- [`approval`](workflow_step/approval.md) — Pauses the run for a human decision; branches approved/rejected.
- [`user_interaction`](workflow_step/user_interaction.md) — Pauses for a real data interaction: editable grid, then approve/reject.
- [`for_each`](workflow_step/for_each.md) — Runs a target action for each row of `${vars.sourceKey}` (sequentially).
- [`parallel`](workflow_step/parallel.md) — Runs several action branches concurrently and waits for all of them (join).
- [`stop`](workflow_step/stop.md) — Ends the run at this point (terminal marker).
- [`emit_event`](workflow_step/emit_event.md) — Emits a domain event on the workflow bus (explicit chaining).
- [`query`](workflow_step/query.md) — SELECT against a (target) app; rows → `${vars.resultKey}`.
- [`transform`](workflow_step/transform.md) — Declaratively reshapes a row array from `${vars.sourceKey}` → `${vars.resultKey}`.
- [`aggregate`](workflow_step/aggregate.md) — Computes metrics over `${vars.sourceKey}` (optionally `groupBy`) → `${vars.resultKey}`.
- [`validate`](workflow_step/validate.md) — Checks rows from `${vars.sourceKey}` against declarative rules → `${vars.resultKey}`.
- [`upsert_record`](workflow_step/upsert_record.md) — Writes a record to the record store of a (target) app (patch merge).
- [`delete_record`](workflow_step/delete_record.md) — Removes a record from the record store of a (target) app.
- [`db_transfer`](workflow_step/db_transfer.md) — Transfers a table or query of an external database into a table of the (target) app — all rows in one step.
- [`notify`](workflow_step/notify.md) — Persists a notification under a target app and pushes it via SSE.
- [`http_request`](workflow_step/http_request.md) — Outgoing HTTP call (token-resolved, SSRF-protected); response → `${vars.resultKey}`.
- [`connector_call`](workflow_step/connector_call.md) — Calls a named **operation** of an HTTP connector (e.g. “Create issue” for Jira, “Read events” for Microsoft Graph); the result — rows or response — lands under `${vars.resultKey}`.
- [`send_email`](workflow_step/send_email.md) — Sends an email (env-gated SMTP transport; all fields token-resolved) — with attachments if desired.
- [`render_report`](workflow_step/render_report.md) — Renders a report template of a (target) app to a PDF under `${vars.resultKey}`.
- [`log`](workflow_step/log.md) — Writes a token-resolved message to the step log (diagnostics).
- [`set_subject`](workflow_step/set_subject.md) — Binds the run to a record — “Quote A-17”.
- [`ai_completion`](workflow_step/ai_completion.md) — A single LLM call; the response lands in `${vars.resultKey}`.
- [`ai_condition`](workflow_step/ai_condition.md) — An LLM makes a yes/no decision and branches via true/false.
- [`council`](workflow_step/council.md) — Several AI roles deliberate on the same question; the step branches on their agreement (consensus/dissent).
- [`agent`](workflow_step/agent.md) — An agent of Core works on a task — with its tools, sub-agents, and approvals; the step then branches on whether anything is waiting for approval.
- [`ai_classify`](workflow_step/ai_classify.md) — Assigns a category to each row from `${vars.sourceKey}` → `${vars.resultKey}`.
- [`ai_extract`](workflow_step/ai_extract.md) — Pulls structured fields from free text per row → `${vars.resultKey}`.
- [`ai_summarize`](workflow_step/ai_summarize.md) — Summarizes all rows from `${vars.sourceKey}` into one text → `${vars.resultKey}`.
- [`load_resource`](workflow_step/load_resource.md) — Stores `{ base64, mimeType, filename }` of a resource of a (target) app under `${vars.resultKey}`.
- [`e_invoice`](workflow_step/e_invoice.md) — Creates an e-invoice (XRechnung CII/UBL, CII EN 16931 or ZUGFeRD as PDF/A-3) from invoice data using the BT numbers of EN 16931, and validates it with the validation service.
- [`e_invoice_read`](workflow_step/e_invoice_read.md) — Reads an incoming e-invoice — XRechnung/EN 16931 as XML (CII or UBL) or a PDF with an embedded invoice (ZUGFeRD/Factur-X) — by BT numbers, validates it with the validation service and optionally generates a readable view.
- [`save_resource`](workflow_step/save_resource.md) — Stores a file from `${vars.sourceKey}` permanently as a resource of a (target) app.
- [`remote_call`](workflow_step/remote_call.md) — Delegates to a skill-provided service in a **separate process** (permission `net:plugin:<host>`).
- [`solve`](workflow_step/solve.md) — Solves a saved optimization model and returns the best assignment found as rows (ADR 0147/0148).
- [`js_transform`](workflow_step/js_transform.md) — Runs a **stored** calculation rule of an app in the QuickJS sandbox (ADR 0068).
- [`parse_file`](workflow_step/parse_file.md) — Reads a file into **rows** under `${vars.resultKey}` via the parser registry — without writing.
- [`html_extract`](workflow_step/html_extract.md) — Reads an HTML page into **rows** using selectors — declarative, no browser.
- [`ocr_extract`](workflow_step/ocr_extract.md) — Extracts plain text from a document of a (target) app (OCR / PDF text layer).
- [`ai_vision_extract`](workflow_step/ai_vision_extract.md) — Extracts structured fields directly from a (scanned) document of a (target) app.

## Design guides

- [`seiten-anatomie`](design/seiten-anatomie.md) — Page types instead of one recipe: every page follows the pattern of its task — and six rules for all: page header with a primary action, tiles only with a destination, one main list, master data with a dialog, no page made of links, fill or scroll.
- [`element-wahl`](design/element-wahl.md) — Which building block for which purpose — for each block when to use it and when not (page header, tile, metric group, tabs, detail card, timeline, status, progress) and which chart type fits which question.
- [`feinschliff`](design/feinschliff.md) — The checklist before wrapping up: readable select values, status as a badge, formats, empty texts, at most seven columns, no delete rows, one main action, tiles with a target, charts without fixed colors, structured forms, menu icons and a theme with a style — one example per item.
- [`sprache-und-microcopy`](design/sprache-und-microcopy.md) — Titles name the result, labels are short and in the users' language, empty states give the next step — and nowhere is there placeholder text.
- [`theme-und-farbe`](design/theme-und-farbe.md) — Choose a preset by domain, use the accent color as a signal rather than decoration — and everything must stay readable in dark mode.
- [`aufgaben-im-workflow`](design/aufgaben-im-workflow.md) — When a person is supposed to review, fill in or approve something in a flow: the step defines what they see and return, a page presents it, “My tasks” shows what is waiting.
- [`fachregeln`](design/fachregeln.md) — What must always hold belongs in the data model — conditional required fields, checks across several fields, status chains, logs that cannot be changed. The database enforces it on every path.
- [`zeilenrechte`](design/zeilenrechte.md) — “Each journeyman sees only their own times”: a rule on the data model that the database enforces on every path — page, search, selection list, history and even hand-written SQL.
- [`agenten-im-blick`](design/agenten-im-blick.md) — What the Core agents did, how often a human had to step in and what it costs: two data sources deliver runs and metrics as rows that any element shows — KPI, chart, table, timeline.

## Trade guides

- [`lebensmittel`](branche/lebensmittel.md) — Village shop, farm shop, bakery counter: best-before date vs. use-by date, the 14 main allergens, HACCP logs that are never overwritten, and ordering in case sizes.
- [`handwerk`](branche/handwerk.md) — Roofers, painters, electricians: labor share under § 35a EStG on the invoice, time-and-materials vs. fixed-price work with a signed-off timesheet, site measurement as the basis of quantities.
- [`planungsbuero`](branche/planungsbuero.md) — Architecture and engineering offices: HOAI service phases with their shares, plans with an index instead of overwriting, progress payment invoices based on services rendered.

## How-to guides

- [`abfrage-trigger`](anleitung/abfrage-trigger.md) — Start a workflow as soon as something new happens in another application (Jira, Microsoft 365, a shop) — without a public address: Morfira polls on a schedule.
- [`konnektor-vorlagen`](anleitung/konnektor-vorlagen.md) — Create a ready-made connection to Jira Cloud or Microsoft Graph (mail, calendar) from a template — or pass on your own REST API as a template file.
- [`agenten-anbinden`](anleitung/agenten-anbinden.md) — Connect an AI agent (Claude, Claude Code, ChatGPT, Copilot Studio) to Morfira — via sign-in (OAuth) or token, with the permissions of your own person.
