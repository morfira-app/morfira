# Vergleich (`comparison`)

> Stellt zwei Werte gegenüber (z. B. Soll/Ist, Vorjahr/Aktuell) inkl. Differenz.

## Überblick

Liest `currentColumn` (Standard `current`) und `previousColumn` (Standard `previous`) aus der ersten Datenzeile und zeigt die Abweichung als Prozent oder Absolutwert (`deltaFormat`). `invert` dreht die Bewertung um, wenn niedriger besser ist (z. B. Kosten).

## Voraussetzungen & Grenzen

- Die Vergleichs-Spalte heißt `previousColumn` — nicht `baselineColumn`.
- Die Datenquelle liefert beide Werte in **einer** Zeile.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Benennt, was verglichen wird (z. B. „Umsatz gegen Vormonat“). (Fach: Inhalt, Kernfeld) |
| Aktuell-Spalte | `config.currentColumn` | Text | – | `current` | Spalte mit dem aktuellen Wert. (Fach: Daten, Kernfeld) |
| Vorher-Spalte | `config.previousColumn` | Text | – | `previous` | Spalte mit dem Vergleichswert. Die Differenz beider ergibt die Veränderung. (Fach: Daten, Kernfeld) |
| Delta-Format | `config.deltaFormat` | Auswahl | – | `percent` | Optionen: `percent`, `absolute` (Fach: Darstellung) |
| Präfix | `config.prefix` | Text | – | – | (Fach: Darstellung, fortgeschritten) |
| Suffix | `config.suffix` | Text | – | – | z. B.  € (Fach: Darstellung, fortgeschritten) |
| Niedriger = besser | `config.invert` | Ja/Nein | – | `false` | (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Umsatz vs. Vorjahr

```json
{ "type": "comparison", "config": { "label": "Umsatz", "currentColumn": "ist", "previousColumn": "vorjahr", "suffix": " €", "deltaFormat": "percent" } }
```

### Beispiel 2: Kosten (niedriger = besser)

```json
{ "type": "comparison", "config": { "label": "Kosten", "currentColumn": "ist", "previousColumn": "plan", "invert": true, "deltaFormat": "absolute" } }
```

## Verwandte Elemente

- kpi – Einzelwert
- chart – Reihenvergleich
