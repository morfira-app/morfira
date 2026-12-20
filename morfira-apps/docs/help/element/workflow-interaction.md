# User-Interaktion (`workflow-interaction`)

> Rendert die editierbare Interaktionsseite eines `user_interaction`-Workflow-Steps.

## Überblick

Die Seite einer Aufgabe (`user_interaction`-Schritt): zeigt die Felder, die der Schritt festlegt — sehen, ändern, ausfüllen, Dateien hochladen, Raster bearbeiten —, speichert Entwürfe zwischen und gibt frei oder gibt zurück. Das Ergebnis reist als `vars[outputKey]` zurück in den Lauf. Ein Schritt ohne Felder erscheint als Raster wie bisher. Daneben dürfen auf der Seite beliebige Elemente stehen: Sie lesen die Aufgabe über eine Datenquelle `workflow-task`, und Eingabe-Elemente liefern Feldwerte über `fieldRefs`.

## Voraussetzungen & Grenzen

- Das Element erwartet den Lauf über den URL-Parameter `runId` — der Absprung kommt typischerweise aus `workflow-status` (dort `interactionPageSlug` auf diese Seite zeigen lassen).
- Die Zuweisung wird serverseitig erzwungen — Unbeteiligte sehen den Vorgang nicht.
- Auch die Eingaben prüft der Server: Nur-Lese-Spalten behalten die Werte aus dem Lauf, Zeilen kommen nur hinzu oder fallen weg, wenn der Schritt es erlaubt, und jede bearbeitbare Zelle muss ihre Regeln erfüllen (Pflicht, Zahl, Grenzen, Auswahlwerte, Muster). Was er beanstandet, markiert das Element an der Zelle.
- Ausgeliefert werden nur die Felder des Schritts, nie die übrigen Variablen des Laufs. Eine Datei steht nur zum Herunterladen bereit, solange die Aufgabe sie zeigt.
- `fieldRefs` nimmt den Wert aus dem genannten Element erst beim Absenden; das Feld erscheint dann nicht noch einmal im Formular. Geprüft wird er am Server wie jede Eingabe.
- Unter dem Formular ein Feld für die Begründung; verlangt der Schritt sie (`requireComment`), erzwingt der Server sie. Sie steht im Protokoll des Laufs und — mit `commentKey` — in einer Variable.
- Eine Gruppenaufgabe übernimmt, wer „Übernehmen“ klickt oder zuerst zwischenspeichert; danach bearbeitet nur er sie, die anderen sehen „in Bearbeitung durch …“. „Zurückgeben“ gibt sie wieder frei. Eine Frist (`dueHours` am Schritt) steht über dem Formular, rot, sobald sie verstrichen ist.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Leer = Name des Workflows. (Fach: Inhalt) |
| Leer-Text | `config.emptyText` | Text/Token | – | – | Angezeigt, wenn keine Zeilen vorhanden sind. (Fach: Inhalt) |
| Felder aus anderen Elementen | `config.fieldRefs` | JSON | – | – | Für Aufgaben mit Feldern: Je Feld das Element dieser Seite, dessen Wert eingetragen wird — z. B. {"rabatt": "rabatt_eingabe"}. Das Feld erscheint dann nicht noch einmal im Formular; der Server prüft den Wert wie jede andere Eingabe. (Fach: Daten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Vor dem Ablehnen bestätigen | `config.confirm` | Ja/Nein | – | `true` | Vor dem Ablehnen/Zurückgeben eine Rückfrage anzeigen. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Interaktionsseite

```json
{ "type": "workflow-interaction", "config": { "confirm": true } }
```

### Beispiel 2: Rabatt aus einem eigenen Eingabefeld

```jsonc
// Element „rabatt_eingabe“ (number-input) steht frei auf der Seite
{ "type": "workflow-interaction", "config": { "fieldRefs": { "rabatt": "rabatt_eingabe" } } }
```

### Beispiel 3: Kunde der Aufgabe in einer Detailkarte

```jsonc
// Datenquelle der Karte: { "type": "workflow-task" } — eine Zeile mit allen Feldern
// Text daneben: ${page.elements.aufgabe.value.kunde}
```

## Verwandte Elemente

- workflow-status – Absprung hierher
- approval-inbox – reine Freigabe
