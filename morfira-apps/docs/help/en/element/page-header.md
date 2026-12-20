# Page header (`page-header`)

> The head of a page: title, a one-sentence purpose, and up to two buttons on the right — the main action emphasized, a second one understated.

## Overview

Sits at the top of the page and says where you are and what to do here. `title` is the heading (empty: the page name, as in the menu), `description` a one-sentence purpose below it. `primaryAction` is the button in the app's accent color, `secondaryAction` an understated one beside it; each action opens a page (`navigate` with `url`), sends an event (`emit_event` with `eventName` — a dialog with this open event opens), or runs a flow (`run_action` with `actionId`, then optionally `reloadRefs`). The height comes from the content, not from grid rows: the grid measures the header's row at runtime, no empty space is left below it and nothing is cut off. Title and placement are the same as for the page title that the platform sets above a page without a header in the current look — if a page header is at the top, it does not set one.

## Requirements & limits

- A page header belongs at the start of the page: `layout_page` always puts it in the `page-header` section at the very top, even if it was named in another section or forgotten. It only counts as the header if it is at the top left and carries no visibility rule — otherwise the platform additionally sets the page title.
- A button appears only with `label`. If its target (`url`, `eventName`, or `actionId`) is missing, it is shown disabled.
- If the page header is to create new entries of a table on the same page, it sends the table's open event (`options.editing.addRow.openEvent` of the table) via `emit_event` — the entry opens as with the “New row” button, and that button can be removed from the table (`showButton: false`). Otherwise it opens a dialog with a form via `emit_event` (the dialog's open event) or navigates to an entry page via `navigate`.
- On a tablet, the buttons wrap below the title instead of covering it; there they are at least 44 px tall.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | The heading of the page — the same place and size as the page title the platform otherwise sets. Empty: the page's name (as in the menu). Tokens allowed, e.g. ${params.projekt}. (Group: Content, core field) |
| Purpose | `config.description` | Text/token | – | – | One sentence below the title: what the page is for or what is to be done here. Empty: title only. (Group: Content, core field) |
| Primary action | `config.primaryAction.label` | Text/token | – | – | The text of the highlighted button on the right of the header, in the app's accent color. It names the deed ("Log time"). Empty: no button. (Group: Behavior, core field) |
| On click | `config.primaryAction.type` | Selection | – | `navigate` | What the button does: open a page or address, send an event on the page (e.g. opens a dialog with this open event) or run a workflow. Options: `navigate`, `emit_event`, `run_action` (Group: Behavior) |
| Target address | `config.primaryAction.url` | Text/token | – | – | e.g. /app/seite or ?dialog=neu only if `primaryAction.type` = `navigate` (Group: Behavior) |
| Event name | `config.primaryAction.eventName` | Text | – | – | Name of the event. A dialog whose open event has this name opens. only if `primaryAction.type` = `emit_event` (Group: Behavior) |
| Action | `config.primaryAction.actionId` | Number | – | – | ID of the action to run. only if `primaryAction.type` = `run_action` (Group: Behavior) |
| Secondary action | `config.secondaryAction.label` | Text/token | – | – | The text of a second, subdued button to the left of the primary action. Empty: no second button. (Group: Behavior) |
| On click | `config.secondaryAction.type` | Selection | – | `navigate` | What the second button does — as for the primary action. Options: `navigate`, `emit_event`, `run_action` (Group: Behavior) |
| Target address | `config.secondaryAction.url` | Text/token | – | – | e.g. /app/seite only if `secondaryAction.type` = `navigate` (Group: Behavior) |
| Event name | `config.secondaryAction.eventName` | Text | – | – | only if `secondaryAction.type` = `emit_event` (Group: Behavior) |
| Action | `config.secondaryAction.actionId` | Number | – | – | ID of the action to run. only if `secondaryAction.type` = `run_action` (Group: Behavior) |
| Primary action: reload afterwards | `config.primaryAction.reloadRefs` | Text | – | – | After the primary action has run successfully, reload these elements — names separated by commas. Empty reloads nothing. only if `primaryAction.type` = `run_action` (Group: Output) |
| Secondary action: reload afterwards | `config.secondaryAction.reloadRefs` | Text | – | – | As for the primary action, for the second button. only if `secondaryAction.type` = `run_action` (Group: Output) |

## Examples

### Example 1: Start page with main and secondary action

```json
{ "type": "page-header", "config": { "title": "Week start", "description": "Your projects, the deadlines of the next 14 days, and what has been left undone.", "primaryAction": { "label": "Log time", "type": "navigate", "url": "/${app.APP_SLUG}/zeiterfassung" }, "secondaryAction": { "label": "Create appointment", "type": "emit_event", "eventName": "termin_neu" } } }
```

### Example 2: Purpose only — the title comes from the page name

```json
{ "type": "page-header", "config": { "description": "Items with purchase price, sales price, and stock level." } }
```

## Tips & pitfalls

- One named main action per page is enough; the second action is for rare things (import, export, report).
- Write the purpose as one sentence that says what the page is for — not what you see on it.
- A text element with a heading at the top also remains a header. The page header adds the buttons on the right, the shared measure with the page title, and the height from the content.

## Related elements

- text – text or Markdown, also a header when it starts with a heading
- button – single button with action
- dialog – opens on an event of the page header
