# Überschrift (`heading`)

> Eine Abschnitts-Überschrift in drei Größenstufen.

## Überblick

Strukturiert den Bericht in Abschnitte. `content` ist token-fähig (z. B. `${vars.titel}`) und kann ein `$i18n`-Locale-Objekt sein. `level` bestimmt die Größe (1 = größte).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `content` | `content` | Text/Token | – | – | Überschriftstext (token-fähig, mehrsprachig via $i18n). |
| `level` | `level` | Zahl | – | `1` | 1, 2 oder 3 — Größenstufe. |
| `align` | `align` | Auswahl | – | `left` | `left` · `center` · `right`. |
| `color` | `color` | Farbe | – | `#111827` | Textfarbe (Hex). |

## Beispiele

### Beispiel 1: Rechnungs-Titel

Ein Bericht beginnt mit einer großen Überschrift:

```json
{ "id": "b1", "type": "heading", "content": "Rechnung ${vars.rechnungsnummer}", "level": 1, "align": "center" }
```

## Tipps & Stolperfallen

- Für Lauftexte besser den `text`-Block nutzen — `heading` ist nur für kurze Titel gedacht.

## Verwandte Elemente

- text – Fließtext unter einer Überschrift
- divider – Trennlinie zur optischen Gliederung
