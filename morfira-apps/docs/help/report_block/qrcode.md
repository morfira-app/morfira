# QR-Code (`qrcode`)

> Ein QR-Code aus einem (token-fähigen) Wert.

## Überblick

Erzeugt einen QR-Code aus `value` — z. B. eine Zahlungs-URL oder Belegnummer. Die Matrix wird direkt als Vektor gezeichnet (kein externes Bild).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `value` | `value` | Text/Token | – | – | Zu kodierender Inhalt (token-fähig). |
| `size` | `size` | Zahl | – | `120` | Kantenlänge in pt (40–400). |
| `align` | `align` | Auswahl | – | `left` | `left` · `center` · `right`. |
| `color` | `color` | Farbe | – | `#000000` | Modulfarbe. |

## Beispiele

### Beispiel 1: Zahlungslink

```json
{ "id": "b1", "type": "qrcode", "value": "https://pay.example/${vars.rechnungsnummer}", "size": 100 }
```

## Verwandte Elemente

- image – Bild
- keyValue – Feldpaare daneben
