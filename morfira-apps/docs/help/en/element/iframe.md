# Embed (`iframe`)

> Embeds an external page via a sandboxed iframe.

## Overview

Shows an external URL in a frame (sandbox: by default without scripts/forms/popups; can be enabled individually via `allowScripts`/`allowForms`/`allowPopups`/`allowSameOrigin`). `allowedDomains` limits the permitted targets.

## Requirements & limits

- The target page must allow embedding (X-Frame-Options/CSP) — otherwise the frame stays empty.
- `allowScripts` + `allowSameOrigin` together are not possible (sandbox-escape protection): if both are set, scripts win and same-origin is ignored.
- An empty `allowedDomains` allows all http(s) URLs — set a domain list for production apps.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| URL | `config.url` | Text/token | – | – | Address of the embedded page. Only addresses under "Allowed domains" are loaded. (Group: Data, core field) |
| Height (px) | `config.heightPx` | Number | – | `400` | (Group: Appearance) |
| Allowed domains | `config.allowedDomains` | JSON | – | – | Array, e.g. ["example.com"]. Empty = all http(s) allowed. (Group: Behavior, core field) |
| Allow scripts | `config.allowScripts` | Yes/No | – | `false` | Security: not possible together with same origin — if both are on, scripts win and same origin is ignored. (Group: Behavior, advanced) |
| Allow same origin | `config.allowSameOrigin` | Yes/No | – | `false` | Security: ignored if scripts are also allowed (sandbox escape protection). (Group: Behavior, advanced) |
| Allow forms | `config.allowForms` | Yes/No | – | `false` | (Group: Behavior, advanced) |
| Allow popups | `config.allowPopups` | Yes/No | – | `false` | (Group: Behavior, advanced) |

## Examples

### Example 1: External dashboard

```json
{ "type": "iframe", "config": { "url": "https://status.example", "heightPx": 600, "allowedDomains": ["status.example"] } }
```

## Related elements

- html – custom markup
- pdf-preview – embed a PDF
