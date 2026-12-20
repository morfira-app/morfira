# Business rules in the data model (`fachregeln`)

> What must always hold belongs in the data model — conditional required fields, checks across several fields, status chains, logs that cannot be changed. The database enforces it on every path.

## Overview

A rule that exists only on a page or in an action applies only there: the import, a second page, an action written tomorrow or the assistant can all bypass it. What must **always** hold therefore belongs in the data model (`define_collection`, “Data model” in the editor). There the database enforces it — with the admin's message at the field.

**1. Rules (`rules`)** — a formula that must hold for every record:
- **Conditional required field:** `when` + `check: "NOT(ISBLANK(feld))"` — “above 7 °C, an action must be entered”.
- **Across several fields:** `"ende >= beginn"`, `"stunden <= 10"`, `"MOD(stunden * 4; 1) = 0"` (quarter hours), `"IF(kundentyp = \"privat\"; TRUE; ISBLANK(lohnanteil))"`.
- A rule is violated only if the result is **explicitly false**: empty values violate nothing. “End after start” applies as soon as both are set; if you mean a required field, write `NOT(ISBLANK(…))`.
- The language: field names, numbers (`1,5` or `1.5`), `"Text"`, `= <> < <= > >=`, `+ - * / ^`, `&` (join text), `IF`, `AND`, `OR`, `NOT`, `ISBLANK`, `ROUND`, `ABS`, `MOD`, `CONCAT`, `TRUE`/`FALSE` — German names work too (`WENN`, `UND`, `ODER`, `NICHT`, `ISTLEER`, `RUNDEN`, `REST`). Arguments are separated by `;`. Text is compared case-insensitively, a date with a date or `"JJJJ-MM-TT"`. Calculating with a date works in whole days: `ausgestellt_am + 28` is a date, `ende - beginn` is the number of days in between — a deadline needs no helper field (`ODER(ISTLEER(erste_behandlung); erste_behandlung <= ausgestellt_am + 28)`). Calculating with timestamps (date with time of day) does not work; `HEUTE()` does not exist in rules, because a rule must hold permanently for every stored record.

**2. Status chains (`transitions`)** — which value of a select field may change to which:
- Only if the task names a sequence whose skipping should be rejected. If you only want to hold a record from a certain status on, use lock (`lock`).
- `"": [...]` names the initial values — set it only if the task says what a record starts with: it also rejects creating and importing records that are already further along (a paid invoice, a sent plan). Without `""`, the start is free.
- A value without an entry is an end state; clearing it is not possible.
- The buttons (“Ordered”, “Picked up”) remain actions or table actions — the chain ensures that no other path skips a step. Show only the next step per row (`visibleIf` on the action).

**3. Append only (`appendOnly`)** — for logs (HACCP, inspections, measurements): create yes, change and delete never. A correction is a new entry. With a retention obligation (`retention`), an entry may go once the period has expired.

**4. Rules across several rows (`groupRules`)** — what a rule on the record does not see, because it only knows its own row. Rows with equal values in `groupBy` form a group; only rows for which `when` holds count, and a row with an empty group field, start or end does not count:
- **Never overlapping** (`no_overlap`, `start`, `end`): a therapist, room or device is never booked twice — `{ "kind": "no_overlap", "groupBy": ["therapeut"], "start": "beginn", "end": "ende", "when": "status <> \"abgesagt\"" }`. With a time of day, the next appointment may start when the previous one ends; with a date, the whole day counts. For the room, a second rule with `groupBy: ["raum"]`.
- **Only once** (`unique`): bill a prescription only once, again after a cancellation — `{ "kind": "unique", "groupBy": ["verordnung", "art"], "when": "status <> \"storniert\"" }`.
- **At most n** (`max_count`, `max`): a fixed number or a number field of the record that a reference field points to — `"max": { "via": "verordnung", "field": "anzahl" }` = no more appointments than prescribed. Create the referenced table first.
- The database enforces them on every path, even if two people save at the same time. Never build them additionally as a check in an action — that protects only itself.
- If a maximum is lowered in the referenced record, existing rows stay; new and changed ones count against the new number.

Besides these there is what has held up for longer: required fields, uniqueness, value limits (`min`/`max`/`maxLength`), unique combinations (`uniqueGroups`), locking from a status on (`lock`) and number sequences (`auto`).

**Lock line items together with the document (`parentLock`):** The rows of an invoice, quote or delivery note carry `"parentLock": { "via": "rechnung" }` — `via` is their reference field. Once the document is locked according to its rule (`lock`), no rows can be created, changed or deleted any more. A status copy in the line items with their own `lock` does not stop a **new** row — it starts with the initial value. In the editor: “Lock with the parent record” in the “Structure” tab.

**By hand and in the form:** In the “Structure” tab of a table, the first three are below the fields — rules with a check while typing, status chains as a table “from ↓ to →”, “Append only” next to locking. A record form pre-computes the rules: a field that a rule has just made required carries the asterisk; a status field offers only the current value and its next steps. Rules across several rows are shown there for reading; they are maintained in the data model (assistant, bundle), and saving in the tab leaves them untouched.

## Requirements & limits

- A rule that the database can enforce never belongs (only) on a page or in an action — there it applies on exactly one path.
- Existing data that violates a new rule makes saving fail, with its count: clean up first, then add the rule.
- Rules, status chains and “append only” stay if a call does not mention them; only `rules: []`, `transitions: {}` or `appendOnly: false` removes them.
- “Append only” cannot be switched off as long as entries exist — that is the point of a log.
- The message (`message`) is written by the admin for the users — in their language and as an instruction (“Please enter an action”).

## Examples

### Example 1: Cooling log: action on exceeding the limit, never changeable

```jsonc
{ "collection": "kuehlprotokoll",
  "fields": [ /* gemessen_am, geraet, temperatur, grenzwert, massnahme … */ ],
  "appendOnly": true,
  "rules": [{
    "name": "massnahme_bei_ueberschreitung",
    "when": "temperatur > grenzwert",
    "check": "NOT(ISBLANK(massnahme))",
    "message": "Above the limit, an action must be entered."
  }] }
```

### Example 2: Pre-order as a status chain

```jsonc
{ "transitions": { "status": {
    "": ["offen"],
    "offen": ["bestellt", "storniert"],
    "bestellt": ["eingetroffen", "storniert"],
    "eingetroffen": ["abgeholt"]
} } }
```

“Abgeholt” and “storniert” are end states; “offen” → “abgeholt” is rejected by the database.

### Example 3: Hours in quarter hours, at most ten per day

```jsonc
{ "rules": [
  { "name": "viertelstunden", "check": "MOD(stunden * 4; 1) = 0",
    "message": "Please enter hours in quarter hours (1.25 — not 1.3)." },
  { "name": "hoechstens_zehn", "check": "stunden <= 10",
    "message": "The German Working Hours Act does not allow more than ten hours per day." }
] }
```

## Tips & pitfalls

- `describe_collection` first: it shows a table's rules, chains and `appendOnly` — and the existing data on which a new rule would fail.
- A rule with `when` instead of a long `IF` formula reads better and reports on the fields from `check`.
- Try it once after creating: save a record that violates the rule — the message must appear at the right field.

## Related elements

- branche/lebensmittel
- branche/handwerk
- element/record-form
- element/table
