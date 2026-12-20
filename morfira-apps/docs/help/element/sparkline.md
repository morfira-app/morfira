# Sparkline (`sparkline`)

> Ein kompakter Mini-Verlauf (Linie) ohne Achsen — ideal in Karten/Tabellen.

## Überblick

Zeigt den Verlauf von `valueColumn` (Standard `value`) über **alle** Datenzeilen als kleine Linie oder Fläche (`variant`); `showLast` blendet den letzten Wert als Zahl ein.

## Voraussetzungen & Grenzen

- Die Datenquelle liefert die Reihe bereits in der gewünschten Reihenfolge (z. B. `ORDER BY datum`) — das Element sortiert nicht.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | (Fach: Inhalt) |
| Wertespalte | `config.valueColumn` | Text | – | `value` | z. B. value (Fach: Daten) |
| Stil | `config.variant` | Auswahl | – | `line` | Optionen: `line`, `area` (Fach: Darstellung) |
| Farbe | `config.color` | Farbe | – | – | (Fach: Darstellung) |
| Letzten Wert zeigen | `config.showLast` | Ja/Nein | – | `true` | (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Umsatz-Trend (letzte 30 Tage)

Datenquelle: `SELECT datum, umsatz AS wert FROM umsaetze ORDER BY datum`

```json
{ "type": "sparkline", "config": { "valueColumn": "wert", "variant": "area", "label": "30-Tage-Trend" } }
```

## Verwandte Elemente

- chart – volles Diagramm
- kpi – Einzelwert
- metric-group – KPIs
