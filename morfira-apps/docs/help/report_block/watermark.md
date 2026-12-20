# Wasserzeichen (`watermark`)

> Ein diagonales Wasserzeichen über die ganze Seite (z. B. „ENTWURF").

## Überblick

Legt einen großen, diagonalen Text fixiert über die Seite. Typisch für „ENTWURF"/„KOPIE". `rotate` steuert den Winkel.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `text` | `text` | Text/Token | – | `ENTWURF` | Wasserzeichen-Text (token-fähig). |
| `color` | `color` | Farbe | – | `#e5e7eb` | Farbe (meist hellgrau). |
| `fontSize` | `fontSize` | Zahl | – | `72` | Schriftgröße (20–200). |
| `rotate` | `rotate` | Zahl | – | `-45` | Drehwinkel in Grad (−90 bis 90). |

## Beispiele

### Beispiel 1: Entwurfs-Stempel

```json
{ "id": "b1", "type": "watermark", "text": "ENTWURF", "rotate": -45 }
```

## Tipps & Stolperfallen

- Helle Farbe wählen, damit der Inhalt darunter lesbar bleibt.

## Verwandte Elemente

- image – Logo/Grafik
