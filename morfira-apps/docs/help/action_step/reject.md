# Abweisen (`reject`)

> Beendet den Lauf fachlich mit einer Meldung an die Nutzerin — alles wird zurückgerollt, Formular und Knopf zeigen die Meldung und behalten die Eingaben.

## Überblick

Der Weg, mit dem eine Aktion „nein" sagt: hinter eine `condition` gesetzt, prüft der Ablauf eine Regel (Grenzwert überschritten, Status passt nicht, Entwurf schon vorhanden) und weist ab. Der Lauf endet mit `status: "rejected"` — **kein** Fehler im Monitoring, kein roter „Aktion fehlgeschlagen"-Toast, sondern die Meldung selbst als Hinweis. Ein `record-form` zeigt sie unter dem Knopf und leert die Felder nicht. `onError` greift nicht (eine Absage zu wiederholen oder zu überspringen hebt die Regel auf); ein `try`-Schritt fängt sie wie jeden Fehler einer Unteraktion. **Nie** einen Abbruch über einen absichtlich fehlerhaften SQL-Ausdruck bauen (`SELECT '…'::int`) — die Nutzerin liest dann „invalid input syntax for type integer".

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `message` | `message` | string | ja | – | Meldung an die Nutzerin (token-aufgelöst, z. B. `Über ${vars.grenze.0.max} °C: bitte eine Maßnahme eintragen.`). |
| `field` | `field` | string | – | – | Formularfeld, zu dem die Meldung gehört (Feldname). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Prüfen → abweisen (Statuskette)

```json
{ "type": "condition", "left": "${vars.mangel.0.status}", "operator": "!=", "right": "behoben", "then": [ { "type": "reject", "message": "Abnehmen geht erst, wenn die Firma den Mangel als behoben gemeldet hat." } ], "else": [ { "type": "upsert_record", "collection": "maengel", "recordKey": "${params.recordKey}", "data": { "status": "abgenommen" } } ] }
```

### Beispiel 2: Pflichtangabe abhängig von einem Wert

```json
{ "type": "condition", "left": "${params.massnahme}", "operator": "empty", "then": [ { "type": "reject", "message": "Über dem Grenzwert: Bitte eine Maßnahme eintragen.", "field": "massnahme" } ] }
```

## Verwandte Elemente

- condition – die Regel davor
- validate – Zeilen prüfen, ohne abzubrechen
- try – Absage einer Unteraktion abfangen
