# Approval inbox (`approval-inbox`)

> Shows open approvals (approval steps) and allows approving/rejecting.

## Overview

The inbox for the workflow `approval` step: authorized people see their open decisions and approve or reject — the run continues accordingly. `confirm` (on by default) asks for confirmation before the decision.

## Requirements & limits

- Shows the waiting approvals of the app: visible from RBAC role `viewer`, the decision itself requires `editor`.
- Only `approval` wait points, and of those only the ones the viewer may decide on: without `assignTo` all, otherwise only those assigned to them, to one of their groups or to a role of the app. Interactions (`user_interaction`) do not appear here — they need their page with the element `workflow-interaction`.
- One field per approval for the justification; if the step requires it (`requireComment`), the server enforces it.
- Ready to use without its own data source/configuration — the element pulls its entries itself.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | (Group: Content) |
| Empty text | `config.emptyText` | Text/token | – | – | (Group: Content, advanced) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2) the element sits on a card with a title row — the same surface as tables, charts, tiles and forms on the page. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Max. entries | `config.maxEntries` | Number | – | `10` | (Group: Order) |
| Confirm before deciding | `config.confirm` | Yes/No | – | `true` | (Group: Behavior) |

## Examples

### Example 1: My approvals

```json
{ "type": "approval-inbox", "config": { "title": "My approvals", "maxEntries": 10 } }
```

## Related elements

- workflow-status – run status
- workflow-interaction – data entry
