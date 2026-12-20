# Text field (`input`)

> A free text input field whose value filters other elements via the reference name.

## Overview

Publishes the entered text under the element's **reference name** — other elements' data sources consume it as `${page.elements.<ref>.value}` and reload automatically on change (dependency graph). The input is **debounced** (`debounceMs`) so that not every keystroke triggers a query.

## Requirements & limits

- Without a reference name set (Properties panel), the value is unreachable for other elements.
- With `autoApply` (default), every change reloads dependent elements after the delay; inside a `form` element only on “Apply”.
- The value travels as **text** — for numeric comparisons use the `number-input`.
- A default value with `${params.<name>}` follows the URL parameter: if it is missing, the field stays empty (instead of showing the placeholder); if a button sets it again without a reload (e.g. `?vid=${row.id}`), the field takes over the value and reloads dependents. Other unresolved tokens stay visible — they more likely point to a typo.
- A non-empty default value takes effect on the first load: dependent sources calculate with it immediately. An empty field makes them wait until something is entered.
- **An empty search field shows everything:** in a SQL source, write the value with a fallback — `${page.elements.suche.value|}` (after the `|` comes the value for an empty field, here an empty string) — and build the condition like this: `WHERE (${page.elements.suche.value|} = '' OR name ILIKE '%' || ${page.elements.suche.value|} || '%')`. Without a fallback, the placeholder stays in the query. Do **not** set a space as the default value: it hides the placeholder text.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Appears above the field and names what is entered. (Group: Content, core field) |
| Default value | `config.defaultValue` | Text | – | – | Token allowed (e.g. ${params.q}). (Group: Content) |
| Placeholder | `config.placeholder` | Text | – | – | Gray example text in the empty field. Not a substitute for the label — it disappears when typing. (Group: Content, core field) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Required | `config.required` | Yes/No | – | `false` | The form cannot be submitted without an entry. (Group: Behavior, core field) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | (Group: Behavior) |
| Delay (ms) | `config.debounceMs` | Number | – | `400` | Wait time after the last input before dependent elements reload. (Group: Behavior, advanced) |
| Enter triggers | `config.submitRef` | Text | – | – | Name of a button on the same page. Enter in the field then acts like a click on it — anyone typing something doesn't have to reach for the mouse first. (Group: Behavior) |
| Scan | `config.scan` | Selection | – | – | A camera button next to the field reads barcodes (EAN, Code 128, QR). The code then appears in the field and triggers "Enter triggers" — like a handheld scanner. Works in Chrome and Edge on Android, ChromeOS and macOS; on iPad and in Firefox no button appears, but a handheld scanner still works there. Options: ``, `barcode` (Group: Behavior) |

## Examples

### Example 1: Name search (reference name `suche`)

```json
{ "type": "input", "config": { "label": "Search", "placeholder": "Name…", "debounceMs": 400 } }
```

A data source then filters with `WHERE name ILIKE ${page.elements.suche.value}` or appends the value to a relative API path (`?q=${page.elements.suche.value}`).

### Example 2: Scan an EAN with the camera (goods receipt, transcription, inventory)

```json
{ "type": "input", "config": { "label": "EAN", "placeholder": "Scan or type", "scan": "barcode", "submitRef": "artikel_suchen" } }
```

A camera button appears next to the field. A recognized code (EAN, UPC, Code 128/39, ITF, QR) then appears in the field and triggers `submitRef` — like a handheld scanner that sends Enter after the code. Works in Chrome and Edge on Android, ChromeOS, and macOS; on the iPad, in Firefox, and on Windows no button appears, and the field (and a handheld scanner) stays as it was.

## Related elements

- number-input – number filter
- toggle – yes/no filter
- dropdown – selection filter
