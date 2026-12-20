# Link (`link`)

> Ein Verweis auf eine interne oder externe Seite.

## Überblick

Reiner Verweis ohne Aktions-Logik. `url` ist token-fähig; `target: "_blank"` öffnet im neuen Tab; `variant: "button"` stellt den Link als Schaltfläche dar.

## Voraussetzungen & Grenzen

- Nur Navigation — soll etwas ausgeführt werden (Aktion, Event, Neuladen), ist `button` das richtige Element.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | (Fach: Inhalt) |
| Stil | `config.variant` | Auswahl | – | `link` | Optionen: `link`, `button` (Fach: Darstellung) |
| Ziel-URL | `config.url` | Text/Token | – | – | z. B. /seite oder https://… (Fach: Verhalten) |
| Ziel | `config.target` | Auswahl | – | `_self` | Optionen: `_self`, `_blank` (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Externe Doku

```json
{ "type": "link", "config": { "label": "Handbuch", "url": "https://docs.example", "target": "_blank" } }
```

### Beispiel 2: Interne Detailseite als Button

```json
{ "type": "link", "config": { "label": "Zum Kunden", "url": "/${app.APP_SLUG}/kunde?id=${params.id}", "variant": "button" } }
```

## Verwandte Elemente

- button – Schaltfläche mit Aktion
