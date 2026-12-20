# Check knowledge for contradictions (`knowledge_check`)

> Has a model check the section pairs of the knowledge base that Morfira Core has flagged as possible contradictions; the verdict appears in the gardening report.

## Overview

The check run of the content gardener. Morfira Core finds the candidates **without a model**: two sections that are similar and give different values for the same thing (amount, percentage, duration, measurement, time of day, quantity — not dates). This step fetches the pairs that have not been checked yet via the connector, presents each one to a model with the text before and after it, and returns the verdict: **no contradiction**, **contradiction** or **outdated** (naming the outdated side). Core ties the verdict to the content of both sections — if someone changes either text, the pair is checked again. The step **never** changes a note. Only members of the approver group at Core may run the check; the connector must forward the identity (`forwardEndUser`). Each pair is one model call and counts as “Knowledge check” in AI usage. Without a model of its own, the assistant's model applies (function `agent`). Result under `${vars.resultKey}`: `checked`, `contradiction`, `outdated`, `none`, `failed` (no usable verdict, stays open), `stale` (text changed in the meantime), `open` (still unchecked afterward), `truncated`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `httpConnectorId` | `httpConnectorId` | number | yes | – | HTTP connector to Morfira Core (with identity forwarding). |
| `collection` | `collection` | string | yes | – | Name of the knowledge collection, token-resolved (e.g. `${app.COLLECTION}`). |
| `limit` | `limit` | number | – | `10` | At most this many pairs per run (1–20). |
| `resultKey` | `resultKey` | string | – | `pruefung` | Variable for the run's numbers. |
| `model` | `model` | string | – | – | Model, token-resolved; empty ⇒ the assistant's model. The app needs the model to be released to it. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Check ten pairs and report

```json
{ "type": "knowledge_check", "_httpConnectorName": "core-notes", "collection": "${app.COLLECTION}", "limit": 10, "model": "${app.PRUEF_MODELL}", "resultKey": "pruefung" }
```
Afterward, e.g. a `notify` with `${vars.pruefung.contradiction} Widersprüche, ${vars.pruefung.open} Paare offen`.

## Related elements

- Gardening report of the Knowledge app – shows the findings
- ai_generate – free text
