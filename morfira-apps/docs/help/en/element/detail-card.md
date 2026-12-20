# Detail card (`detail-card`)

> Shows a single record as a labeled list of fields.

## Overview

Shows one data row (`rowIndex`, default 0) as a field-value card. `fields` selects and labels the fields (`[{ column, label }]`); empty = all columns of the row.

## Requirements & limits

- The field key per entry is called `column` (not `field`).
- Typical detail flow: the data source filters via `${params.…}` to exactly one record.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | (Group: Content) |
| Fields | `config.fields` | JSON | – | – | Array: [{"column":"name","label":"Name"}]. Empty = all columns of the row. (Group: Data) |
| Data row | `config.rowIndex` | Number | – | `0` | (Group: Data, advanced) |

## Examples

### Example 1: Customer details

```json
{ "type": "detail-card", "config": { "title": "Customer", "fields": [ { "column": "name", "label": "Name" }, { "column": "email", "label": "E-Mail" } ] } }
```

## Related elements

- table – list
- record-form – editing
- json – raw view
