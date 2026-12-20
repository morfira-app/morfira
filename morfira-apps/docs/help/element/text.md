# Text (`text`)

> Zeigt einen (token-aufgelösten) Text — wahlweise als Plaintext, Markdown oder HTML.

## Überblick

Das einfachste Anzeige-Element. `content` ist token-fähig (`${page.params.x}`, `${user.NAME}` …); `renderMode` schaltet zwischen Text, Markdown und HTML um.

## Voraussetzungen & Grenzen

- Der `html`-Modus ist für **selbst geschriebenes** HTML: Eingesetzte Token-Werte werden maskiert (sie erscheinen als Text, nie als Markup), und das Ergebnis wird mit DOMPurify bereinigt. Soll HTML **aus Daten** erscheinen, das `html`-Element nehmen.
- Ausrichtung/Schriftgröße/Farbe laufen über `style.*` (`style.align`, `style.fontSize`, `style.color`), nicht über eigene Top-Level-Felder.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Inhalt | `config.content` | Text/Token | – | – | z. B. Text oder ${token}… (Fach: Inhalt) |
| Format | `config.renderMode` | Auswahl | – | `text` | Optionen: `text`, `markdown`, `html` (Fach: Inhalt) |
| Ausrichtung | `config.style.align` | Auswahl | – | – | Optionen: `left`, `center`, `right` (Fach: Darstellung) |
| Schriftgröße | `config.style.fontSize` | Text | – | – | z. B. 14px (Fach: Darstellung, fortgeschritten) |
| Textfarbe | `config.style.color` | Farbe | – | – | (Fach: Darstellung, fortgeschritten) |
| Eigenes CSS | `config.style.customCss` | Text | – | – | Zusätzliche CSS-Regeln für diesen Textblock (z. B. line-height: 1.8). Wirkt nur auf dieses Element. (Fach: Darstellung, fortgeschritten) |
| Innenabstand | `config.style.padding` | Text | – | – | CSS-Abstand innerhalb des Textblocks, z. B. 12px oder 8px 16px. (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Begrüßung

```json
{ "type": "text", "config": { "content": "Willkommen, ${user.NAME}!" } }
```

### Beispiel 2: Zentrierter Hinweis in Markdown

```json
{ "type": "text", "config": { "content": "**Wartung** am ${sys.TODAY}", "renderMode": "markdown", "style": { "align": "center" } } }
```

## Tipps & Stolperfallen

- Für reine Markdown-Dokumente das dedizierte `markdown`-Element nutzen.

## Verwandte Elemente

- markdown – eigener Markdown-Block
- html – bereinigter HTML-Block
- computed – berechneter Wert
