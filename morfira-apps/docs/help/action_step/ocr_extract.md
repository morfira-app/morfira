# OCR-Text (Scan) (`ocr_extract`)

> Zieht reinen Text aus einem Dokument (Bild via OCR, digitale PDFs via Textebene).

## Überblick

Quelle der Bytes ist `resourceId` **oder** `sourceKey` (base64) + `mimeType`. Bilder werden per Tesseract erkannt, digitale PDFs über ihre Textebene gelesen. `languages` setzt die OCR-Sprachen. Ein **reines Scan-PDF** ohne Textebene wird lokal gerastert und Seite für Seite per Tesseract erkannt; leere Seiten filtert `blankThreshold`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `resourceId` | `resourceId` | string | – | – | Ressourcen-ID (Alternative zu `sourceKey`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable mit base64-Bytes (braucht `mimeType`). |
| `mimeType` | `mimeType` | string | – | – | MIME-Typ bei `sourceKey`. |
| `languages` | `languages` | string[] | – | `deu, eng` | OCR-Sprachen (Tesseract). |
| `blankThreshold` | `blankThreshold` | number | – | `0.985` | Anteil heller Pixel, ab dem eine gerasterte Scan-Seite als leer übersprungen wird. |
| `resultKey` | `resultKey` | string | ja | – | Variable für den erkannten Text. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Beleg lesen

```json
{ "type": "ocr_extract", "resourceId": "${vars.belegId}", "languages": ["deu"], "resultKey": "text" }
```

## Verwandte Elemente

- e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten
- load_resource – Bytes laden
- ai_vision_extract – strukturierte Felder
- ai_extract – Felder aus Text
