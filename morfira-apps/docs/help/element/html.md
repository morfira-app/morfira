# HTML (`html`)

> Rendert einen HTML-Block — bereinigt mit DOMPurify (XSS-sicher).

## Überblick

Rendert token-aufgelöstes HTML, das vor der Anzeige mit **DOMPurify bereinigt** wird — Skripte/Event-Handler werden entfernt. Damit ist es auch für Inhalte mit Datenanteilen geeignet; anders als der `html`-Modus des `text`-Elements setzt es Token-Werte **als HTML** ein.

## Voraussetzungen & Grenzen

- DOMPurify entfernt `<script>`, `on*`-Handler & Co. — interaktives Markup funktioniert hier bewusst nicht; dafür `iframe` (sandboxed) verwenden.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| HTML-Inhalt | `config.content` | Text/Token | – | – | Wird mit DOMPurify bereinigt (XSS-sicher). Tokens ${…} werden aufgelöst. (Fach: Inhalt) |

## Beispiele

### Beispiel 1: Eigenes Markup

```json
{ "type": "html", "config": { "content": "<b>Hinweis:</b> ${vars.text}" } }
```

## Verwandte Elemente

- text – Text/Markdown (html-Modus dort unbereinigt)
- markdown – Markdown
- iframe – externe Einbettung
