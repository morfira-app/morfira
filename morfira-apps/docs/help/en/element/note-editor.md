# Note editor (`note-editor`)

> Write Markdown with a live preview, `[[` completion for links, and automatic saving.

## Overview

A Markdown workspace for longer texts: the editor on the left (syntax highlighting, soft line wrap), optionally the rendered preview on the right. The text comes from the element's **data source** and is written back through a configured **action** — automatically after a typing pause, by button, or immediately with Ctrl/`Cmd`+`S`. The element is deliberately not wired to a specific API: it reads a text field and calls an action.

## Requirements & limits

- Without a **save action**, the editor is a pure view — changes stay in the browser.
- The data source should return **one** row (the record being edited); the first one is read.
- The version field (if set) travels along as an optimistic lock — the action must handle the conflict.
- **Title column**, **Additional details**, and **Visibility column** form the header above the editor: which note is open, where it is located, and whether only its author can see it.
- With **Link opens**, `[[Verweise]]` in the preview become links (rows from **Title from element**); a title without a note is shown dashed in the preview. A YAML header (`---` … `---`) appears there as a properties box instead of a heading.
- If the save action reports `index_error` (saved, search not yet updated), the text “Saved – search and questions will catch up shortly” is shown, not an error.
- With **attachment connector** (`attachmentConnector`), the **Attach** button adds images, PDFs, and text files to the note — as do pasting (Ctrl+V) and dragging in. The link `![[name]]` is then placed at the cursor position; an image from the clipboard gets a dated name so that it does not replace an earlier one.
- On the phone, **Write** and **Preview** switch as tabs; when a note is opened, the page jumps to the editor. `?focus=<Name des Elements>` in the address puts the cursor at the end — for example after “Create”.
- The **formatting bar** writes, on click, the same Markdown characters you would otherwise type (heading, bold, lists, tasks, quote, link, table, divider); a second click removes the format again. Ctrl+B/Ctrl+I work too. `[[Titel#` suggests the headings of the target note (field **Headings field** of the rows from **Title from element**), `[[#` those of the open note; in the preview, `[[Titel#Abschnitt]]` leads to the note “Title” at the section.
- With **AI help** (`aiAssist`), the **AI** button appears above the text: smooth, structure, shorten, turn into steps, text from bullet points, as a table, translate, continue writing, a free-form task, and **What is missing?** (the AI asks questions instead of inventing; the questions can be appended as an “Open questions” section). It works on the selection, or without a selection on the whole note without the YAML header. The result **always comes as a comparison** and is inserted only with **Apply** — as if typed, so with undo and automatic saving; if links or embeds are missing in the suggestion, the comparison warns. Prompt and model (`aiModel`) live on the server; quota and data protection apply as for any AI (type “Writing help” in AI usage). With a **suggestion action** (`proposeActionId`, ADR 0351), **Complete …** is added: the AI asks the questions the note leaves open, the person answers them, and the answers go — appended under “Follow-up (date)”, in their own words — as a **change proposal** to the note; it is accepted by the person responsible. Unsaved text is saved first.
- `?section=<Überschrift>` in the address jumps to the section: the cursor is placed on the heading, and the preview scrolls there and briefly highlights it. This is how citations from a Knowledge answer and section links `[[Titel#Abschnitt]]` arrive at the cited place.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Text when nothing is selected | `config.emptyText` | Text | – | – | Shown in place of the editor while the data source returns no record — e.g. before a note is chosen. (Group: Content) |
| Text field | `config.valueField` | Text | – | – | Column of the data source with the Markdown text (default: body_md). The value also travels under this name as a param to the save action. (Group: Data, core field) |
| ID field | `config.idField` | Text | – | – | Column with the record ID; travels as param `id` to the save action (default: id). (Group: Data, core field) |
| Version field | `config.versionField` | Text | – | – | Column with the version number; travels along as param `base_version`. If someone else saves in the meantime, the server reports a conflict instead of silently overwriting. (Group: Data, advanced) |
| Titles for [[ suggestions | `config.linkTitles` | Text | – | – | Comma-separated titles; token allowed. For a dynamic list, reference an element instead. (Group: Data, advanced) |
| Title from element | `config.linkTitlesRef` | Text | – | – | ref_name of an element (e.g. the note list) whose rows supply the titles for [[ completion. (Group: Data, advanced) |
| Title column | `config.linkTitleField` | Text | – | – | Field of the rows from `Titel aus Element` that contains the title (default: title). (Group: Data, advanced) |
| Connector for attachments | `config.attachmentConnector` | Text | – | – | Name of the HTTP connector to the Knowledge API (e.g. core-notes). With it, the preview resolves ![[datei.png]] to an image. The request goes through the server: an <img src> could not send the key, and Core checks the permission on the note. (Group: Data, advanced) |
| Title column | `config.titleField` | Text | – | – | Column of the data source whose value appears as the title above the editor — so you can see which note is open. (Group: Data) |
| Additional details | `config.metaFields` | Text | – | – | Columns whose values appear muted next to the title (names separated by commas), e.g. the folder. (Group: Data, advanced) |
| Visibility column | `config.privateField` | Text | – | – | If this column has the value from "Value for private", the header shows "Only me". (Group: Data, advanced) |
| Value for private | `config.privateValue` | Text | – | – | "private" applies if not specified. (Group: Data, advanced) |
| Headings field | `config.linkHeadingsField` | Text | – | – | Field of the rows from "Title from element" with the headings of a note (list). [[Title# suggests the sections from it; [[# the sections of the open note. Without a value, "headings". (Group: Data, advanced) |
| Preview while typing | `config.preview` | Yes/No | – | – | Shows the rendered text next to the editor. (Group: Appearance) |
| Height | `config.height` | Text | – | – | CSS height of the editor, e.g. 400px or 60vh. (Group: Appearance) |
| Formatting bar | `config.toolbar` | Yes/No | – | `true` | Buttons for heading, bold, lists, tasks, link and table above the text. They write the same Markdown characters you would otherwise type; Ctrl+B and Ctrl+I work too. Hidden in read-only mode. (Group: Appearance) |
| AI help | `config.aiAssist` | Yes/No | – | `false` | "AI" button above the text: smooth, structure, shorten, turn into steps, "What's missing?", text from bullet points, as table, translate, continue writing, free-form request — on the selection or the whole note. The result appears as a comparison and is only inserted with "Accept". Needs a save action; hidden in read-only mode. AI quota and privacy apply as everywhere. (Group: Behavior) |
| Model for AI help | `config.aiModel` | core-model | – | – | Empty = default model of the "Generate" function. Tokens allowed (e.g. ${app.SCHREIB_MODELL}); substituted on the server. (Group: Behavior, advanced) |
| Suggestion action | `config.proposeActionId` | action | – | – | Action that sends a change suggestion to Core (POST /api/v1/notes/{id}/proposals). If set, the AI help offers "Complete …": the AI asks the questions the note leaves open, and the answers become a suggestion. It receives id, body_md, base_version and reason. (Group: Behavior, advanced) |
| Save via action | `config.saveActionId` | action | – | – | Action that writes the text. Without an action the editor is a pure view. (Group: Output, core field) |
| Save after (ms) | `config.saveDebounceMs` | Number | – | – | Wait time after the last keystroke (default 2000). 0 = only via the button or Ctrl+S. (Group: Output) |
| Link opens | `config.linkUrl` | Text/token | – | – | Target of a [[link]] in the preview. ${row.<spalte>} reads from the row of the stock with this title (element under "Title from element"). If no note with the title exists, the link is dashed. (Group: Output) |

## Examples

### Example 1: Edit a note, saved automatically

```json
{
  "type": "note-editor",
  "config": {
    "valueField": "body_md",
    "idField": "id",
    "versionField": "version",
    "saveActionId": 42,
    "saveDebounceMs": 2000
  }
}
```

## Related elements

- markdown – read-only Markdown display
- knowledge – knowledge view with search
- record-form – form for short fields
