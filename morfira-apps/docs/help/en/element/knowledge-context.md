# Related knowledge (`knowledge-context`)

> Shows the notes from Morfira Core that are attached to this table, one of its fields or the record currently being edited — and creates new ones with this anchor.

## Overview

Knowledge comes to where the work happens: next to the job, it shows what is noted about this job, the roof type or the table. A note is attached to data through its property `data_ref` — every level spelled out, e.g. `app:dach`, `app:dach/auftraege`, `app:dach/auftraege/dachart` or `app:dach/auftraege#A-1042`. The element first shows the notes on the record (`recordKey`, accepts tokens; empty = first row of the data source), then those on the field (`field`), then those on the table (`collection`). A click expands the text, “Open in Knowledge” jumps into the Knowledge app (`notePage`). “Add note” attaches the new note to the most specific context and opens it there for writing. Renaming an app, table or field carries the anchors along.

## Requirements & limits

- Needs the app variables `WISSEN_CONNECTOR` (HTTP connector to Morfira Core, e.g. a released global one) and `WISSEN_COLLECTION` (knowledge area) — the same as the user assistant. Without them, the element says that no knowledge is set up.
- What someone sees and may create is decided by Morfira Core with their identity: a colleague's private note does not appear.
- Only tables that such an element shows on a visible page may be queried — the mask is the permission.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Header above the list. Empty = "Knowledge on this". (Group: Content) |
| Table | `config.collection` | Text | – | – | The table whose knowledge this is about (e.g. auftraege). Shows the notes attached to it, to one of its fields or to the selected record. For a table of another app, prefix its schema (stammdaten.kunden). (Group: Data, core field) |
| Record key | `config.recordKey` | Text/token | – | – | Token for the record currently being worked on — its notes then come first, and "Create note" attaches the new one to it. Empty → first row of the data source, otherwise only the knowledge on the table. (Group: Data, core field) |
| Field | `config.field` | Text | – | – | Optional: a field of the table (e.g. dachart). Notes on this field come before the others, and a new note without a record is attached to it. (Group: Data) |
| Allow creating notes | `config.allowCreate` | Yes/No | – | `true` | "Create note" button: creates a note with an anchor and opens it in the Knowledge app. Whether someone may write is decided by Morfira Core. (Group: Behavior) |
| Note page | `config.notePage` | Text | – | `/wissen/notizen` | Where "Open in Knowledge" leads; the note is added as ?note_id=. Default: the notes page of the "Knowledge" app. (Group: Behavior, advanced) |

## Examples

### Example 1: Knowledge about the job on the detail page

```json
{ "type": "knowledge-context", "config": { "collection": "auftraege", "recordKey": "${params.nr}", "field": "dachart" } }
```

## Related elements

- knowledge – questions to the knowledge base
- record-history – history of a record
