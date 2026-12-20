# Aufzählung (`list`)

> Eine gepunktete oder nummerierte Liste.

## Überblick

Stellt `items` als Bullet- oder nummerierte Liste dar. Jeder Eintrag ist token-fähig und mehrsprachig. `ordered` schaltet zwischen Punkten und Nummern um.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `items` | `items` | Liste | – | `[]` | Einträge (token-fähig, mehrsprachig). |
| `ordered` | `ordered` | Ja/Nein | – | `false` | true = nummeriert, false = gepunktet. |
| `fontSize` | `fontSize` | Zahl | – | `11` | Schriftgröße (6–24). |
| `color` | `color` | Farbe | – | `#111827` | Textfarbe. |

## Beispiele

### Beispiel 1: Leistungsumfang

```json
{ "id": "b1", "type": "list", "ordered": true, "items": ["Beratung", "Umsetzung", "Schulung"] }
```

## Verwandte Elemente

- text – Fließtext
- keyValue – Feld-Wert-Paare
