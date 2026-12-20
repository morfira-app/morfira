# Who sees which rows (`zeilenrechte`)

> “Each journeyman sees only their own times”: a rule on the data model that the database enforces on every path — page, search, selection list, history and even hand-written SQL.

## Overview

A filter with `${user.RECORD}` or `${user.USERNAME}` in a data source shapes **one** element. It is no boundary: search, the selection lists of a reference field, a record's history, the page's AI chat and saving still reach every row. Whoever means “each person sees only their rows” therefore sets it **on the table** (`rowAccess`, in the “Structure” tab: “Who sees which rows”).

**The rule** (`"rowAccess": { "see": { … } }`):
- `own.field` — the field that names a row's person: a **reference to the app's people table** (`meta.persons`, in the app settings or `set_app_persons`) or a **text field holding the login** (compared regardless of case).
- `roles` — app roles that see **every** row (“office”, “foreman”).
- `inherit.field` — **inherited**: a reference to another table of the app with a rule of its own; a row is visible when the referenced one is (the tasks of a project).
- `change` — **changing apart**: `{ "own": { "field": … }, "roles": […] }` says who may create, change and delete; without `change` whoever sees the row may.
- Always seeing everything: the app's managers, instance admins, workflows, schedules, webhooks and actions “with system view”.

**What it does:** a person sees, counts, sums and finds only their rows — also in hand-written SQL and saved queries. They can change and delete only what they see; creating a row for somebody else or pushing an own row over to another person is refused by the database. If the person field stays empty when a row is created, the server enters the person who writes it.

**In a person's name:** the app's assistant, the bar, “Today”, routines and the personal agent see the rows of their person — the agent never as manager. An action runs as the person who triggers it. An MCP access without a person sees no row until the instance admin gives it “All rows”.

**Whoever is missing from the people table or listed twice** has no rows of their own — the mapping is unambiguous or none.

## Requirements & limits

- A filter in a data source is no row rule — for “only mine” the table needs `rowAccess`.
- Row rules need separate database roles; on an installation whose services still sign in as superuser, saving refuses them.
- The rule stays when a call does not name it; only `"rowAccess": { "see": {} }` removes it. The rule's field can be deleted only once the rule is gone.
- Visitors of a public app are nobody: a table protected like this shows them no row.
- Rows inherit only from a table with a rule of its own and never in a circle; while a table inherits from it, its rule cannot be removed and the table cannot be deleted.
- A value in a unique field reveals that there is a row one does not see; a reference to an invisible row is accepted.

## Examples

### Example 1: Time tracking: everyone sees their hours, the office all

```jsonc
// App settings: "persons": { "collection": "mitarbeitende", "loginField": "benutzer" }
{ "collection": "zeiten",
  "fields": [
    { "name": "mitarbeiter", "type": "reference", "reference": { "collection": "mitarbeitende" } },
    { "name": "datum", "type": "date" }, { "name": "stunden", "type": "number" } ],
  "rowAccess": { "see": { "own": { "field": "mitarbeiter" }, "roles": ["buero"] } } }
```

The form “Book time” presets `mitarbeiter` with `${user.RECORD}` (or leaves the field out — then the server enters the person booking). The page “My times” needs no filter any more — the table shows only one's own anyway.

### Example 2: Leave requests by login

```jsonc
{ "collection": "urlaub",
  "fields": [ { "name": "antragsteller", "type": "text" }, … ],
  "rowAccess": { "see": { "own": { "field": "antragsteller" }, "roles": ["leitung"] } } }
```

Without a people table: the text field holds the login (`${user.USERNAME}` as preset).

## Tips & pitfalls

- Holiday plan for everyone: `"rowAccess": { "see": {}, "change": { "own": { "field": "mitarbeiter" }, "roles": ["leitung"] } }` — everyone sees every entry, only the own can be changed, the management changes all.
- `check_app` and the permissions overview name pages that show “mine” only by a filter, and pages that let people write the people table.
- Checking with “View as role” shows what a role sees; picking a person of the role below it, the preview also shows their own rows. The permissions overview lists every row rule of the app.
- If an action has to look past other people's rows (the next free number, an overlap with someone else's appointments), give it “With system view” in the action editor. The permissions overview names every such action.

## Related elements

- design/fachregeln
- element/record-form
- element/table
