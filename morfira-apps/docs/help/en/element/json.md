# JSON (`json`)

> Shows data as a formatted, collapsible JSON tree.

## Overview

A diagnostic/detail element: shows the data source in structured form — `source: "rows"` shows all rows as an array, `source: "first-row"` only the first row as an object. Useful when building/debugging data sources.

**Show action result (`valueRef`):** Instead of its own data source, the element shows the live registered value of an element ref. This makes it the **result surface for row actions**: a `run_action` row action with `resultMappings: { "<resultKey>": "<ref>" }` routes the result of an `http_request` step (envelope `{status, ok, body}`) here; the `json` element with `valueRef: "<ref>"` shows it. Before the first run, “No result yet.” appears. With `valuePath`, you can drill into the value before display (e.g., `body.security_findings`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Source | `config.source` | Selection | – | `rows` | Options: `rows`, `first-row` (Group: Data) |
| Value reference | `config.valueRef` | Text | – | – | Optional. Ref name of an element/result variable: shows its live registered value (e.g. via run_action resultMappings) instead of the element's own data source. (Group: Data, advanced) |
| Path into the value | `config.valuePath` | Text | – | – | Optional dot path into the valueRef value before display, e.g. body.security_findings (strips an action envelope). (Group: Data, advanced) |
| Start collapsed | `config.collapsed` | Yes/No | – | `false` | (Group: Appearance) |

## Examples

### Example 1: View raw data

```json
{ "type": "json", "config": {} }
```

### Example 2: Single record, collapsed

```json
{ "type": "json", "config": { "source": "first-row", "collapsed": true } }
```

### Example 3: Show the result of a row action

```json
{ "type": "json", "config": { "valueRef": "mcp_result_view" } }
```

### Example 4: Partial structure of a result (valuePath)

```json
{ "type": "json", "config": { "valueRef": "plugin_scan_result", "valuePath": "body.security_findings" } }
```

## Related elements

- detail-card – formatted single view
- table – tabular
