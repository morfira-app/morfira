# Scheduled poll (`abfrage-trigger`)

> Start a workflow as soon as something new happens in another application (Jira, Microsoft 365, a shop) — without a public address: Morfira polls on a schedule.

## Overview

A webhook needs an address that the remote system can reach from the internet. If Morfira sits in the office network, it works the other way around: the trigger **Scheduled poll** calls a **read** operation of a connector on a schedule (Connections → REST API → Operations), remembers how far it has read, and starts a run per new item (or one run per poll with all new ones).

**Setup:** Workflow editor → trigger “Scheduled poll” → the connector's app, connector, operation and its values → how the trigger remembers what is new → interval, runs, first poll. In the run, the item is under `${vars.item}` (per batch `${vars.items}`), plus `${vars.poll}` with connector, operation and point in time.

**Three ways to remember what is new:**
- **Timestamp marker** — the highest seen value of a field (such as `fields.updated`) goes back as a parameter on the next poll, minus the overlap. The operation must sort **ascending** by this field (Jira: `ORDER BY updated ASC`). An item that changes again comes again. A timestamp without a time zone is interpreted in the configured zone (default Europe/Berlin), a plain date as a whole day; an item from the future is delivered and remembered, but the marker does not follow it.
- **Next address / delta marker** — the last page says where to continue (Microsoft Graph: `@odata.deltaLink`). Only an address on the operation's host **and path** is stored and followed, without sign-in.
- **IDs** — for a plain list: new is whatever's ID has not yet been remembered.

**At-least-once delivery:** An item can get a run twice — in the overlap, after “Reset state”, if the remote system delivers it again — and if a run is aborted by a restart: it is restarted once, and what it had already done happens twice. The flow must tolerate this (for example: first check whether the record already exists, then create it). If the second attempt is aborted as well, the item waits in the state: “Deliver again” or “Discard element”.

**State:** Below the trigger are the last and next poll, the position, the last error, created runs and the most recent polls; “Poll now”, “Reset state” and “Discard created runs” (with a confirmation prompt). If the poll fails, the trigger waits longer each time (up to six hours) and never shorter than the remote system demands with Retry-After — “Poll now” then also asks explicitly, and neither it nor “Reset state” lifts the pause; after five failures, if the sign-in is rejected or if the connector is switched off, the operations check reports a fault.

**Changing:** Interval, overlap, time zone, limits and delivery can be changed at any time. If you change the connector, operation, values or the fields of the position, you are asked: the position then starts “from now”.

## Requirements & limits

- Interval at least 60 seconds. Per poll at most the configured number of items (default 100, up to 500) and pages (default 10, up to 50); a poll takes at most 60 seconds; at most four polls run at the same time. Whatever goes beyond that comes at the next interval — nothing is lost.
- If the workflow is switched off, created runs wait at most seven days, then they expire. Once it is switched on, nothing expires: if a created run waits longer than seven days, the operations check reports a fault. Deleting discards created runs and the position immediately.
- **First poll “from now”** (default) only sets the position and delivers nothing. “Everything existing” delivers the existing items — limited per interval, never thousands of runs at once.
- Only operations that read. If an operation is later set to “writes”, the trigger stops.
- A new workflow with a scheduled poll is switched off — including one the assistant creates and any that arises through the interface without being explicitly switched on (the same applies to event and schedule). A person switches it on — in the editor or with the confirmation code that the server appends for the assistant; a foreign agent via MCP cannot. Whoever saved the workflow last is responsible for its runs.
- The behavior has not been verified against Jira and Microsoft Graph — only against replicated test servers.

## Examples

### Example 1: Jira: changed issues

With the template “Jira Cloud” (Connections → REST API → From template): operation “Issues changed since”. Trigger: timestamp marker, field `fields.updated`, parameter `seit_ms`, ID `key`, overlap 600 s. The parameter is a number — the trigger inserts milliseconds since 1970, and JQL reads a number without quotation marks exactly like that, independent of the account's time zone (a date in quotation marks knows at most minutes and applies in the account's time zone). Unverified against Jira.

### Example 2: Microsoft Graph: new emails

With the template “Microsoft Graph”: operation “New and changed emails of a folder (delta)” (`GET /users/{postfach}/mailFolders/{ordner}/messages/delta`, result path `value`, paging “next address” via `@odata.nextLink`). Trigger: next address, path `@odata.deltaLink`. Deleted or moved emails come with `@removed` — a condition in the flow skips them.

## Tips & pitfalls

- Tolerate duplicates: with “Create or update record” (key = the item's ID), a duplicate run becomes a second save of the same record.
- A lot at once? “Per batch” starts one run with all new items instead of many individual ones.
- “Skipped” in the log means: the runs of the last poll are not yet processed — it polls again only when they are done.
