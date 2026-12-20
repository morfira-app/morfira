# Knowledge across the apps (`knowledge-coverage`)

> Shows, per table, how much knowledge from Morfira Core is attached to it, its fields and records — and which anchors point to an app, table or field that no longer exists.

## Overview

The overview for maintaining knowledge: at the top it says how many tables have knowledge at all (“7 of 12 tables have knowledge”), below it, per app, each table with its number of notes, the fields with knowledge and the records with knowledge. “Only tables without knowledge” shows where a note is missing. Below that are the **anchors without a target**: a note is attached through its property `data_ref` to an app, table or field (`app:dach/auftraege/dachart`) that no longer exists — mostly because something was renamed while Morfira Core was unreachable. Each finding names the notes; an administrator can attach the anchor to an existing place at the same level. A record anchor is never considered dead: a deleted job does not make the knowledge about the customer wrong.

## Requirements & limits

- Needs the app variables `WISSEN_CONNECTOR` and `WISSEN_COLLECTION` — the same as the user assistant; the “Knowledge” app brings them along.
- What the person may see in Morfira Core is counted, and only tables from apps in which they have a role are shown, and there only those that one of their visible pages shows.
- Moving is reserved for the administrator: it writes into every note with this anchor, including private ones and those in the trash — like the renaming itself.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Header above the overview. Empty = "Knowledge in the apps". (Group: Content) |
| Note page | `config.notePage` | Text/token | – | `/wissen/notizen` | Where a click on a note with a dead anchor leads; the note is added as ?note_id=, tokens like ${app.APP_SLUG} are resolved. Default: the notes page of the "Knowledge" app. (Group: Behavior, advanced) |
| Interview page | `config.interviewPage` | Text/token | – | – | Page with an interview element. If set, "Conduct interview" for each table leads there, with ?app= and ?table=. Empty = no link. (Group: Behavior, advanced) |

## Examples

### Example 1: On the maintenance page of the Knowledge app

```json
{ "type": "knowledge-coverage", "config": { "notePage": "/wissen/notizen" } }
```

## Related elements

- knowledge-context – related knowledge
