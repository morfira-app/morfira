# Bild (`image`)

> Zeigt ein Bild aus einer URL oder Datenspalte.

## Überblick

Bettet ein Bild ein; die Quelle (`src`) ist token-fähig oder kommt via `sourceColumn` aus der ersten Datenzeile. `fit` steuert die Skalierung (`contain`/`cover`/`fill`/`none`), `link` macht das Bild klickbar.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Alternativtext | `config.alt` | Text/Token | – | – | Beschreibung für Vorlesewerkzeuge und für den Fall, dass das Bild nicht lädt. (Fach: Inhalt, Kernfeld) |
| Bild-URL | `config.src` | Text/Token | – | – | Adresse des Bildes. Token erlaubt (z. B. ${row.BILD_URL}). (Fach: Daten, Kernfeld) |
| Über HTTP-Connector laden | `config.imageConnectorId` | Zahl | – | – | Kennung eines HTTP-Connectors. Ist sie gesetzt, holt der Server das Bild über diesen Connector und die Adresse oben gilt als Pfad an dessen Basis-Adresse — der Weg für Bilder fremder Dienste, die der Browser sonst nicht laden darf. (Fach: Daten) |
| Quellspalte | `config.sourceColumn` | Text | – | – | Wenn gesetzt, kommt die URL aus dieser Spalte der ersten Datenzeile. (Fach: Daten, fortgeschritten) |
| Skalierung | `config.fit` | Auswahl | – | `contain` | Optionen: `contain`, `cover`, `fill`, `none` (Fach: Darstellung) |
| Abgerundete Ecken | `config.rounded` | Ja/Nein | – | `false` | (Fach: Darstellung) |
| Verlinkung | `config.link` | Text/Token | – | – | z. B. https://… (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Logo

```json
{ "type": "image", "config": { "src": "${app.LOGO_URL}" } }
```

### Beispiel 2: Produktbild aus den Daten, verlinkt

```json
{ "type": "image", "config": { "sourceColumn": "bild_url", "fit": "cover", "rounded": true, "link": "/produkt?id=${params.id}" } }
```

## Verwandte Elemente

- pdf-preview – PDF
- iframe – externe Seite
