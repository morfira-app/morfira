# Gespeicherte Ansichten (`saved-views`)

> Speichert die aktuellen Seiten-Parameter als benannte, wiederladbare Ansicht.

## Überblick

Sichert den aktuellen `params`-Zustand der Seite (URL-Query) unter einem Namen; Laden navigiert dieselbe Seite mit den gespeicherten Parametern an. `viewKey` gruppiert die Ansichten je Anwendungsfall; `allowShared` erlaubt das Teilen mit allen App-Nutzern.

## Voraussetzungen & Grenzen

- Gespeichert werden **Seiten-Parameter** (`${params.…}`, URL-Query) — reine Element-Werte (Referenznamen) sind nicht Teil der Ansicht. Filter, die als Ansicht speicherbar sein sollen, müssen also über Params laufen (z. B. `navigate`-Buttons mit Query).
- `viewKey` ist Pflicht — ohne ihn lassen sich Ansichten nicht zuordnen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | (Fach: Inhalt) |
| Ansichts-Schlüssel | `config.viewKey` | Text | – | – | Speichert den aktuellen Zustand der Seite als benannte Ansicht — Seiten-Parameter **und** das Spaltenlayout jeder Tabelle darauf (Sortierung, ausgeblendete Spalten, Breiten, Reihenfolge, gesetzte Filter). Eine geteilte Ansicht sehen alle Nutzer der App; das Laden setzt das Layout auf den gespeicherten Stand. Ohne geteilte Ansicht bleibt sie privat. (Fach: Daten) |
| Teilen erlauben | `config.allowShared` | Ja/Nein | – | `true` | Erlaubt es, eine Ansicht für alle App-Nutzer sichtbar zu speichern. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Ansichten-Leiste

```json
{ "type": "saved-views", "config": { "viewKey": "rechnungen", "title": "Meine Ansichten" } }
```

## Verwandte Elemente

- table – Daten
- form – Filter
