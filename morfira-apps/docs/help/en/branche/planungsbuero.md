# Planning office (architecture, engineers) (`planungsbuero`)

> Architecture and engineering offices: HOAI service phases with their shares, plans with an index instead of overwriting, progress payment invoices based on services rendered.

## Overview

A planning office bills in service phases and documents in plans. Three terms underlie the app.

**1. Service phases (HOAI).** The fee schedule divides object planning into nine service phases (LPH), each with a share of the total fee. For buildings (§ 34 HOAI): LPH 1 basic evaluation 2 %, LPH 2 preliminary design 7 %, LPH 3 design 15 %, LPH 4 permit planning 3 %, LPH 5 execution planning 25 %, LPH 6 preparation of award 10 %, LPH 7 assistance in award 4 %, LPH 8 construction supervision 32 %, LPH 9 project support 2 %.
- Since 2021 the fee tables are reference values; the fee is freely agreed in text form. The phases and their shares are still the usual structure for contract, progress and invoice.
- For the data model: a table `leistungsphase` (number, name, share in %) and, per project, the commissioned phases with **degree of completion**. Fee per phase = total fee × share; rendered = fee per phase × degree of completion.

**2. Plans get an index, they are not overwritten.** Every change to a sent plan produces a new plan revision (index a, b, c …) with date, reason for change and distribution list. Anyone who built from an old revision on site must be able to prove it.
- For the data model: a plan list with plan number, index, date, change, status and `uniqueGroups` across plan number + index. A new revision is a new row; lock sent revisions (`lock` on `status` = `versandt`). The page shows the latest index per plan.

**3. Progress payment invoices based on services rendered** (§ 15 para. 2 HOAI): The office may request progress payments for verified services. Every progress payment invoice shows the **cumulative** status — services rendered so far, minus progress payments already billed — not just this month's amount. At the end comes the final invoice for everything.
- For the data model: invoice with kind (`abschlag`/`schluss`), running number per project and the status of the service phases on the cut-off date. Assign the number only when issued, then lock.

## Requirements & limits

- Service phases as their own table with a share — not as free text on the project; only then does the app calculate fee and progress.
- A changed plan is a new index (new row), not an overwritten record; lock sent revisions.
- Progress payment invoices cumulative: rendered so far minus billed so far — the customer checks exactly this invoice.
- The information is orientation for building an app, not legal or tax advice. What applies in an individual business is clarified by the user with their chamber, food inspection authority or tax advisor.

## Examples

### Example 1: Plan list with index (define_collection, excerpt)

```jsonc
{ "collection": "plan",
  "fields": [
    { "name": "plannummer", "type": "text", "required": true },
    { "name": "index", "type": "text", "required": true },
    { "name": "datum", "type": "date", "required": true },
    { "name": "aenderung", "type": "text" },
    { "name": "status", "type": "select", "options": ["entwurf", "versandt"] }
  ],
  "uniqueGroups": [{ "fields": ["plannummer", "index"] }],
  "lock": { "field": "status", "values": ["versandt"] } }
```

## Related elements

- design/seiten-anatomie
- element/table
