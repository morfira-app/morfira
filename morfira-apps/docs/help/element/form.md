# Formular / Filter (`form`)

> Gruppiert Eingabe-Elemente zu einem Filter- oder Eingabeformular mit gemeinsamem „Anwenden".

## Überblick

Bündelt Eingaben (Dropdowns, Datumsfelder …) über deren Element-IDs in `children` und wendet sie gemeinsam an: Innerhalb des Formulars lösen Änderungen **kein** sofortiges Neuladen aus (auch bei `autoApply`) — erst der „Anwenden"-Button (`applyLabel`) stößt abhängige Elemente an.

## Voraussetzungen & Grenzen

- Breite der Kinder: `slotSpan` (1–12, Zwölftel) **am Kind**. In `column` stehen Kinder, deren Zwölftel zusammen 12 ergeben, nebeneinander; in `grid` belegt ein Kind denselben Anteil der Spalten (6 von 12 = halb), in `row` dieselbe Grundbreite. Ohne `slotSpan` wie bisher (ADR 0370).
- `children` ist ein Array numerischer Element-IDs — ohne `children` bleibt das Formular leer.
- Die Kind-Eingaben publizieren weiterhin unter ihren eigenen Referenznamen (`${page.elements.<ref>.value}`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Überschrift über dem Formular. (Fach: Inhalt, Kernfeld) |
| Kind-Elemente | `config.children` | JSON | – | – | Gruppierte Eingaben — sie lösen erst beim Anwenden ein Neuladen aus. Im Editor über die Karte pflegen oder auf der Leinwand hineinziehen. Gespeichert als Array von Element-IDs, z. B. [12, 13]. (Fach: Inhalt, Kernfeld) |
| Beschriftung „Anwenden“ | `config.applyLabel` | Text/Token | – | – | z. B. Anwenden (Fach: Inhalt) |
| Beschriftung „Zurücksetzen“ | `config.resetLabel` | Text/Token | – | – | z. B. Zurücksetzen nur wenn `showReset` = `true` (Fach: Inhalt, fortgeschritten) |
| Anordnung | `config.layout` | Auswahl | – | `row` | Anordnung der Felder: untereinander, nebeneinander oder im Raster. Optionen: `row`, `column`, `grid` (Fach: Darstellung, Kernfeld) |
| Zurücksetzen-Knopf zeigen | `config.showReset` | Ja/Nein | – | `true` | (Fach: Darstellung) |
| Raster-Spalten | `config.gridCols` | Zahl | – | `3` | Nur bei Anordnung = Raster. (Fach: Darstellung, fortgeschritten) |
| Abstand (px) | `config.gap` | Zahl | – | `12` | (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Filterleiste (Eingaben mit den IDs 12 und 13)

```json
{ "type": "form", "config": { "children": [12, 13], "layout": "row", "applyLabel": "Anwenden", "showReset": true } }
```

## Vertiefung

<details>
<summary>Anti-Beispiel: submitLabel</summary>

So **nicht** — der Anwenden-Text heißt `applyLabel` (`submitLabel` gibt es nur beim `record-form`):

```jsonc
{ "type": "form", "config": { "submitLabel": "Anwenden" } }
```

</details>

## Verwandte Elemente

- datepicker / dropdown / multiselect – Eingaben
- record-form – Datensatz-CRUD
