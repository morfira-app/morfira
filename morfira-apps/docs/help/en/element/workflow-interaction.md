# User interaction (`workflow-interaction`)

> Renders the editable interaction page of a `user_interaction` workflow step.

## Overview

The page of a task (`user_interaction` step): shows the fields that the step defines — view, change, fill in, upload files, edit grids —, saves drafts in between and approves or returns. The result travels back into the run as `vars[outputKey]`. A step without fields appears as a grid as before. Besides that, any elements may sit on the page: they read the task via a `workflow-task` data source, and input elements supply field values via `fieldRefs`.

## Requirements & limits

- The element expects the run via the URL parameter `runId` — the jump typically comes from `workflow-status` (have `interactionPageSlug` point to this page there).
- The assignment is enforced on the server — uninvolved people do not see the case.
- The server also checks the inputs: read-only columns keep the values from the run, rows are only added or dropped if the step allows it, and every editable cell must meet its rules (required, number, limits, select values, pattern). What it objects to, the element marks at the cell.
- Only the fields of the step are delivered, never the other variables of the run. A file is only available for download as long as the task shows it.
- `fieldRefs` takes the value from the named element only on submit; the field then does not appear again in the form. It is checked on the server like any input.
- Below the form a field for the justification; if the step requires it (`requireComment`), the server enforces it. It appears in the log of the run and — with `commentKey` — in a variable.
- A group task is taken over by whoever clicks “Take over” or saves a draft first; after that only they work on it, the others see “Being worked on by …”. “Release” frees it again. A due date (`dueHours` on the step) appears above the form, in red once it has passed.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Empty = name of the workflow. (Group: Content) |
| Empty text | `config.emptyText` | Text/token | – | – | Shown when there are no rows. (Group: Content) |
| Fields from other elements | `config.fieldRefs` | JSON | – | – | For tasks with fields: for each field, the element on this page whose value is entered — e.g. {"rabatt": "rabatt_eingabe"}. The field then does not appear again in the form; the server checks the value like any other input. (Group: Data) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Confirm before rejecting | `config.confirm` | Yes/No | – | `true` | Show a follow-up question before rejecting/returning. (Group: Behavior) |

## Examples

### Example 1: Interaction page

```json
{ "type": "workflow-interaction", "config": { "confirm": true } }
```

### Example 2: Discount from a separate input field

```jsonc
// Element “rabatt_eingabe” (number-input) sits freely on the page
{ "type": "workflow-interaction", "config": { "fieldRefs": { "rabatt": "rabatt_eingabe" } } }
```

### Example 3: Customer of the task in a detail card

```jsonc
// Data source of the card: { "type": "workflow-task" } — one row with all fields
// Text next to it: ${page.elements.aufgabe.value.kunde}
```

## Related elements

- workflow-status – jump to here
- approval-inbox – approval only
