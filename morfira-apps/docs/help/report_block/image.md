# Bild (`image`)

> Ein Bild (Logo, Grafik) als PNG oder JPEG — aus einer URL, einer eigenen Ressource oder einer Data-URL.

## Überblick

Bettet ein Bild ein — typisch ein Firmenlogo im Kopf. `src` ist eine öffentliche http(s)-URL, die Adresse einer eigenen Ressource der App (`/api/resources/…`) oder eine Data-URL (token-fähig). Der Server lädt das Bild vor dem Rendern selbst und druckt nur PNG und JPEG. Ohne `width`/`height` wird die Originalgröße verwendet.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `src` | `src` | Text/Token | – | – | Öffentliche Bild-URL, eigene Ressource (`/api/resources/…`) oder Data-URL — PNG/JPEG (token-fähig). |
| `width` | `width` | Zahl | – | – | Breite in pt (optional). |
| `height` | `height` | Zahl | – | – | Höhe in pt (optional). |
| `align` | `align` | Auswahl | – | `left` | `left` · `center` · `right`. |

## Beispiele

### Beispiel 1: Logo im Kopf

```json
{ "id": "b1", "type": "image", "src": "${app.LOGO_URL}", "width": 140, "align": "right" }
```

## Tipps & Stolperfallen

- Sehr große Bilder per `width`/`height` begrenzen, sonst sprengen sie das Seitenlayout.
- Ein Bild, das nicht geladen werden darf oder kann (lokaler Pfad, interne Adresse, SVG, nicht erreichbar), erscheint als Platzhalter „Bild nicht verfügbar“; der genaue Grund steht im Server-Protokoll.
- Ein Bild aus dem Intranet als Ressource der App hochladen, statt es über seine interne Adresse einzubinden — interne Adressen holt der Server ab Werk nicht.

## Verwandte Elemente

- watermark – diagonales Wasserzeichen
- qrcode – QR-Code
