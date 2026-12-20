# AI classify (`ai_classify`)

> Assigns a category to each row from `${vars.sourceKey}` → `${vars.resultKey}`.

## Overview

Batch LLM (tool-less, env-gated). Reads the text from `textColumn`, assigns one of the `categories` and writes it to `resultColumn`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result. |
| `textColumn` | `textColumn` | string | yes | – | Column with the text to classify. |
| `categories` | `categories` | string[] | yes | – | Allowed categories. |
| `resultColumn` | `resultColumn` | string | – | `category` | Target column for the category. |
| `model` | `model` | string | – | – | Model from Core's registry; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Sort tickets

```json
{ "type": "ai_classify", "sourceKey": "tickets", "resultKey": "out", "textColumn": "text", "categories": ["Frage", "Beschwerde", "Lob"] }
```

## Related elements

- ai_extract – pull out fields
- ai_summarize – summarize
