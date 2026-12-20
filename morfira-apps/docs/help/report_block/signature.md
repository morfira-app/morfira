# Unterschriftslinie (`signature`)

> Eine Unterschriftslinie mit Beschriftung (Verträge/Formulare).

## Überblick

Zeichnet eine Linie zum Unterschreiben mit darunterliegendem Label. `width` steuert die Linienlänge, `align` die Position.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `label` | `label` | Text/Token | – | – | Beschriftung unter der Linie (token-fähig). |
| `align` | `align` | Auswahl | – | `left` | `left` · `center` · `right`. |
| `width` | `width` | Zahl | – | `220` | Linienlänge in pt (80–500). |

## Beispiele

### Beispiel 1: Unterschriftsfeld

```json
{ "id": "b1", "type": "signature", "label": "Ort, Datum, Unterschrift", "width": 260 }
```

## Verwandte Elemente

- spacer – Abstand davor
- columns – zwei Unterschriften nebeneinander
