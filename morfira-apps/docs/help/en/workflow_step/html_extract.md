# Extract web page (`html_extract`)

> Reads an HTML page into **rows** using selectors — declarative, no browser.

## Overview

Most of what people reach for browser automation to do is a static page behind a link: a price list, a directory, a results table. `rowSelector` names the repeating unit (empty ⇒ one row from the whole document), `fields` maps field names to selectors. A selector reads the **text** (`td.name`), an **attribute** (`td.name a@href`) or an attribute of the row itself (`@data-id`). Address attributes are made absolute against `baseUrl`. **The step does not fetch the page itself** — put `http_request` before it (headers, auth, SSRF protection, size limit).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the HTML (dot paths allowed, e.g. `antwort.body`). |
| `rowSelector` | `rowSelector` | string | – | – | The repeating unit; empty ⇒ one row. |
| `fields` | `fields` | object | yes | – | Field name → selector (`sel` · `sel@attr` · `@attr`). |
| `baseUrl` | `baseUrl` | string | – | – | Base for relative addresses (token-resolved). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the row array. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Extract a page's price list

```json
{ "type": "html_extract", "sourceKey": "antwort.body", "rowSelector": "table tbody tr", "fields": { "name": "td.name", "link": "td.name a@href", "preis": "td.preis" }, "baseUrl": "${vars.seiteUrl}", "resultKey": "artikel" }
```

## Tips & pitfalls

- A missing element yields `null`, not an empty field — the difference between “not there” and “empty” is preserved.
- Script and style contents do **not** flow into the text.
- Pages that build their content with JavaScript or require a login are out of reach for this step — that takes a real browser, which belongs outside the backend process.

## Related elements

- http_request – fetch the page
- transform – reshape rows
