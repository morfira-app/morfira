# Workflow starten (`workflow-trigger`)

> Ein Button/Formular, das einen Workflow mit optionalen Start-Variablen auslöst.

## Überblick

Startet den Workflow `workflowId` manuell. `payloadFields` blendet Eingabefelder ein, deren Werte als Start-`vars` in den Lauf reisen; `pollStatus` verfolgt den Run-Status nach dem Start.

## Voraussetzungen & Grenzen

- `payloadFields`-Einträge sind `{ key, label, placeholder?, defaultValue? }` — der `key` wird im Workflow zu `${vars.<key>}`. Ein `defaultValue` mit Token zeigt das Feld aufgelöst und folgt der Seite (etwa der gewählten Zeile); solange ein Token keinen Wert hat, bleibt das Feld leer.
- Nur der `defaultValue` eines Feldes darf `${…}`-Tokens tragen (z. B. `${page.elements.kunde.value}` oder `${flow.SCHRITT}`): Er wird **beim Start im Browser** gegen den Seiten-Kontext aufgelöst — der Workflow läuft danach mit den eingefrorenen Werten weiter. Eingetippte Werte und URL-Parameter reisen als Text: Ein getipptes `${…}` bleibt wörtlich stehen (ADR 0185).
- `defaultValue` belegt ein Feld vor, solange nichts eingetippt wurde; enthält es ein Token, wird es erst beim Start aufgelöst (im Eingabefeld bleibt das Token sichtbar). Wer das Feld bearbeitet, ersetzt die Vorlage durch seinen Text.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Überschrift über dem Auslöser. (Fach: Inhalt, Kernfeld) |
| Beschreibung | `config.description` | Text/Token | – | – | (Fach: Inhalt) |
| Beschriftung des Knopfs | `config.buttonLabel` | Text/Token | – | – | Aufschrift des Knopfs, der den Workflow startet. (Fach: Inhalt, Kernfeld) |
| Workflow | `config.workflowId` | Zahl | – | – | ID des zu startenden Workflows. Pflicht. (Fach: Daten, Kernfeld) |
| Eingabefelder | `config.payloadFields` | JSON | – | – | Array: [{"key":"MONAT","label":"Monat","placeholder":"2026-05","defaultValue":"${page.elements.monat.value}"}]. Werte reisen als Variablen; Tokens werden beim Start aufgelöst. (Fach: Daten, fortgeschritten) |
| Datensatz: Tabelle | `config.subjectCollection` | Text | – | – | Bindet den Lauf an einen Datensatz dieser App — Tabelle (z. B. angebote). Zusammen mit dem Schlüssel. (Fach: Daten, fortgeschritten) |
| Datensatz: Schlüssel | `config.subjectKey` | Text/Token | – | – | Schlüssel des Datensatzes, z. B. ${params.id} oder ${page.elements.tabelle.value.record_key}. Wird beim Start aufgelöst. (Fach: Daten, fortgeschritten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Vor dem Ausführen bestätigen | `config.confirm` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Status verfolgen | `config.pollStatus` | Ja/Nein | – | `false` | Run-Status nach Start alle 2s (max. 60s) abfragen. (Fach: Verhalten) |
| Bestätigungs-Text | `config.confirmText` | Text/Token | – | – | nur wenn `confirm` = `true` (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Monatsabschluss mit Eingabe

```json
{ "type": "workflow-trigger", "config": { "workflowId": 5, "label": "Monatsabschluss", "buttonLabel": "Starten", "payloadFields": [ { "key": "MONAT", "label": "Monat", "placeholder": "2026-07" } ], "pollStatus": true } }
```

### Beispiel 2: Seitenwert als Start-Variable (Token-Vorbelegung)

Der Workflow erhält `${vars.KUNDE}` mit dem aktuellen Wert des Auswahl-Elements `kunde` — aufgelöst beim Start:

```json
{ "type": "workflow-trigger", "config": { "workflowId": 8, "label": "Angebot erstellen", "payloadFields": [ { "key": "KUNDE", "label": "Kunde", "defaultValue": "${page.elements.kunde.value}" } ] } }
```

## Verwandte Elemente

- workflow-status – Stand
- button – generische Aktion
