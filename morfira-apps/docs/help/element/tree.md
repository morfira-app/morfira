# Baum (`tree`)

> Stellt hierarchische Daten als auf-/zuklappbaren Baum dar.

## Überblick

Visualisiert Hierarchien auf zwei Wegen:

- **Eltern-Bezüge** (Standard, z. B. Kategorien, Organigramm): `idField` identifiziert die Zeile, `parentField` (Standard `parent_id`) zeigt auf die Eltern-ID.
- **Pfade** (`pathField`, z. B. Notiz-Ordner, Dateilisten): Aus `"Projekte/2026"` entstehen die Ordnerknoten „Projekte" und „2026", die Zeile hängt als Blatt darunter. Ordner sind dabei **abgeleitet** — sie existieren, weil ein Pfad sie nennt, nicht als eigene Datensätze.

`labelField` liefert in beiden Fällen die Beschriftung.

## Voraussetzungen & Grenzen

- Ohne `labelField` zeigt das Element einen Hinweis statt eines Baums; dazu braucht es **entweder** `idField` **oder** `pathField`.
- **Eltern-Modus:** Wurzel-Zeilen haben ein leeres/`NULL`-`parentField`; Zeilen mit unbekannter Eltern-ID erscheinen nicht als Wurzeln.
- **Pfad-Modus:** Zeilen ohne Pfad landen in der Wurzel. Mehrfache, führende und nachlaufende Trenner werden ignoriert (`/Projekte//2026/` = `Projekte/2026`). Ist `pathField` gesetzt, wird `idField`/`parentField` nicht ausgewertet.
- Mit `itemUrl` navigiert ein Klick auf einen Eintrag mit eigener Zeile — `${row.<feld>}` kommt aus der Zeile, z. B. `?note_id=${row.id}` (bleibt auf der Seite, setzt nur den Parameter). Ordner aus dem Pfad-Modus haben keine Zeile und bleiben Ordner. Ohne `itemUrl` ist der Baum eine reine Darstellung.
- `currentValue` hebt den geöffneten Eintrag hervor (Token, z. B. `${params.note_id}`); verglichen wird mit `idField`, im Pfad-Modus mit `id`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Text, wenn leer | `config.emptyText` | Text | – | – | Steht da, wenn die Datenquelle nichts liefert. Ohne Angabe sieht man den allgemeinen Hinweis der Plattform. (Fach: Inhalt) |
| ID-Feld | `config.idField` | Text | – | – | Eltern-Modus: z. B. id (Fach: Daten, Kernfeld) |
| Pfad-Feld | `config.pathField` | Text | – | – | Pfad-Modus (Alternative zu ID-/Eltern-Feld): Spalte mit einem Pfad wie "Projekte/2026". Die Ordner werden daraus abgeleitet, die Zeile hängt als Blatt darunter. (Fach: Daten, Kernfeld) |
| Eltern-Feld | `config.parentField` | Text | – | `parent_id` | z. B. parent_id (Fach: Daten) |
| Beschriftungs-Feld | `config.labelField` | Text | – | – | Feld, dessen Wert als Beschriftung eines Knotens erscheint. (Fach: Daten, Kernfeld) |
| Pfad-Trenner | `config.pathSeparator` | Text | – | `/` | Trennzeichen des Pfads. (Fach: Daten, fortgeschritten) |
| Aufgeklappt starten | `config.defaultExpanded` | Ja/Nein | – | `true` | (Fach: Darstellung) |
| Geöffneten Eintrag hervorheben | `config.currentValue` | Text/Token | – | – | Kennung des gerade geöffneten Eintrags — verglichen mit dem ID-Feld, im Pfad-Modus mit id. (Fach: Darstellung) |
| Beim Klick öffnen | `config.itemUrl` | Text/Token | – | – | Ziel beim Klick auf einen Eintrag. ${row.<feld>} kommt aus der Zeile; eine Adresse, die mit ? beginnt, bleibt auf der Seite und setzt nur den Parameter. Ordner sind keine Sprungziele. Leer = der Baum ist eine reine Darstellung. (Fach: Verhalten, Kernfeld) |

## Beispiele

### Beispiel 1: Kategorien

```json
{ "type": "tree", "config": { "idField": "id", "parentField": "parent_id", "labelField": "name", "defaultExpanded": true } }
```

### Beispiel 2: Notiz-Ordner (Pfad-Modus)

```json
{ "type": "tree", "config": { "pathField": "folder", "labelField": "title", "defaultExpanded": true } }
```

Zeilen wie `{ "title": "Plan", "folder": "Projekte/2026" }` ergeben `Projekte › 2026 › Plan`; eine Zeile ohne `folder` steht direkt in der Wurzel.

## Verwandte Elemente

- table – flach
- kanban – Spaltenboard
