# My tasks (`task-list`)

> The approvals and tasks waiting for the viewer — across all workflows of the app, with a jump to the page of the step.

## Overview

Lists waiting `approval` and `user_interaction` steps that are assigned to the viewer: to them, to one of their groups or to a role of the app with the same name — plus steps without an assignment. A click opens the page of the step (`pageSlug` on the step, otherwise `pageSlug` or `approvalPageSlug` of the element) with `?runId=`. For each entry, the log of the run can be expanded: log lines of the steps, decisions with justification, changed records.

## Requirements & limits

- Without `workflowIds`, the list shows all workflows that the app includes (via `workflow-trigger`, `workflow-status` or this list). With `workflowIds`, it includes these workflows itself — also those that an event or a schedule starts.
- Visible from RBAC role `viewer`; editing happens on the target page.
- The log never shows raw outputs or variables of a run — only the admin sees those in monitoring.
- Per entry: record of the run (if bound), due date (red if overdue) and who is currently working on a group task.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Empty = "My tasks". (Group: Content) |
| Empty text | `config.emptyText` | Text/token | – | – | Shown when nothing is waiting for you. (Group: Content, advanced) |
| Workflows | `config.workflowIds` | JSON | – | – | Identifiers of the workflows whose tasks appear — e.g. [12, 15]. Empty = all workflows this app includes. (Group: Data) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Max. entries | `config.maxEntries` | Number | – | `20` | (Group: Order) |
| Page for tasks | `config.pageSlug` | Text | – | – | Page with the "User interaction" element, if the step does not name one itself. Opened with ?runId=. (Group: Behavior) |
| Page for approvals | `config.approvalPageSlug` | Text | – | – | Page with the approval inbox for approvals whose step does not name a page. Empty = the entry shows the approval without a jump. (Group: Behavior) |
| Log per task | `config.showProtocol` | Yes/No | – | `true` | Expandable under each task: what the run has done so far. (Group: Behavior) |
| Refresh automatically | `config.autoRefresh` | Yes/No | – | `true` | Reload every 30 s — new tasks appear without reloading the page. (Group: Behavior) |

## Examples

### Example 1: Foreman's start page

```json
{ "type": "task-list", "config": { "title": "My tasks", "pageSlug": "aufgabe", "approvalPageSlug": "freigaben" } }
```

## Related elements

- workflow-interaction – page of a task
- approval-inbox – decide approvals
- workflow-status – all runs of a workflow
