# Dialog / drawer (`dialog`)

> A modal or drawer window that shows and hides embedded child elements via the event bus.

## Overview

Renders its child elements (element IDs in `config.children`, as with the `container`) in an overlay — centered (`variant: modal`) or as a side panel (`variant: drawer`). It is opened and closed via the **event bus**: a button or a table row action fires the configured `openEvent` via `emit_event`; an optional `closeEvent` closes it again. Clicking the backdrop, Escape, and the × icon also close it. While closed, the element renders nothing.

## Requirements & limits

- Side by side: set `slotSpan` (1–12, twelfths of the slot width) **on the child**, e.g., ISBN 8 + button 4, author 6 + publisher 4 + year 2. Without `slotSpan`, each child takes the full width of its row; in a narrow slot, the children move below each other automatically (ADR 0370).
- The child elements must exist on the page but must **not additionally be placed in the layout** (otherwise they appear twice) — just like container children.
- Opening needs a trigger: a `button`/row action with `emit_event` and `eventName = openEvent`.
- “Close on success”: the submit action of the inner form emits the `closeEvent` via an `emit_event` step.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Appears in the header of the dialog. (Group: Content, core field) |
| Child elements | `config.children` | JSON | – | – | Elements in the dialog — they are not additionally in the page layout. Manage them in the editor via the card or drag them in on the canvas. Stored as an array of element IDs, e.g. [12, 13]. (Group: Content, core field) |
| Style | `config.variant` | Selection | – | `modal` | Options: `modal`, `drawer` (Group: Appearance) |
| Max. width | `config.width` | Text | – | – | e.g. 32rem (Group: Appearance, advanced) |
| Open on event | `config.openEvent` | Text | – | `open-dialog` | Custom event name; a button/row action opens the dialog via emit_event with this name. (Group: Behavior, core field) |
| Close on event | `config.closeEvent` | Text | – | – | Optional: custom event that closes the dialog (e.g. emitted by a submit action — closes on success). (Group: Behavior, advanced) |
| Open on page parameter | `config.openIfParam` | Text | – | – | Open on load if this page param is not empty (edit flow: row action navigates with ?<param>=…, form uses prefillFromParams). (Group: Behavior, advanced) |
| Open on load | `config.openOnLoad` | Yes/No | – | `false` | (Group: Behavior, advanced) |

## Examples

### Example 1: Edit drawer (reference name `edit_dialog`)

```json
{ "type": "dialog", "config": { "title": "Edit", "variant": "drawer", "openEvent": "open-edit", "closeEvent": "saved", "children": [42] } }
```

A button with `action.type = emit_event` and `eventName = open-edit` opens it; the form's submit action emits `saved` and closes it. A form that writes directly to the table (without an action) closes it with `successEvent: "saved"` (ADR 0304).

## Related elements

- container – layout group (always visible)
- button – trigger via `emit_event`
- record-form – typical content of an edit dialog
