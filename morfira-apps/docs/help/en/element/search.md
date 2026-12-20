# Search (`search`)

> A search field over the app records (record store) with a result list.

## Overview

Searches the tables of the app named in `collections` (comma-separated; empty = all) and shows hits with `displayField` as the title. With `linkTemplate`, a click on a hit navigates — tokens: `${record_key}`, `${collection}` and the data fields.

## Requirements & limits

- Searches exclusively the app record store — external sources (SQL connector/API) are not searched.
- The element publishes no value for other elements — it shows hits and navigates; for “search term filters a table”, use an input element with a reference name instead.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Placeholder | `config.placeholder` | Text/token | – | – | e.g. Search … (Group: Content) |
| Tables | `config.collections` | Text | – | – | Comma-separated. Empty → search all tables of the app. (Group: Data) |
| Display field | `config.displayField` | Text | – | – | Data field shown as the title for each hit (default: record_key). (Group: Data) |
| Max. hits | `config.maxResults` | Number | – | `25` | (Group: Order) |
| Link | `config.linkTemplate` | Text/token | – | – | Optional navigation target when clicking a hit. Tokens: ${record_key}, ${collection} and data fields. (Group: Behavior, advanced) |

## Examples

### Example 1: Contact search with a jump to the detail page

```json
{ "type": "search", "config": { "collections": "kontakte", "displayField": "name", "linkTemplate": "/kontakt?record_key=${record_key}" } }
```

## Related elements

- table – filtered list
- saved-views – saved filters
