# Calendar (`calendar`)

> Shows dated records as a month, week or resource plan — single-day or as a bar across a period.

## Overview

Places each data row in the calendar by `dateColumn` (default `date`); `titleColumn` labels the entry, `colorColumn` colors it. With `endColumn`, an appointment becomes a **continuous bar** from start to end, one piece per calendar week; bars of one week share lanes so that they do not cover each other. Saturday and Sunday are marked. With `workdays` (e.g. Mon–Fri), a bar skips the days off instead of running across the weekend — the page SQL no longer needs a `generate_series` per day for this. Three **views** (`view`, switchable in the calendar): month, week and — with `resourceColumn` — **Resources**: one row per crew, employee or device, with the days of the week as columns. The rows come from the select values of the data model (for a `record` source from its table, otherwise from `resourceCollection`), plus values that occur only in the appointments, and a row “Unassigned”; a resource without an appointment is shown anyway. Without a color column, each resource gets its own color (`resourceColors` or a fixed palette). **Click:** A clicked appointment is the **value** of the calendar (`${page.elements.<name>.value.<spalte>}`), like the selection of a table; `onItemClick` additionally triggers something — go to an address (`${row.<spalte>}`) or send an event, usually the open event of a `dialog` with a `record-form` that loads the appointment via `record_key`. With `onDayClick`, the days are clickable: the value is then a **new** appointment without a key, with the day as start and end and — in the resource view — the resource of the row; the form creates, and its defaults (`fields[].defaultValue`) take over day and resource. **Dragging:** With `editable`, appointments can be dragged to another day, the end can be dragged at the right edge, and in the resource view they can be dragged into another row; it is saved immediately in the table of the data model (for an SQL source in `targetCollection`), and the columns of the source are mapped to the fields by `startField`/`endField`/`resourceField`. With `workdays`, a moved appointment keeps its number of workdays — three workdays stay three, even across a weekend. **Public holidays:** `holidayRegion` (nationwide `DE` or a state such as `BY`, `NW`) marks the statutory public holidays and shows their name — in the week header, in the month after the day number. With `workdays`, they are free like the weekend: a bar is interrupted on a public holiday, and a dragged appointment does not count it as a workday. Calculation happens in the browser, without a third-party service. **Loading by period:** With `loadVisibleRange`, the server delivers only the appointments that reach into the visible month or week (one week of buffer on both sides), and the calendar reloads when you page — for plans with many appointments, because without the setting it fetches all rows of the source, from a table at most 1000. The calendar reports the visible period as `${page.elements.<name>.from}` and `.to` (`JJJJ-MM-TT`); a list next to it can thus show “Orders this week”. If a source is cut off at its limit, “Only the first 1000 entries” appears at the bottom of the element.

## Requirements & limits

- A form that is meant to edit the appointment needs its own `record` source with the filter `record_key = ${page.elements.<name>.value.record_key}` — the columns of the calendar (often renamed from SQL) are not the fields of the table. The calendar source must deliver `record_key` for this.
- The new appointment from `onDayClick` carries the column names of the calendar (`dateColumn`, `endColumn`, `resourceColumn`), not the field names of the table — the default in the form refers to them, e.g. `termin_start` ← `${page.elements.plan.value.datum}`.
- The date column must be readable as a date: `YYYY-MM-DD`, `TT.MM.JJJJ` or a timestamp. A timestamp counts toward the calendar day in local time (00:30 belongs to the new day).
- Visible lanes: three per week in the month, eight in the week, four per resource; anything beyond that appears as “+N” on the day.
- The resource column must be named like the field of the table, otherwise the calendar does not find its select values (it then shows only the values that occur). For a reference field, it shows the stored keys.
- An end before the start counts as a single-day appointment on the start. An appointment that falls only on days off stays visible.
- Public holidays apply per state, not per municipality: Corpus Christi in parts of Saxony and Thuringia or the Augsburg Peace Festival are missing; Assumption Day is listed for all of Bavaria. The calendar does not know company holidays or bridge days. Without `workdays`, public holidays are only marked.
- Dragging writes only appointments with `record_key` in the source, and only with edit permission (role `editor`) — otherwise the calendar reports the error and the appointment stays where it was.
- Dragging works with mouse or finger (on a tablet only after a short hold, so that the page can still be swiped). With the keyboard, you change date and resource in the form that `onItemClick` opens.
- The handle for the end sits on the last piece of a bar, in the week in which the appointment ends.
- `loadVisibleRange` filters for a `record` source and for SQL on the instance's own database; for this, the SQL query is wrapped in `SELECT * FROM (…) WHERE …`, and the columns are the ones it returns. Over an external connection (`connectionId`), the calendar keeps loading everything. Appointments without a start drop out in the process — the calendar does not show them anyway.
- Another source that mentions `${page.elements.<name>.from}` reloads when paging only with `loadVisibleRange`; on the first load it does not know the value yet, and a fallback value helps (`${page.elements.plan.from|2026-01-01}`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Date column | `config.dateColumn` | Text | – | `date` | e.g. date (Group: Data) |
| End column | `config.endColumn` | Text | – | – | Column with the last day of the period. The appointment then appears as a bar from the date column to here, one piece per week. Empty = single-day appointment. If the end is before the start, the appointment is shown as a single day at the start. (Group: Data) |
| Resource column | `config.resourceColumn` | Text | – | – | Column whose value is the resource of an appointment – such as the crew. This enables the "Resources" view, and each appointment gets the color of its resource if no color column is set. Appointments without a value appear in a row of their own, "unassigned". (Group: Data) |
| Resources from table | `config.resourceCollection` | Text | – | – | Data model table whose field of the same name lists the resources as selection values. This way resources without an appointment also appear as a row. For a data source of type "Records" it is its table; empty = only the values that occur in the appointments. (Group: Data, advanced) |
| Title column | `config.titleColumn` | Text | – | `title` | e.g. title (Group: Data) |
| Color column | `config.colorColumn` | Text | – | – | (Group: Data, advanced) |
| Load only the visible period | `config.loadVisibleRange` | Yes/No | – | `false` | Loads only the appointments that fall in the displayed month or week, and fetches the next ones when you page. For schedules with many appointments: without this setting the calendar fetches all rows of the source, at most 1000 from a table. Works with a table as the source and with SQL on the own database, not over an external connection. Other elements read the period as ${page.elements.<kalender>.from} and .to. (Group: Data) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2) the element sits on a card with a title row — the same surface as tables, charts, tiles and forms on the page. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| View | `config.view` | Selection | – | `month` | View when opened. "Resources" shows one row per resource (crew, employee, device) with the days of the week and needs the resource column. You can switch at any time in the calendar. Options: `month`, `week`, `resources` (Group: Appearance) |
| Workdays | `config.workdays` | Multiple selection | – | – | The days on which work is done (1 = Monday … 7 = Sunday). A multi-day appointment is not carried over the remaining days but interrupted there; these days are marked as off. Empty = all days, only Saturday and Sunday are marked. Options: `1`, `2`, `3`, `4`, `5`, `6`, `7` (Group: Appearance) |
| Holidays | `config.holidayRegion` | Selection | – | – | Public holidays that the calendar marks and names – nationwide or those of one state. With workdays they are off like the weekend: an appointment is interrupted there, and when dragging they do not count as a workday. Holidays of individual municipalities (such as the Augsburg Peace Festival) are missing; Assumption Day applies to all of Bavaria. Empty = no holidays. Options: `DE`, `BW`, `BY`, `BE`, `BB`, `HB`, `HH`, `HE`, `MV`, `NI`, `NW`, `RP`, `SL`, `SN`, `ST`, `SH`, `TH` (Group: Appearance) |
| Color per resource | `config.resourceColors` | JSON | – | – | Fixed colors per resource as a mapping value → color. Without it the calendar uses a fixed palette in the order of the resources. A color column of the data source takes precedence. (Group: Appearance, advanced) |
| For tablet (large buttons and appointments) | `config.touch` | Yes/No | – | `false` | Back, Next, Today, the choice of view and the appointment bars in finger size (at least 44 px); long appointment texts wrap instead of being cut off — for the calendar on a tablet. Full weeks become taller, and the calendar then scrolls. (Group: Appearance) |
| Click on an appointment | `config.onItemClick` | table-row-click | – | – | What a click on an appointment triggers: go to an address (placeholder ${row.<spalte>} from the appointment) or send an event – for example the open event of a dialog with a form. Independently of that, the clicked appointment is the calendar's value: ${page.elements.<name>.value.record_key}. (Group: Behavior) |
| Click on a day | `config.onDayClick` | table-row-click | – | – | What a click on a day triggers – usually the same event as for an appointment. The calendar's value is then a new appointment without a key, with the day as start and end and, in the resource view, the resource of the row. A form creates records with it; its defaults take over the values, e.g. ${page.elements.<name>.value.datum}. Empty = days are not clickable. (Group: Behavior) |
| Drag appointments | `config.editable` | Yes/No | – | `false` | Drag appointments to another day with the mouse (on a tablet after a short hold), drag the end at the right edge, and in the resource view drag them to another row. Saving happens immediately in the data model table – for an SQL source, in the one chosen under "Writes to table"; the source must return record_key. With workdays, an appointment keeps its number of workdays. (Group: Behavior) |
| Writes to table | `config.targetCollection` | Text | – | – | Only for an SQL source: the data model table that dragged appointments are written to. With a table as the data source it is always that one. only if `editable` = `true` (Group: Behavior) |
| Field for the start | `config.startField` | Text | – | – | Field of the target table for the start, if the source names the column differently (e.g. datum instead of termin_start). Empty = column for the date. only if `editable` = `true` (Group: Behavior, advanced) |
| Field for the end | `config.endField` | Text | – | – | Field of the target table for the end. Empty = column for the end. only if `editable` = `true` (Group: Behavior, advanced) |
| Field for the resource | `config.resourceField` | Text | – | – | Field of the target table for the resource. Empty = column for the resource. only if `editable` = `true` (Group: Behavior, advanced) |

## Examples

### Example 1: Due dates

```json
{ "type": "calendar", "config": { "dateColumn": "faellig_am", "titleColumn": "titel" } }
```

### Example 2: Scheduling: period per order, Monday to Friday

```json
{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "colorColumn": "farbe", "workdays": [1, 2, 3, 4, 5] } }
```

The source delivers **one row per order** (`SELECT record_key, termin_start, termin_ende, … FROM auftraege`), not one per day.

### Example 3: Weekly plan per crew

```json
{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "workdays": [1, 2, 3, 4, 5] } }
```

One row per crew, the crews coming from the select values of `auftraege.kolonne` — a crew without an assignment is shown anyway.

### Example 4: Dragging appointments (SQL source)

The source renames the columns (`SELECT record_key, termin_start AS datum, termin_ende AS ende, titel, kolonne FROM auftraege`); writing goes to the fields of the table.

```json
{ "type": "calendar", "config": { "dateColumn": "datum", "endColumn": "ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "workdays": [1, 2, 3, 4, 5], "holidayRegion": "BY", "editable": true, "targetCollection": "auftraege", "startField": "termin_start", "endField": "termin_ende" } }
```

A bar from Monday to Wednesday, dragged to Thursday, ends on the following Monday — three workdays. If a Bavarian public holiday falls in between, such as Corpus Christi, it ends one workday later.

### Example 5: Open an appointment in a dialog, create one on the day

Calendar `plan` (SQL source with `record_key, datum, ende, titel, kolonne`): a click on an appointment or a day opens the same dialog.

```json
{ "type": "calendar", "config": { "dateColumn": "datum", "endColumn": "ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "onItemClick": { "type": "emit_event", "eventName": "auftrag_oeffnen" }, "onDayClick": { "type": "emit_event", "eventName": "auftrag_oeffnen" } } }
```

Dialog with `openEvent: "auftrag_oeffnen"`, `closeEvent: "auftrag_gespeichert"`; inside it the form:

```json
{ "type": "record-form", "config": { "collection": "auftraege", "successEvent": "auftrag_gespeichert", "reloadRefs": ["plan"], "fields": [ { "name": "termin_start", "type": "date", "defaultValue": "${page.elements.plan.value.datum}" }, { "name": "termin_ende", "type": "date", "defaultValue": "${page.elements.plan.value.ende}" }, { "name": "kolonne", "type": "select", "defaultValue": "${page.elements.plan.value.kolonne}" } ] }, "dataSource": { "type": "record", "collection": "auftraege", "where": [ { "field": "record_key", "op": "eq", "value": "${page.elements.plan.value.record_key}" } ] } }
```

Appointment clicked → the form loads it; day clicked → no key, the form creates, prefilled with the day and crew. After saving, the dialog closes and the calendar reloads.

### Example 6: Many appointments: load only the visible period

```json
{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "view": "week", "loadVisibleRange": true }, "dataSource": { "type": "record", "collection": "auftraege" } }
```

The server delivers the orders that reach into the displayed week — including one that began three weeks ago and is still running. Paging one week further needs no request, two weeks further reloads.

## Related elements

- timeline – linear axis
- table – list
- dialog – window for the appointment
- record-form – edit the appointment
