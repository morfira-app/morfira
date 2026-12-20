# Button (`button`)

> A button that navigates, reloads data, sends an event, or triggers an action.

## Overview

Interactive element. `action.type` determines the behavior: `navigate` (with `url`), `reload_data`, `emit_event` (with `eventName`), or `run_action` (with `actionId` + optional `params`). An optional `confirm` configuration shows a follow-up question before execution. With `run_action`, result variables of the action can flow back into page elements via `resultMappings`.

## Requirements & limits

- `label` and `action` are required; depending on `action.type`, the matching field is required as well (`url`, `eventName`, or `actionId`).
- `${row.<feld>}` tokens are **not** available here — they exist only in row actions of a table; buttons use `${params.…}`/`${page.elements.<ref>.…}`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | The text on the button. It should name the deed ("Approve"), not the form. (Group: Content, core field) |
| Style | `config.variant` | Selection | – | `primary` | Options: `primary`, `secondary`, `danger`, `ghost` (Group: Appearance) |
| Size | `config.size` | Selection | – | `md` | How big the button is. "Extra large" is at least 64 pixels high and meant for operation with a finger or with gloves, for example on a tablet at the construction site. Options: `sm`, `md`, `lg`, `xl` (Group: Appearance) |
| Full width | `config.fullWidth` | Yes/No | – | `false` | The button fills the width of its place in the grid. Together with "Extra large" it becomes a target that is easy to hit even in passing. (Group: Appearance) |
| On click | `config.action.type` | Selection | – | `navigate` | What happens on click — the fields below depend on it. Options: `navigate`, `reload_data`, `emit_event`, `run_action` (Group: Behavior, core field) |
| Target address | `config.action.url` | Text/token | – | – | e.g. /app/seite only if `action.type` = `navigate` (Group: Behavior) |
| Reload these elements | `config.action.targetRefs` | Text | – | – | Names of the elements to reload — several separated by commas. Empty reloads every data source of the page. only if `action.type` = `reload_data` (Group: Behavior) |
| Action | `config.action.actionId` | Number | – | – | ID of the action to run only if `action.type` = `run_action` (Group: Behavior, core field) |
| Apply result to elements | `config.action.resultMappings` | JSON | – | – | Object result variable → element ref: after a successful run, writes the action's result variables (step resultKeys) into page elements; dependent data sources reload. only if `action.type` = `run_action` (Group: Behavior) |
| Event name | `config.action.eventName` | Text | – | – | only if `action.type` = `emit_event` (Group: Behavior) |
| Values for the action | `config.action.params` | JSON | – | – | Object of name → value that is passed to the action as parameters. Tokens are resolved, e.g. {"kunde": "${page.elements.auswahl.value}"}. (Group: Behavior, advanced) |
| Payload from element | `config.payloadRef` | Text | – | – | Name of an element on the same page. Its value travels with the event — a dialog with "Prefill from dialog" is filled from it. only if `action.type` = `emit_event` (Group: Behavior, advanced) |
| Confirmation title | `config.confirm.title` | Text | – | – | (Group: Behavior, advanced) |
| Confirmation text | `config.confirm.text` | Text | – | – | (Group: Behavior, advanced) |
| Disabled | `config.disabled` | Yes/No | – | `false` | (Group: Behavior, advanced) |
| Reload afterwards | `config.reloadRefs` | Text | – | – | After a successful run, reload these elements — names separated by commas. Empty reloads nothing. only if `action.type` = `run_action` (Group: Output) |
| Clear afterwards | `config.clearRefs` | Text | – | – | After a successful run, clear these input fields — names separated by commas. Otherwise the text stays, and a second click sends it again. only if `action.type` = `run_action` (Group: Output) |
| Focus afterwards on | `config.focusRef` | Text | – | – | After a successful run, the cursor goes to this element — name of an element on the same page, usually the first input field. This lets you enter one item after another without reaching for the mouse. Runs last, so after "Clear afterwards". only if `action.type` = `run_action` (Group: Output) |
| Open afterwards | `config.successUrl` | Text/token | – | – | Target after a successful run. ${result.<variable>.<pfad>} reads from the workflow's result (e.g. the ID of what was just created), other tokens from the page. If a part is missing, no jump happens. only if `action.type` = `run_action` (Group: Output) |

## Examples

### Example 1: To the detail page

```json
{ "type": "button", "config": { "label": "Open", "action": { "type": "navigate", "url": "/${app.APP_SLUG}/detail?id=${params.id}" } } }
```

### Example 2: Action with confirmation

```json
{ "type": "button", "config": { "label": "Archive", "variant": "danger", "action": { "type": "run_action", "actionId": 7, "params": { "id": "${params.id}" } }, "confirm": { "title": "Archive?", "text": "The item will be archived." } } }
```

### Example 3: Write the result back into the page

The action creates a record and sets the variable `NEW_ID` via the step `resultKey`; after the run, the value lands in the element `detail` (e.g. as a parameter of a detail data source — it reloads automatically):

```json
{ "type": "button", "config": { "label": "Create", "action": { "type": "run_action", "actionId": 12, "resultMappings": { "NEW_ID": "detail" } } } }
```

## Tips & pitfalls

- For dangerous actions (delete), set `confirm` and choose `variant: "danger"`.
- With `emit_event`, other building blocks react through the event bus (e.g. workflow triggers or UI rules).
- `resultMappings` applies only on success; the result variable must be set in the action via `resultKey`. The value is then available as `${page.elements.<ref>.value}`. Input fields (text, number, select, date) **display** the received value — so a “Load data” button fills a form that you check and then save with a second button. The key may be a path: `{ "buch.body.items.0.volumeInfo.title": "titel" }`.
- Serial capture: `clearRefs` clears after saving only what changes per record (do not list fields that stay the same), and `focusRef` puts the cursor back in the first field — e.g. `"clearRefs": "isbn_scan,titel_scan", "focusRef": "isbn_scan"`. Both only after success; the focus comes after the clearing. When the page opens, a UI rule `page_load` → `{ "type": "focus", "targetRef": "isbn_scan" }` puts the cursor there.

## Related elements

- link – simple link
- form – collect inputs
