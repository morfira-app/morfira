# Einbettung (`iframe`)

> Bettet eine externe Seite per sandboxed iframe ein.

## Überblick

Zeigt eine externe URL im Rahmen (Sandbox: standardmäßig ohne Skripte/Formulare/Popups; einzeln über `allowScripts`/`allowForms`/`allowPopups`/`allowSameOrigin` freischaltbar). `allowedDomains` begrenzt die erlaubten Ziele.

## Voraussetzungen & Grenzen

- Die Ziel-Seite muss Einbettung erlauben (X-Frame-Options/CSP) — sonst bleibt der Rahmen leer.
- `allowScripts` + `allowSameOrigin` zusammen sind nicht möglich (Sandbox-Escape-Schutz): sind beide gesetzt, gewinnen Skripte und Same-Origin wird ignoriert.
- Leeres `allowedDomains` erlaubt alle http(s)-URLs — für produktive Apps eine Domain-Liste setzen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| URL | `config.url` | Text/Token | – | – | Adresse der eingebetteten Seite. Nur Adressen unter „Erlaubte Domains“ werden geladen. (Fach: Daten, Kernfeld) |
| Höhe (px) | `config.heightPx` | Zahl | – | `400` | (Fach: Darstellung) |
| Erlaubte Domains | `config.allowedDomains` | JSON | – | – | Array, z.B. ["example.com"]. Leer = alle http(s) erlaubt. (Fach: Verhalten, Kernfeld) |
| Skripte erlauben | `config.allowScripts` | Ja/Nein | – | `false` | Sicherheit: zusammen mit Same-Origin nicht möglich — bei beiden aktiv gewinnen Skripte, Same-Origin wird ignoriert. (Fach: Verhalten, fortgeschritten) |
| Gleiche Herkunft erlauben | `config.allowSameOrigin` | Ja/Nein | – | `false` | Sicherheit: wird ignoriert, wenn zugleich Skripte erlaubt sind (Sandbox-Escape-Schutz). (Fach: Verhalten, fortgeschritten) |
| Formulare erlauben | `config.allowForms` | Ja/Nein | – | `false` | (Fach: Verhalten, fortgeschritten) |
| Popups erlauben | `config.allowPopups` | Ja/Nein | – | `false` | (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Externes Dashboard

```json
{ "type": "iframe", "config": { "url": "https://status.example", "heightPx": 600, "allowedDomains": ["status.example"] } }
```

## Verwandte Elemente

- html – eigenes Markup
- pdf-preview – PDF einbetten
