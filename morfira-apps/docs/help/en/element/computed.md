# Computed field (`computed`)

> Calculates a value from other element values on the page (without a query of its own).

## Overview

Evaluates `expression` in the browser, in the platform's formula language (notation as in German Excel): The **reference names** of other elements on the page are variables in it (e.g., `netto * 1,19` if an element has the reference name `netto`). The result is formatted according to `format` — without an extra DB round trip, updated immediately on every value change. An unknown name appears as `#NAME?`, an unreadable expression with a hint.

## Requirements & limits

- Variables are reference names — **no** `${…}` token syntax in the expression.
- Functions in German or English: `WENN`/`IF`, `UND`/`AND`, `ODER`/`OR`, `NICHT`/`NOT`, `ISTLEER`/`ISBLANK`, `RUNDEN`/`ROUND`, `SUMME`/`SUM`, `MITTELWERT`/`AVERAGE`, `MIN`, `MAX`, `ABS`, `VERKETTEN`/`CONCAT`; concatenate text with `&`.
- Separate arguments with `;`; the comma is the decimal separator (`1,19` and `1.19` both work).
- An empty field stays empty: `netto * 1,19` shows “—” as long as `netto` is empty. Dividing by 0 also yields empty.
- Comparisons with `=`, `<>`, `<`, `>`, `<=`, `>=`; text is compared case-insensitively.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text | – | – | Names the calculation result. (Group: Content, core field) |
| Expression | `config.expression` | Text | – | – | Calculates with the values of other elements: reference names are variables, e.g. preis * menge. Notation as in Excel: WENN(menge > 0; preis * menge; 0), RUNDEN(x; 2), SUMME, MIN, MAX, UND, ODER, NICHT, ISTLEER (English also works: IF, ROUND …). Separate arguments with ";", a decimal comma is allowed. An empty field stays empty instead of counting as 0. (Group: Data, core field) |
| Format | `config.format` | Selection | – | `number` | Number, currency or percent — determines how the result is written. Options: `number`, `currency`, `percent`, `text` (Group: Appearance, core field) |
| Decimal places | `config.decimals` | Number | – | `2` | (Group: Appearance) |
| Currency symbol | `config.currencySymbol` | Text | – | `€` | only if `format` = `currency` (Group: Appearance) |
| Prefix | `config.prefix` | Text | – | – | (Group: Appearance, advanced) |
| Suffix | `config.suffix` | Text | – | – | (Group: Appearance, advanced) |

## Examples

### Example 1: Gross amount (element with reference name `netto`)

```json
{ "type": "computed", "config": { "expression": "netto * 1,19", "format": "currency", "label": "Gross" } }
```

### Example 2: Target attainment in percent

```json
{ "type": "computed", "config": { "expression": "WENN(soll > 0; RUNDEN(ist / soll * 100; 1); 0)", "format": "number", "suffix": " %", "label": "Target attainment" } }
```

## In depth

<details>
<summary>Anti-example: token syntax in the expression</summary>

**Not** like this — `${…}` tokens are not resolved here; use reference names directly as variables:

```jsonc
{ "type": "computed", "config": { "expression": "${row.netto} * 1.19" } }
```

</details>

<details>
<summary>Anti-example: notation of other expression languages</summary>

**Not** like this — `==`, `? :`, `and`/`or`, and `,` as an argument separator do not exist; the expression is reported as "unreadable":

```jsonc
{ "type": "computed", "config": { "expression": "menge == 0 ? 0 : round(preis * menge, 2)" } }
```

Correct: `WENN(menge = 0; 0; RUNDEN(preis * menge; 2))`.

</details>

## Related elements

- kpi – metric from data
- text – free text
