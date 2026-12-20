# Markdown (`markdown`)

> Rendert Markdown-Text — aus der Konfiguration oder aus einer Datenspalte.

## Überblick

Dedizierter Markdown-Block. Der Inhalt kommt aus `content` (token-fähig) oder, wenn `sourceColumn` gesetzt ist, aus dieser Spalte der **ersten** Datenzeile — z. B. für in Records gespeicherte Texte.

## Voraussetzungen & Grenzen

- Ist `sourceColumn` gesetzt, hat es Vorrang; ohne Treffer bleibt der Block leer.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Markdown-Inhalt | `config.content` | Text/Token | – | – | Markdown-Text. Tokens ${…} werden aufgelöst. (Fach: Inhalt) |
| Quellspalte | `config.sourceColumn` | Text | – | – | Wenn gesetzt, kommt der Markdown-Text aus dieser Spalte der ersten Datenzeile. (Fach: Daten, fortgeschritten) |

## Beispiele

### Beispiel 1: Hinweistext

```json
{ "type": "markdown", "config": { "content": "## Hinweis\nBitte Felder vollständig ausfüllen." } }
```

### Beispiel 2: Text aus einem Record

Datenquelle liefert die Spalte `beschreibung`:

```json
{ "type": "markdown", "config": { "sourceColumn": "beschreibung" } }
```

## Verwandte Elemente

- text – Text mit Markdown-Modus
- html – HTML-Block
