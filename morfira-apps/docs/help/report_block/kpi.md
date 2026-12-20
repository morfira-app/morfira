# Kennzahl (`kpi`)

> Eine einzelne, hervorgehobene Kennzahl mit Beschriftung.

## Überblick

Zeigt einen großen Wert mit Label — etwa eine Gesamtsumme oder einen Status. `value` ist ein token-fähiger String (z. B. `${vars.gesamt}`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `label` | `label` | Text/Token | – | – | Beschriftung (token-fähig, mehrsprachig). |
| `value` | `value` | Text/Token | – | – | Anzuzeigender Wert (token-fähig). |
| `color` | `color` | Farbe | – | `#2563eb` | Akzentfarbe des Werts. |

## Beispiele

### Beispiel 1: Rechnungssumme

```json
{ "id": "b1", "type": "kpi", "label": "Gesamtbetrag", "value": "${vars.gesamt} €" }
```

## Verwandte Elemente

- callout – hervorgehobener Kasten
- table – Summenzeile in der Tabelle
