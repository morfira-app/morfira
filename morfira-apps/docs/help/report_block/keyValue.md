# Feld-Wert-Paare (`keyValue`)

> Eine zweispaltige Liste aus Beschriftung und Wert (Dokumentenkopf).

## Überblick

Ideal für Dokumentenköpfe wie „Kunde: …, Rechnungsnr.: …". `rows` ist eine Liste aus `{ label, value }`; die Werte sind token-fähig. `labelWidth` steuert die Breite der Label-Spalte.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `rows` | `rows` | Liste | – | `[]` | Paare `{ label, value }`; `value` ist token-fähig. |
| `labelWidth` | `labelWidth` | Zahl | – | `120` | Breite der Label-Spalte in pt (40–400). |
| `fontSize` | `fontSize` | Zahl | – | `10` | Schriftgröße (6–24). |
| `color` | `color` | Farbe | – | `#111827` | Textfarbe. |

## Beispiele

### Beispiel 1: Rechnungskopf

```json
{
  "id": "b1",
  "type": "keyValue",
  "rows": [
    { "label": "Kunde", "value": "${vars.kunde}" },
    { "label": "Rechnungsnr.", "value": "${vars.rechnungsnummer}" },
    { "label": "Datum", "value": "${sys.TODAY}" }
  ],
  "labelWidth": 110
}
```

## Tipps & Stolperfallen

- Für tabellarische Datensätze (mehrere Zeilen aus einer Abfrage) den `table`-Block nutzen.

## Verwandte Elemente

- table – datengetriebene Tabelle
- text – Fließtext
