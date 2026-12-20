# Interview (`knowledge-interview`)

> The AI asks, the human answers: a program searches the data of a table for what can only be explained with experience, the AI asks one question per finding, and every answer becomes a note on a field or table.

## Overview

Company knowledge stays unwritten because documenting is an activity of its own. The interview reverses the initiative. **Findings without AI:** a profiler reads a sample of the table (up to 5,000 rows) with the read role of its app and reports: values in a different form (“21.10.18” next to “21.10.2018”), gaps in the numbering, a date that clusters, abbreviations without an explained meaning, isolated negative numbers, nearly unique values with duplicates, and fields that mostly stay empty — at most twelve per pass. **One question per finding:** in a single call, the AI formulates exactly one question for each finding, with a number or example and never one that could be asked without looking at the data. **The answer is the note:** “Save” creates it in the person's own words, anchored to the field (`data_ref`, as with “Related knowledge”), with the origin below it. An answered question appears next time as “already answered”.

## Requirements & limits

- Needs the app variables `WISSEN_CONNECTOR` and `WISSEN_COLLECTION` and a configured AI; the “Knowledge” app brings the element along under Notes → Interview.
- Questions are asked only about tables the person may see (role in the app, table on one of their pages); on a page they may only read, there is no interview. A fixed table on the element allows only questions about it.
- The profiler does not read values of confidential fields (data model: personal or confidential) — there it only counts how often the field is filled. Every pass is one AI call (usage type “Interview”); data protection for external models applies as everywhere.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Header above the interview. Empty = "Interview". (Group: Content) |
| Table | `config.collection` | Text/token | – | – | The table the questions are about (e.g. auftraege). Empty = the person chooses among all tables they may see. A fixed table allows only questions about it. (Group: Data, core field) |
| App of the table | `config.app` | Text/token | – | – | Short name of the app the table belongs to. Empty = this app. (Group: Data) |
| Model for the questions | `config.aiModel` | core-model | – | – | Empty = default model of the "Generate" function. Tokens allowed; substituted on the server. The questions depend mainly on the findings, not on the model — a small one is enough. (Group: Behavior, advanced) |
| Note page | `config.notePage` | Text/token | – | `/wissen/notizen` | Where "Open in Knowledge" leads after saving; the note is added as ?note_id=. Tokens like ${app.APP_SLUG} are resolved. (Group: Behavior, advanced) |

## Examples

### Example 1: In the Knowledge app, table from the address

```json
{ "type": "knowledge-interview", "config": { "app": "${params.app}", "collection": "${params.table}", "notePage": "/${app.APP_SLUG}/notizen" } }
```

### Example 2: In a domain app, fixed table

```json
{ "type": "knowledge-interview", "config": { "collection": "auftraege" } }
```

## Related elements

- knowledge-coverage – knowledge across the apps
- knowledge-context – related knowledge
