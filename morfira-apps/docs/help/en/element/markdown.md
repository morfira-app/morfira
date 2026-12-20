# Markdown (`markdown`)

> Renders Markdown text — from the configuration or from a data column.

## Overview

A dedicated Markdown block. The content comes from `content` (supports tokens) or, if `sourceColumn` is set, from that column of the **first** data row — e.g., for texts stored in records.

## Requirements & limits

- If `sourceColumn` is set, it takes precedence; without a match, the block stays empty.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Markdown content | `config.content` | Text/token | – | – | Markdown text. Tokens ${…} are resolved. (Group: Content) |
| Source column | `config.sourceColumn` | Text | – | – | If set, the Markdown text comes from this column of the first data row. (Group: Data, advanced) |

## Examples

### Example 1: Notice text

```json
{ "type": "markdown", "config": { "content": "## Note\nPlease fill in all fields." } }
```

### Example 2: Text from a record

The data source delivers the column `beschreibung`:

```json
{ "type": "markdown", "config": { "sourceColumn": "beschreibung" } }
```

## Related elements

- text – text with Markdown mode
- html – HTML block
