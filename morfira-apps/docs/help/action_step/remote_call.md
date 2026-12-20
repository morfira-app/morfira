# Remote-Aufruf (Plugin) (`remote_call`)

> Delegiert an einen skill-bereitgestellten Out-of-Process-Step (eigener Service).

## Überblick

Stufe C (AL6): Das Backend POSTet `input` (optional aus `${vars.sourceKey}`) + `params` an die deklarierte Service-URL; die Antwort landet unter `resultKey`. Die Prozessgrenze ist die Sicherheitsgrenze (capability `net:plugin:<host>`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `step` | `step` | string | ja | – | stepKey der Remote-Step-Definition (Skill). |
| `sourceKey` | `sourceKey` | string | – | – | Optionale Rows/Daten als `input`. |
| `resultKey` | `resultKey` | string | ja | – | Variable für die Antwort. |
| `params` | `params` | Objekt<string> | – | – | Token-aufgelöste Parameter. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Externer Dienst

```json
{ "type": "remote_call", "step": "geocode", "sourceKey": "adressen", "resultKey": "koordinaten" }
```

## Tipps & Stolperfallen

- Erfordert einen installierten Skill mit `remote-step`-Seam und erlaubter `net:plugin:*`-Capability.

## Verwandte Elemente

- wasm_transform – In-Process-Sandbox
- http_request – generischer HTTP-Call
