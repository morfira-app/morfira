[English](OCR.md) · **Deutsch**

# Scans lesbar machen (Texterkennung)

Ein PDF **ohne Textebene** — ein Scan, ein Foto einer Seite — enthält für den Kern keinen Text. Bis
2026-09 wurde es still als leeres Dokument aufgenommen: nichts eingebettet, nie ein Treffer, keine
Meldung. Seit ADR-027 scheitert die Aufnahme stattdessen sichtbar, mit dem Hinweis auf diese Seite.

## Wann Sie das brauchen

Nur, wenn Sie Scans in die Wissensbasis geben. Digitale PDFs (aus Word, aus einem Programm
exportiert) tragen ihre Textebene mit und brauchen keine Texterkennung.

## Was es kostet

| | |
|---|---|
| Abbild-Zuwachs | **176 MB** gemessen (630 MB → 806 MB): Tesseract, deutsches und englisches Sprachpaket, Orientierungsdaten, Poppler |
| Zeit je Seite | rund **1,5 s** bei 200 dpi (gemessen auf 4 Kernen) |
| Güte | rund **85 %** der Wörter, auch bei gedrehtem Tabellentext |

## Einschalten

1. **Abbild mit Texterkennung bauen:**
   ```bash
   docker build --build-arg OCR=1 -f backend/Dockerfile -t morfira-core-backend .
   ```
2. **Plugin aktivieren** — Verwaltung → Plugins → `ocr_parser` → aktiv.

Fehlen die Systemwerkzeuge, lässt sich das Plugin **nicht** aktivieren: Die Anfrage wird mit
`422 PLUGIN_NOT_LOADABLE` abgelehnt und nennt das fehlende Paket (ADR-023 — aktiv heißt geladen).

## Was die Texterkennung an der Notiz hinterlässt

Jeder so gelesene Abschnitt trägt `extraction: "ocr"` in seinen Metadaten. Erkannter Text ist nicht
dasselbe wie geschriebener; wer ihn später liest, soll wissen, dass ein Fehler auch ein Lesefehler
sein kann.

## Grenzen

- Höchstens 50 Seiten je Dokument (linear in der Zeit — ein 300-Seiten-Scan blockierte sonst die
  Aufnahme).
- Deutsch und Englisch. Weitere Sprachen: das entsprechende `tesseract-ocr-<sprache>`-Paket ins
  Abbild aufnehmen und im Plugin die Sprachliste erweitern.
- Handschrift kann Tesseract nicht.
