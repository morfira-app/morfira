# Start workflow (`workflow-trigger`)

> A button/form that triggers a workflow with optional start variables.

## Overview

Starts the workflow `workflowId` manually. `payloadFields` shows input fields whose values travel into the run as start `vars`; `pollStatus` follows the run status after the start.

## Requirements & limits

- `payloadFields` entries are `{ key, label, placeholder?, defaultValue? }` — the `key` becomes `${vars.<key>}` in the workflow. A `defaultValue` with a token shows the field resolved and follows the page (e.g. the selected row); as long as a token has no value, the field stays empty.
- Only the `defaultValue` of a field may carry `${…}` tokens (e.g. `${page.elements.kunde.value}` or `${flow.SCHRITT}`): it is resolved against the page context **in the browser at start** — the workflow then continues with the frozen values. Typed values and URL parameters travel as text: a typed `${…}` stays literal (ADR 0185).
- `defaultValue` prefills a field as long as nothing has been typed; if it contains a token, it is resolved only at start (the token stays visible in the input field). Whoever edits the field replaces the template with their text.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Heading above the trigger. (Group: Content, core field) |
| Description | `config.description` | Text/token | – | – | (Group: Content) |
| Button label | `config.buttonLabel` | Text/token | – | – | Text on the button that starts the workflow. (Group: Content, core field) |
| Workflow | `config.workflowId` | Number | – | – | ID of the workflow to start. Required. (Group: Data, core field) |
| Input fields | `config.payloadFields` | JSON | – | – | Array: [{"key":"MONAT","label":"Monat","placeholder":"2026-05","defaultValue":"${page.elements.monat.value}"}]. Values travel as variables; tokens are resolved at start. (Group: Data, advanced) |
| Record: table | `config.subjectCollection` | Text | – | – | Binds the run to a record of this app — table (e.g. angebote). Together with the key. (Group: Data, advanced) |
| Record: key | `config.subjectKey` | Text/token | – | – | Key of the record, e.g. ${params.id} or ${page.elements.tabelle.value.record_key}. Resolved at start. (Group: Data, advanced) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Confirm before running | `config.confirm` | Yes/No | – | `true` | (Group: Behavior) |
| Track status | `config.pollStatus` | Yes/No | – | `false` | Query the run status every 2s after start (max. 60s). (Group: Behavior) |
| Confirmation text | `config.confirmText` | Text/token | – | – | only if `confirm` = `true` (Group: Behavior, advanced) |

## Examples

### Example 1: Month-end close with input

```json
{ "type": "workflow-trigger", "config": { "workflowId": 5, "label": "Month-end close", "buttonLabel": "Start", "payloadFields": [ { "key": "MONAT", "label": "Month", "placeholder": "2026-07" } ], "pollStatus": true } }
```

### Example 2: Page value as start variable (token prefill)

The workflow receives `${vars.KUNDE}` with the current value of the selection element `kunde` — resolved at start:

```json
{ "type": "workflow-trigger", "config": { "workflowId": 8, "label": "Create quote", "payloadFields": [ { "key": "KUNDE", "label": "Customer", "defaultValue": "${page.elements.kunde.value}" } ] } }
```

## Related elements

- workflow-status – status
- button – generic action
