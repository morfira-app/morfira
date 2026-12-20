# Language & microcopy (`sprache-und-microcopy`)

> Titles name the result, labels are short and in the users' language, empty states give the next step — and nowhere is there placeholder text.

## Overview

Text is part of the design. Rules that make an app look built rather than generated:

- **Page titles name the result**, not the technology: “Open requests”, not “Request table” or “Page 1”.
- **Buttons carry verbs** in the infinitive: “Approve”, “Submit request”, “Export” — not “OK”, “Submit” or nouns.
- **Labels short and consistently in the users' language**, the same thing is called the same everywhere (not “Customer” here and “Client” there). The user's domain terms beat technical language: “Table” instead of “Collection”.
- **Empty states are signposts:** an empty list says WHY it is empty and WHAT to do (“No requests yet — the first one is created via ‘Submit request’.”), never just “No data”.
- **Numbers with a unit and in the users' format** (German: 1.234,56 €; 12.03.2026 — English: €1,234.56; 03/12/2026) — the format is governed by the column/field configuration, not by the text.
- **Never ship placeholders:** no “Lorem ipsum”, no “TODO”, no example category list that does not match the domain. Better one field fewer than an invented one.

## Requirements & limits

- The language of the app is the language of its users — field KEYS stay technical (lowercase, `kunden_nr`), LABELS are human (“Customer no.”).
- An AI classification prompt in an action also counts as microcopy: real categories of the domain, never leave example values in.

## Examples

### Example 1: Empty state with next step

The difference between a dead end and a signpost:

```jsonc
// ✗ "No data."
// ✓ as the table's emptyText:
{ "options": { "emptyText": "No requests yet — the first one is created via ‘Submit request’." } }
```

## Tips & pitfalls

- Title test: would the user say the term like that on the phone? If not, rename it.
- The page help (`update_page` with `help`) is the place for the ONE explanatory paragraph — not a permanent text element at the top of the page.
- Store status values the way users read them — named the way the domain speaks: “Open / In progress / Done”, not “in_arbeit” or “NEW / APPROVED_1” (item 1 in `design.feinschliff`).

## Related elements

- design/seiten-anatomie
- design/feinschliff
- element/text
- element/record-form
