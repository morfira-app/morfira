# Run calculation (`js_transform`)

> Runs a saved JavaScript calculation in a sandbox and stores the result and status under `resultKey`.

## Overview

For deterministic computations that are too multi-layered for a formula: tiered discounts, conversions, multi-stage scoring. The typical route: a language model writes the calculation, a person checks it with a test run under **Bausteine → Rechenvorschriften**, and then this step uses it.

The calculation runs in an isolated JavaScript environment: **no network, no file system, no clock, no randomness**. `Date.now()` always returns `0`, `Math.random()` always `0.5` — so the same input always yields the same result.

## Requirements & limits

- The calculation must define a function `transform(input)` and return a JSON-compatible value (number, text, object, array — **not** a function).
- The code is **not** entered here but maintained under *Building blocks → Calculations*. This step only selects. That is intentional: only what someone has looked at and tested gets run.
- Time limit per calculation (default 1000 ms), memory limit 16 MB, result at most 256 KB. An infinite loop is aborted.
- No access to other steps, the database or the internet — whatever the calculation needs comes in via `input`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Calculation | `fn` | Dropdown | yes | – | Name of this app's saved calculation. |
| Input | `input` | Text/token | – | `{}` | Token template. A single expression such as `${vars.zeile}` passes the object; composed JSON works too. If the result cannot be read as JSON, it travels as a string. |
| Result key | `resultKey` | Text | yes | – | Target in `vars`. |
| Abort on error | `failOnError` | Yes/No | – | `true` | Off: the action keeps running, the status is in `${vars.<resultKey>.ok}`. |

## Result

Under `resultKey` there is always an object:

```jsonc
{
  "ok": true,              // false on an error in the calculation
  "value": { "endpreis": 508.98 },
  "error": null,           // on ok:false the error text
  "durationMs": 3,
  "codeHash": "9f2c…"      // which version did the calculation
}
```

## Examples

### Example 1: Tiered discount on a row

```json
{ "type": "js_transform", "name": "Rabatt rechnen", "onError": "abort", "fn": "staffelrabatt", "input": "${vars.zeile}", "resultKey": "preis" }
```

The saved calculation for it:

```jsonc
function transform(input) {
  const netto = input.menge * input.einzelpreis;
  const rabatt = input.kundengruppe === 'A' ? 0.15 : input.kundengruppe === 'B' ? 0.08 : 0;
  return {
    netto: Math.round(netto * 100) / 100,
    rabatt,
    endpreis: Math.round(netto * (1 - rabatt) * 100) / 100,
  };
}
```

After that, `${vars.preis.value.endpreis}` is available to the following steps.

### Example 2: Handle errors yourself

```json
{ "type": "js_transform", "name": "Bewertung", "onError": "abort", "fn": "risikobewertung", "input": "${vars.antrag}", "resultKey": "bewertung", "failOnError": false }
```

A `condition` step then branches on `${vars.bewertung.ok}` and handles the error case separately.

## Tips & pitfalls

- **The result is under `.value`**, not directly under the key: `${vars.preis.value.endpreis}`, not `${vars.preis.endpreis}`.
- **The sandbox protects the system, not the result.** It prevents damage to the instance — whether the calculation computes *correctly* is shown only by the test run. This applies especially to code that an AI has written.
- **Time and randomness are frozen.** If you need today's date, pass it in via `input` (e.g. `${sys.TODAY}`) — `new Date()` in the code does not help.
- **Deactivating a calculation** is the quick bolt if it turns out to be wrong: the step then fails deterministically instead of continuing to compute wrongly.

## Related steps

- `transform` – field-by-field reshaping without custom code
- `wasm_transform` – precompiled transform from a skill
- `condition` – branch on `${vars.<resultKey>.ok}`
