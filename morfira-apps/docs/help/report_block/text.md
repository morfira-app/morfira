# Text (`text`)

> Ein Fließtext-Absatz mit Schrift- und Ausrichtungsoptionen.

## Überblick

Der Standard-Textblock für Absätze. `content` ist token-fähig und mehrsprachig (`$i18n`). Über `fontSize`, `bold`, `italic`, `align` und `color` wird die Darstellung gesteuert.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `content` | `content` | Text/Token | – | – | Absatztext (token-fähig, mehrsprachig). |
| `fontSize` | `fontSize` | Zahl | – | `11` | Schriftgröße in pt (6–72). |
| `bold` | `bold` | Ja/Nein | – | `false` | Fettdruck. |
| `italic` | `italic` | Ja/Nein | – | `false` | Kursiv. |
| `align` | `align` | Auswahl | – | `left` | `left` · `center` · `right`. |
| `color` | `color` | Farbe | – | `#111827` | Textfarbe (Hex). |

## Beispiele

### Beispiel 1: Anschreiben mit Token

```json
{ "id": "b1", "type": "text", "content": "Sehr geehrte/r ${vars.kunde},\nanbei Ihre Rechnung.", "fontSize": 11 }
```

## Tipps & Stolperfallen

- Zeilenumbrüche im Text werden übernommen.
- Für Listen den `list`-Block verwenden, für Feldpaare den `keyValue`-Block.

## Verwandte Elemente

- heading – Überschrift
- keyValue – Feld-Wert-Paare
- callout – hervorgehobener Kasten
