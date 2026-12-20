# Trade business (`handwerk`)

> Roofers, painters, electricians: labor share under § 35a EStG on the invoice, time-and-materials vs. fixed-price work with a signed-off timesheet, site measurement as the basis of quantities.

## Overview

Three things distinguish a trade business app from a general order management app.

**1. The labor share belongs separately on the invoice (§ 35a EStG).** Private customers can deduct 20 % of the **labor costs** of a tradesperson's service in the household from their taxes (at most €1,200 per year). This works only if the invoice shows labor (including travel and machine costs) and material separately and is paid by non-cash payment.
- For the data model: every invoice line item with a **kind** (`select`: `lohn`, `material`, `fahrt`, `geraet`) instead of just an amount; the sum of the labor costs appears on the invoice as its own line. Commercial customers do not need it, but it never hurts.

**2. Time and materials or fixed price.** Work is billed either by unit price/fixed price (according to the quote) or **by effort** — “in Regie” (time and materials) or as hourly-wage work. For VOB contracts this is expressly regulated: hourly-wage work must be agreed as such before it starts (§ 2 para. 10 VOB/B), and the customer receives the **timesheets** promptly for sign-off (§ 15 para. 3 VOB/B). Even without VOB, the signed-off sheet is the proof.
- For the data model: time entries with order, employee, date, hours, activity and a flag `regie` (yes/no); plus a timesheet that is signed off (status `offen` → `abgezeichnet` as a status chain `transitions`, then locked). Only signed-off time-and-materials hours flow into the invoice. Hours in quarter hours and at most ten per day are rules in the data model (`rules`, see `design/fachregeln`).

**3. The site measurement is the basis of quantities.** Measurements are taken on site (m², lfm, pieces), including deductions for windows and doors; the billing rules per trade are in VOB/C (DIN 18299 ff.). Quote line item × measured quantity gives the invoice line item.
- For the data model: a table `aufmass` with line item (reference to the quote), length, width or count, deduction and remark — the quantity is calculated from them. Do not type the quantity into the invoice by hand: when the customer asks questions, the site measurement is the proof.

## Requirements & limits

- Invoice line items carry a kind (labor, material, travel, equipment); the labor costs appear as their own sum on the invoice.
- Time-and-materials hours flow into the invoice only once the timesheet is signed off.
- Quantities come from the site measurement, not from a number that someone types into the invoice.
- Invoices themselves: number only when issued (`auto.assignOn`, ADR 0394) and locked afterwards (ADR 0320).
- The information is orientation for building an app, not legal or tax advice. What applies in an individual business is clarified by the user with their chamber, food inspection authority or tax advisor.

## Examples

### Example 1: Invoice line item with kind (define_collection, excerpt)

```jsonc
{ "collection": "rechnungsposition", "fields": [
  { "name": "rechnung", "type": "reference", "reference": { "collection": "rechnung", "display": "nummer" } },
  { "name": "text", "type": "text", "required": true },
  { "name": "art", "type": "select", "options": ["lohn", "material", "fahrt", "geraet"], "required": true },
  { "name": "menge", "type": "number" },
  { "name": "einzelpreis", "type": "number", "unit": "€" }
] }
```

Below it, the invoice shows “of which labor costs (§ 35a EStG)” as the sum over `art` in `lohn`, `fahrt`, `geraet`.

## Related elements

- design/seiten-anatomie
- design/fachregeln
- element/table
