# Workflow status (`workflow-status`)

> A run × step matrix of a workflow with a jump to the interaction page.

## Overview

Shows one workflow run per row and one (selected) step per column with a colored status. `workflowSource` bundles workflow, step selection and interaction page: `{ workflowId, steps?, interactionPageSlug? }`. If a run is waiting at a step that is assigned to the current user, the cell becomes a jump (`?runId=…`). A decided wait point shows the **decision** instead of “Done” — “Released”, “Returned” (task), “Rejected” (approval) or “Overdue” — and a successfully finished run carries its most recent decision as the result.

## Requirements & limits

- Configuration via `workflowSource` (a top-level `workflowId` is only read as a legacy fallback).
- `autoRefresh` reloads every 15 s — enable only for pages with running/waiting runs.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | (Group: Content) |
| Workflow & steps | `config.workflowSource` | workflow-source | – | – | Choose the workflow, define the steps to show and the interaction page. (Group: Data) |
| Only runs for record: table | `config.subjectCollection` | Text | – | – | Shows only runs bound to a record of this table — together with the key. (Group: Data, advanced) |
| Only runs for record: key | `config.subjectKey` | Text/token | – | – | Key, e.g. ${params.id} — on a record page, the runs of that record. (Group: Data, advanced) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Max. runs | `config.maxEntries` | Number | – | `10` | (Group: Order) |
| Refresh automatically | `config.autoRefresh` | Yes/No | – | `false` | Reload every 15 s (for waiting/running runs). (Group: Behavior) |
| Log per run | `config.showProtocol` | Yes/No | – | `true` | Expandable per run: the log lines of the steps, decisions with reasons and the changed records. (Group: Behavior) |

## Examples

### Example 1: Run overview with jump

```json
{ "type": "workflow-status", "config": { "workflowSource": { "workflowId": 5, "steps": ["Prüfung", "Freigabe"], "interactionPageSlug": "freigabe" }, "autoRefresh": true } }
```

## Related elements

- workflow-trigger – start
- approval-inbox – approvals
- workflow-interaction – interaction
