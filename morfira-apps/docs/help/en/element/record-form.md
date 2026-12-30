# Record form (`record-form`)

> Creates or edits app records (record store CRUD).

## Overview

The CRUD form for the app record store. The fields come from the data model of the collection (or the `fields` override). **Editing instead of creating:** if the element's `record` data source returns a record (first row with `record_key`), the form is prefilled and updates it on submit — otherwise the form creates a new one.

## Requirements & limits

- `collection` is the normal case; alternatively, submitting without a collection runs via `submitActionId` (field values + page params as action params).
- Edit mode depends on the data source (tab “Data”), not on a config field — e.g. `{ "type": "record", "collection": "kontakte", "filters": { "record_key": "${params.record_key}" } }`.
- `prefillFromParams` prefills only the field **values** from the URL query — without a data source, it stays creating.
- The same applies in a **dialog**: the data source is resolved already at page load (a dialog with `openIfParam: "record_key"` opens with the record), and with `prefillFromDialog` the form edits the clicked row — its `record_key` travels along (ADR 0272).
- Fields with an **automatic value** (data model: “Assign automatically”, e.g. a running invoice number) do not appear when creating — the database assigns the value; when editing, they are shown like any other field.
- Defaults when creating (`fields[].defaultValue`) calculate with dates and know the signed-in person: `"${sys.TODAY+14}"` = in 14 days, `"${user.RECORD}"` = the person's own record in the app's people collection (app setting “People of the app” or `set_app_persons`). Never build an invisible element as a value holder. An element with a data source reports **rows**: `${page.elements.x.value}` is the whole first row, a column is `${page.elements.x.value.<spalte>}` (ADR 0393, 0395).
- **Layout (ADR 0485):** Without `layout`, in the current look (look generation 2), short fields sit two per row by themselves as soon as the form is wide enough — measured by the form, not the screen; text areas, JSON, multiple selection, note/address/designation, and labels longer than 28 characters take the full row (`fields[].fullWidth` decides explicitly). `layout: "auto"` turns this on in every look, `"column"` keeps a single column, `"grid"` with `gridCols` gives a fixed grid that stays as built (only `fullWidth` applies there). The Tab key follows the reading order.
- **Subheadings:** `groups: [{ "field": "strasse", "title": "Anschrift" }]` places the heading before the named field — also for fields from the data model. From about eight fields, two or three groups structure the form.
- **Unit in the field:** A number field shows its unit on the right inside the field, not in the label — from `unit` in the data model or from € or % in the label (“Net (EUR)” → field “Net” with “€”), in the current look. `fields[].suffix` sets it explicitly (in every look). Other parentheses (“Hours (target)”) stay in the label — a unit such as m² or °C belongs in the data model as `unit`.
- **Save bar:** In the current look, “Save” sits in a bar at the bottom edge of the form: on a scrolling page it sticks to the bottom edge of the screen as long as the form is in view; in a dialog, at the bottom edge of the dialog. Error messages appear in the bar, missing required fields get a red outline.
- **Short field list:** an entry in `fields` names only what should differ from the data model — `["kunde", "datum"]` is enough, and so is `{ "name": "datum", "label": "Liefertag" }`. Type, label, choice values, and the target of a relation come from the data model. When creating, the form adds required fields missing from the list at the end: without them the server would reject every save (ADR 0641). It adds nothing to forms with an action of their own (`submitActionId`) or with a data source.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Heading above the form. Leave empty if the page already has one. (Group: Content, core field) |
| Save button label | `config.submitLabel` | Text/token | – | – | (Group: Content, advanced) |
| Table | `config.collection` | Text | – | – | Name of the table in the app record store that is written to. A table of another app is prefixed with its schema (e.g. stammdaten.kunden) and needs a grant under Access → Data access: "read" to display, "write" to save and delete. (Group: Data, core field) |
| Define fields | `config.fields` | JSON | – | – | Optional. Leave empty → fields come from the table's data model. Otherwise names are enough, e.g. ["kunde","datum"]: the data model adds type, label, choice values and the target of a relation, and when creating, required fields that were left out are added at the end. An entry only names what should differ: [{"name":"…","label":"…","type":"text\|number\|boolean\|date\|datetime\|select\|multiselect\|textarea\|password","required":true,"options":["…"],"helpText":"Explanation below the field"}]. type=password ⇒ write-only secret (never prefilled). type=multiselect takes several values and sends them as a list. A selection can take its values from data instead of from "options" — either from another element on the page: "optionsSource":{"ref":"<ref-name>","valueField":"<column>","labelField":"<column>"} (the element must be visible), or from its own data source: "optionsSource":{"source":{"type":"api","_httpConnectorName":"…","endpoint":"…","method":"GET"},"valueField":"<column>","labelField":"<column>"} — it is loaded server-side and needs no element on the page. Default when creating: "defaultValue" — a value or a token template (e.g. "${sys.TODAY}" or "${page.elements.auswahl.value.record_key}"); it follows the page as long as the field has not been changed by hand. Without "defaultValue", the data model's default applies. Unit on the right in the field: "suffix":"€" (empty = none); if not set, the current look shows the data model's unit (unit, or € or % from a label such as "Net (EUR)"). Width in the two-column form: "fullWidth":true = full row, false = half row, also for a long field. (Group: Data, advanced) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element sits on a card with a title row — the same surface as the tables, charts, tiles and forms on the page. Off: no surface, as in the previous look. If the element sits in a tab, dialog or form container, that container carries the card and the element has none of its own. No effect in the previous look. (Group: Appearance) |
| Layout | `config.layout` | Selection | – | – | Automatic: short fields sit two per row as soon as the form is wide enough (measured by the form, not the screen) — text areas, notes, addresses and long labels span the full width. Column: all fields stacked. Grid: fixed number of columns from "Grid columns". If not set, the current look (look generation 2) uses Automatic, otherwise Column. Options: `auto`, `column`, `grid` (Group: Appearance, core field) |
| Grid columns | `config.gridCols` | Number | – | `2` | Number of grid columns — applies only with layout "Grid". only if `layout` = `grid` (Group: Appearance, advanced) |
| Subheadings | `config.groups` | JSON | – | – | Structures a long form: one entry per heading placed before the named field, e.g. [{"field":"strasse","title":"Address"},{"field":"preis","title":"Prices"}]. "field" is the field name (as in the data model), "title" the heading. A field that the form does not show gets no heading. The order of the fields stays that of the form. (Group: Appearance) |
| Clear after creating | `config.clearOnSuccess` | Yes/No | – | `true` | (Group: Behavior) |
| Prefill from page parameters | `config.prefillFromParams` | Yes/No | – | `false` | Without data source prefill, prefill the fields from the URL query (${params.<feldname>}) — for edit flows via a table row action (navigate). (Group: Behavior, advanced) |
| Allow delete | `config.allowDelete` | Yes/No | – | `false` | (Group: Behavior, advanced) |
| Prefill from the clicked row | `config.prefillFromDialog` | Yes/No | – | `false` | In a dialog: fills the fields from the row that the opening row action passes along as payload — including nested dict/list values (in the json field), unlike params. (Group: Behavior, advanced) |
| Reload afterwards | `config.reloadRefs` | Text | – | – | Comma-separated element references that are reloaded after saving. (Group: Output, core field) |
| Then send event | `config.successEvent` | Text | – | – | Event after a successful save or delete. If the form is in a dialog, it closes the dialog when the name here matches the dialog's "Close on event". (Group: Output) |
| Save via action | `config.submitActionId` | Number | – | – | Optional: ID of an action that runs on submit with the field values (+ page params) as params — e.g. an http_request to an external API. Usable without a table. (Group: Output, advanced) |
| Fixed parameters | `config.submitParams` | JSON | – | – | Optional: {"key":"value"} pairs that are sent to the submit action in addition to the field values (token-resolved, e.g. "${params.x}"). They are merged last and override a form field of the same name — for pinned values such as the fragment instance parameter resource. (Group: Output, advanced) |
| Send fields as a single parameter | `config.submitAsBody` | Text | – | – | Optional: param name. All field values go to the submit action as a single JSON string under this param (instead of each field individually) — for a generic action with bodyJson {"$fromJson":"${params.<name>}"}. Used by the reusable CRUD fragment. (Group: Output, advanced) |
| Success message | `config.successMessage` | Text/token | – | – | (Group: Output, advanced) |
| Show result | `config.showResult` | Yes/No | – | – | Shows the result of the action after submitting. Without a field specified, all return values appear as JSON. (Group: Output) |
| Field in the result | `config.resultField` | Text | – | – | Dot path into the return value, e.g. result.body.key — shows exactly this value instead of the whole response. (Group: Output, advanced) |
| Result label | `config.resultLabel` | Text/token | – | – | Text above the displayed result, e.g. "Your access key". (Group: Output, advanced) |

## Examples

### Example 1: Create a contact

```json
{ "type": "record-form", "config": { "collection": "kontakte", "successMessage": "Saved.", "reloadRefs": "kontaktliste" } }
```

### Example 2: Customer master data with subheadings

```json
{ "type": "record-form", "config": { "collection": "kunden", "title": "Customer", "groups": [ { "field": "strasse", "title": "Address" }, { "field": "telefon", "title": "Contact" } ], "reloadRefs": "kundenliste" } }
```

The fields come from the data model; short ones sit two per row, the address spans the full width.

### Example 3: Edit a contact (data source in the tab “Data”)

```json
{ "type": "record", "collection": "kontakte", "filters": { "record_key": "${params.record_key}" } }
```

The element then switches automatically to “Update” (and offers deleting with `allowDelete`).

## Tips & pitfalls

- `reloadRefs` (comma-separated reference names) reloads, for example, the overview table after saving.
- `successEvent` sends an event after successful saving or deleting — if it holds the `closeEvent` of the surrounding `dialog`, the dialog closes (ADR 0304).
- Field type `password` is write-only — the value is never prefilled, and an empty field is **not sent** (leave empty = unchanged). In the submit action, therefore write `"api_key": {"$ifSet": "${params.api_key}"}`, not `"${params.api_key}"`: as plain text, the placeholder would remain and travel to the target as a value.

## Related elements

- table – list/overview
- record-history – change history
- search – find records
