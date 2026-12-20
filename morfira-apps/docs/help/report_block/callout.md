# Hinweis-Kasten (`callout`)

> Ein farbig hinterlegter Hinweis- oder Summen-Kasten.

## Überblick

Hebt eine Information optisch hervor (z. B. Zahlungshinweis, Gesamtsumme). `title` und `content` sind token-fähig; `background`, `borderColor` und `color` bestimmen die Farbgebung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `title` | `title` | Text/Token | – | – | Kasten-Titel (token-fähig). |
| `content` | `content` | Text/Token | – | – | Kasten-Inhalt (token-fähig). |
| `background` | `background` | Farbe | – | `#eff6ff` | Hintergrundfarbe. |
| `borderColor` | `borderColor` | Farbe | – | `#3b82f6` | Rahmenfarbe. |
| `color` | `color` | Farbe | – | `#1e3a8a` | Textfarbe. |
| `fontSize` | `fontSize` | Zahl | – | `10` | Schriftgröße (6–24). |

## Beispiele

### Beispiel 1: Zahlungshinweis

```json
{ "id": "b1", "type": "callout", "title": "Zahlungsziel", "content": "Bitte bis ${vars.faellig_am} überweisen." }
```

## Verwandte Elemente

- kpi – einzelne Kennzahl
- text – Fließtext
