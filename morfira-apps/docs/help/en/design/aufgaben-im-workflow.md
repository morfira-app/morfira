# Tasks in a workflow (`aufgaben-im-workflow`)

> When a person is supposed to review, fill in or approve something in a flow: the step defines what they see and return, a page presents it, “My tasks” shows what is waiting.

## Overview

A task consists of four parts. If one is missing, the run waits and nobody notices.

**1. The step** — `user_interaction` with **fields** (`fields`). The step determines what the person **sees** (`mode: "show"`), **changes** (`"edit"`) and **fills in** (`"fill"`) — with type (`text`, `textarea`, `number`, `date`, `select`, `checkbox`, `file`, `rows` for a grid), required flag and limits. `from` is the dot path into the variables (`angebot.kunde`). Afterwards the result is in `${vars.<outputKey>.<feld>}`. The server delivers **only** these fields to the page and validates the returned data against them — what the page must not show does not belong in `fields`. For a plain yes/no, `approval` is enough.

**2. Who is responsible** — `assignTo`: a person (`{ "kind": "user", "value": "mia" }`) or a group (`"group"`); a group also covers the app's **role** of the same name. Those responsible receive a notification that opens the task. For a group, whoever clicks “Take over” or saves a draft first takes the task. `notStarter: true` prevents the starter from deciding themselves (four-eyes principle). `dueHours` sets a deadline: after it, a reminder — or, with an edge on the ⏰ exit (`overdue`), the escalation.

**3. The page** — `pageSlug` on the step names it; it is opened with `?runId=`. The page needs the element **`workflow-interaction`**: it shows the fields, accepts files and has Release, Reject / back and Save draft. Any other elements may sit next to it: a detail card or a text with the data source **`workflow-task`** shows the task's fields (`${page.elements.<ref>.value.kunde}`); an input element supplies the value of a field via `fieldRefs`. The page does not belong in the menu (`showInMenu: false`) — people get there via the task.

**4. Where to find it** — a page with the element **`task-list`** (“My tasks”), ideally the start page of the role. It shows all of the app's tasks that are waiting for the viewer, with deadline, record and log. If the app does not embed the workflow anywhere else (it starts via an event), its ID belongs in `workflowIds` of the element.

**Traceable:** `logText` on a step is the line that users read in the run's log (“Angebot ${vars.nr} an ${vars.kunde} versendet”). `requireComment: "reject"` requires a reason when returning. `set_subject` binds the run to its record; a `workflow-status` matrix on the record page shows only that record's runs, using `subjectCollection`/`subjectKey`.

**Branches:** With `then`/`else` on the step, the run branches after the decision (released/returned). Without them, the steps after it continue only after a release; a return ends the run.

## Requirements & limits

- A field that the person must not see does not belong in `fields` — the run's other variables do not reach any page.
- Without `pageSlug` (or a page on the “My tasks” element) there is no jump-off: the task appears in the list but cannot be opened.
- A waiting run keeps the version it paused with: rebuilding the workflow applies to new runs, not to waiting ones.
- Files that a person uploads travel on like any file envelope — as an attachment (`send_email`, `source: "var"`) or stored (`save_resource`).

## Examples

### Example 1: Recipe: quote approval in a trade business

```jsonc
// 1. Button on the quote page (workflow-trigger): starts with the values of the detail card
//    payloadFields nr, kunde, summe, email (defaultValue "${page.elements.angebot.value.kunde}" …),
//    plus "subjectCollection": "angebote", "subjectKey": "${params.id}" — the run belongs to the quote
// 2. Workflow (create_workflow): have the quote reviewed, then send it
{ "name": "Angebotsfreigabe", "steps": [
  { "type": "user_interaction", "name": "Angebot prüfen", "message": "Review quote ${vars.nr}",
    "assignTo": { "kind": "group", "value": "meister" }, "pageSlug": "angebot-pruefen", "dueHours": 48,
    "requireComment": "reject", "outputKey": "pruefung",
    "logText": "Quote ${vars.nr} is with the master craftsman for review",
    "fields": [
      { "key": "kunde", "mode": "show", "label": "Customer" },
      { "key": "summe", "mode": "edit", "type": "number", "min": 0 },
      { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 },
      { "key": "aufmass", "mode": "fill", "type": "file", "label": "Site measurement" } ],
    "then": [ { "type": "send_email", "to": "${vars.email}", "subject": "Your quote ${vars.nr}",
      "body": "…", "attachments": [ { "source": "var", "sourceKey": "pruefung.aufmass" } ],
      "logText": "Quote ${vars.nr} sent to ${vars.kunde}" } ] } ] }
// 3. Page "angebot-pruefen" (not in the menu): workflow-interaction, plus a detail card
//    with the data source { "type": "workflow-task" }
// 4. Start page of the role "meister": task-list with "pageSlug": "angebot-pruefen"
```

## Related elements

- user_interaction – the step
- workflow-interaction – the page
- task-list – My tasks
- approval – yes/no only
