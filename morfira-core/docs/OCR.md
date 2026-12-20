<!-- translated from OCR.de.md, sha256:7f52fbae1201 -->
**English** · [Deutsch](OCR.de.md)

# Making scans readable (text recognition)

A PDF **without a text layer** — a scan, a photo of a page — contains no text for Core. Until
2026-09 it was silently ingested as an empty document: nothing embedded, never a hit, no message.
Since ADR-027, ingestion instead fails visibly, with a pointer to this page.

## When you need this

Only if you put scans into the knowledge base. Digital PDFs (from Word, exported from an
application) carry their text layer along and need no text recognition.

## What it costs

| | |
|---|---|
| Image growth | **176 MB** measured (630 MB → 806 MB): Tesseract, German and English language packs, orientation data, Poppler |
| Time per page | around **1.5 s** at 200 dpi (measured on 4 cores) |
| Quality | around **85%** of the words, even with rotated table text |

## Turning it on

1. **Build an image with text recognition:**
   ```bash
   docker build --build-arg OCR=1 -f backend/Dockerfile -t morfira-core-backend .
   ```
2. **Activate the plugin** — Administration → Plugins → `ocr_parser` → active.

If the system tools are missing, the plugin **cannot** be activated: the request is rejected with
`422 PLUGIN_NOT_LOADABLE` and names the missing package (ADR-023 — active means loaded).

## What text recognition leaves on the note

Every section read this way carries `extraction: "ocr"` in its metadata. Recognized text is not the
same as written text; whoever reads it later should know that an error may also be a reading error.

## Limits

- At most 50 pages per document (linear in time — a 300-page scan would otherwise block
  ingestion).
- German and English. Other languages: add the corresponding `tesseract-ocr-<language>` package to
  the image and extend the language list in the plugin.
- Tesseract cannot read handwriting.
