# Food retail (`lebensmittel`)

> Village shop, farm shop, bakery counter: best-before date vs. use-by date, the 14 main allergens, HACCP logs that are never overwritten, and ordering in case sizes.

## Overview

Four terms underlie almost every app for food retail. Anyone who mixes them up builds an app that calculates wrongly in daily use or proves nothing in an emergency.

**1. Best-before date (MHD) and use-by date are two different things** (Art. 24 and Annex X of the Food Information Regulation, LMIV):
- **MHD** (“best before”): Until then the goods keep their properties. Afterwards they may still be sold if they are in perfect condition — the shop checks and takes responsibility; a discount is usual.
- **Use-by date** (“use by”, perishable goods such as minced meat, fresh fish, raw milk): Afterwards the goods are considered unsafe and **must no longer be sold**.
- For the data model: a date field **and** the kind (`select` with `mhd`/`verbrauch`), not a single “expiry date”. The “expiring” list separates the two: MHD goods go into clearance, use-by goods come off the shelf.

**2. The 14 main allergens** (Annex II LMIV): cereals containing gluten, crustaceans, eggs, fish, peanuts, soy, milk (including lactose), tree nuts, celery, mustard, sesame, sulfur dioxide and sulfites (from 10 mg/kg or l), lupin, mollusks.
- The duty to provide information also applies to **loose goods** at the counter and bakery counter — on request the shop must be able to say what is in them, and must have documented it in writing.
- For the data model: **no free text**. Either a table `allergen` with the 14 entries and a mapping `artikel_allergen` (two references, `uniqueGroups` across both), or, for a small range, 14 yes/no fields. Only then does the search “all items without milk” work.

**3. HACCP logs are added to, never overwritten.** Cooling temperatures, goods-receipt checks and cleaning checks are self-checks under the HACCP concept (Regulation (EC) 852/2004). Their value in an inspection depends on yesterday's entry still being there today exactly as it was.
- For the data model: point in time (`datetime`, `auto` with “now”), measured value, limit traffic light, who measured, and in case of a deviation the **action**.
- Immutable: `appendOnly: true` on the table — create yes, change and delete never (ADR 0406). A correction is a new entry with a reference, not a change. The page then has no edit or delete action.
- The action is **required as soon as the limit is exceeded** — as a rule in the data model (`rules`, ADR 0405), not as a hint on the page (see `design/fachregeln`).

**4. Ordering is done in case sizes, not in pieces.** The wholesaler delivers the crate of 12, the carton of 6. Target stock minus stock gives the demand, **rounded up to full case sizes** — that is the order suggestion.
- For the data model: on the item `gebinde` (number), `meldebestand` (order from here) and `zielbestand` (replenish up to here). Stock is better as a sum over postings (goods receipt +, sale −, shrinkage −) than as a field that is overwritten by hand.

## Requirements & limits

- Never MHD and use-by date in one field without a kind — otherwise the app sells expired minced meat as “clearance”.
- Allergens as a mapping or yes/no fields, never as free text — free text cannot be filtered reliably.
- Create HACCP entries with `appendOnly` and offer them on the page without edit/delete; corrections are new entries.
- When the limit is exceeded, the action is required — a rule in the data model, not a request in the form.
- Round order suggestions up to full case sizes; nobody orders a suggestion of “7 pieces” for a case size of 12.
- The information is orientation for building an app, not legal or tax advice. What applies in an individual business is clarified by the user with their chamber, food inspection authority or tax advisor.

## Examples

### Example 1: Item with shelf life and case size (define_collection, excerpt)

```jsonc
{ "collection": "artikel", "fields": [
  { "name": "bezeichnung", "type": "text", "required": true },
  { "name": "gebinde", "type": "number", "min": 1, "default": 1, "unit": "Stück" },
  { "name": "meldebestand", "type": "number", "min": 0 },
  { "name": "zielbestand", "type": "number", "min": 0 },
  { "name": "haltbarkeit_art", "type": "select", "options": ["mhd", "verbrauch", "keine"] }
] }
```

The date itself belongs on the **batch** or the goods receipt, not on the item — two deliveries of the same yogurt have two dates.

### Example 2: Cooling log that cannot be overwritten

```jsonc
{ "collection": "kuehlprotokoll",
  "fields": [
    { "name": "gemessen_am", "type": "datetime", "required": true },
    { "name": "geraet", "type": "reference", "reference": { "collection": "kuehlgeraet", "display": "name" } },
    { "name": "temperatur", "type": "number", "required": true, "unit": "°C" },
    { "name": "grenzwert", "type": "number", "required": true, "unit": "°C" },
    { "name": "massnahme", "type": "text" }
  ],
  "appendOnly": true,
  "rules": [{ "name": "massnahme_bei_ueberschreitung", "when": "temperatur > grenzwert",
    "check": "NOT(ISBLANK(massnahme))", "message": "Above the limit, an action must be entered." }] }
```

## Related elements

- design/element-wahl
- element/record-form
- element/table
