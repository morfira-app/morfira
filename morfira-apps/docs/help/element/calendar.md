# Kalender (`calendar`)

> Zeigt datierte Datensätze als Monat, Woche oder Ressourcenplan — eintägig oder als Balken über einen Zeitraum.

## Überblick

Platziert jede Datenzeile anhand von `dateColumn` (Standard `date`) im Kalender; `titleColumn` beschriftet den Eintrag, `colorColumn` färbt ihn. Mit `endColumn` wird ein Termin zum **durchgehenden Balken** von Beginn bis Ende, je Kalenderwoche ein Stück; Balken einer Woche teilen sich Spuren, damit sie sich nicht überdecken. Samstag und Sonntag sind markiert. Mit `workdays` (z. B. Mo–Fr) spart ein Balken die freien Tage aus, statt über das Wochenende zu laufen — die Seiten-SQL braucht dafür kein `generate_series` je Tag mehr. Drei **Ansichten** (`view`, im Kalender umschaltbar): Monat, Woche und — mit `resourceColumn` — **Ressourcen**: je Kolonne, Mitarbeiter oder Gerät eine Zeile, die Tage der Woche als Spalten. Die Zeilen kommen aus den Auswahlwerten des Datenmodells (bei einer `record`-Quelle aus deren Tabelle, sonst aus `resourceCollection`), dazu Werte, die nur in den Terminen vorkommen, und eine Zeile „ohne Zuordnung“; eine Ressource ohne Termin steht trotzdem da. Ohne Farbspalte bekommt jede Ressource ihre Farbe (`resourceColors` oder eine feste Palette). **Klick:** Ein angeklickter Termin ist der **Wert** des Kalenders (`${page.elements.<name>.value.<spalte>}`), wie die Auswahl einer Tabelle; `onItemClick` löst zusätzlich etwas aus — zu einer Adresse gehen (`${row.<spalte>}`) oder ein Ereignis senden, meist das Öffnen-Ereignis eines `dialog` mit einem `record-form`, das den Termin über `record_key` lädt. Mit `onDayClick` sind die Tage anklickbar: Der Wert ist dann ein **neuer** Termin ohne Schlüssel mit dem Tag als Beginn und Ende und — in der Ressourcenansicht — der Ressource der Zeile; das Formular legt an, und seine Vorgaben (`fields[].defaultValue`) übernehmen Tag und Ressource. **Ziehen:** Mit `editable` lassen sich Termine auf einen anderen Tag ziehen, am rechten Rand das Ende ziehen und in der Ressourcenansicht in eine andere Zeile ziehen; gespeichert wird sofort in der Tabelle des Datenmodells (bei einer SQL-Quelle in `targetCollection`), die Spalten der Quelle ordnen `startField`/`endField`/`resourceField` den Feldern zu. Mit `workdays` behält ein verschobener Termin seine Zahl an Arbeitstagen — drei Arbeitstage bleiben drei, auch über ein Wochenende. **Feiertage:** `holidayRegion` (bundesweit `DE` oder ein Land wie `BY`, `NW`) markiert die gesetzlichen Feiertage und nennt ihren Namen — im Kopf der Woche, im Monat hinter der Tageszahl. Mit `workdays` sind sie frei wie das Wochenende: Ein Balken wird am Feiertag unterbrochen, und ein gezogener Termin zählt ihn nicht als Arbeitstag. Gerechnet wird im Browser, ohne Fremddienst. **Laden nach Zeitraum:** Mit `loadVisibleRange` liefert der Server nur die Termine, die in den sichtbaren Monat oder die Woche reichen (eine Woche Puffer zu beiden Seiten), und der Kalender lädt beim Blättern nach — für Pläne mit vielen Terminen, denn ohne die Einstellung holt er alle Zeilen der Quelle, von einer Tabelle höchstens 1000. Den sichtbaren Zeitraum meldet der Kalender als `${page.elements.<name>.from}` und `.to` (`JJJJ-MM-TT`); eine Liste daneben kann so „Aufträge dieser Woche“ zeigen. Schneidet eine Quelle an ihrer Grenze ab, steht unten am Element „Nur die ersten 1000 Einträge“.

## Voraussetzungen & Grenzen

- Ein Formular, das den Termin bearbeiten soll, braucht eine eigene `record`-Quelle mit dem Filter `record_key = ${page.elements.<name>.value.record_key}` — die Spalten des Kalenders (oft aus SQL umbenannt) sind nicht die Felder der Tabelle. Die Kalenderquelle muss dafür `record_key` liefern.
- Der neue Termin aus `onDayClick` trägt die Spaltennamen des Kalenders (`dateColumn`, `endColumn`, `resourceColumn`), nicht die Feldnamen der Tabelle — die Vorgabe im Formular verweist darauf, etwa `termin_start` ← `${page.elements.plan.value.datum}`.
- Die Datumsspalte muss als Datum lesbar sein: `YYYY-MM-DD`, `TT.MM.JJJJ` oder ein Zeitpunkt. Ein Zeitpunkt zählt zum Kalendertag der Ortszeit (00:30 Uhr gehört zum neuen Tag).
- Sichtbare Spuren: im Monat drei je Woche, in der Woche acht, je Ressource vier; was darüber hinausgeht, steht als „+N“ am Tag.
- Die Ressourcenspalte muss so heißen wie das Feld der Tabelle, sonst findet der Kalender ihre Auswahlwerte nicht (dann zeigt er nur die vorkommenden Werte). Bei einem Verweis-Feld zeigt er die gespeicherten Schlüssel.
- Ein Ende vor dem Beginn gilt als eintägiger Termin am Beginn. Ein Termin, der nur auf freie Tage fällt, bleibt sichtbar.
- Feiertage gelten je Land, nicht je Gemeinde: Fronleichnam in Teilen Sachsens und Thüringens oder das Augsburger Friedensfest fehlen; Mariä Himmelfahrt steht für ganz Bayern. Betriebsurlaub oder Brückentage kennt der Kalender nicht. Ohne `workdays` sind Feiertage nur markiert.
- Ziehen schreibt nur Termine mit `record_key` in der Quelle, und nur mit Bearbeiten-Recht (Rolle `editor`) — sonst meldet der Kalender den Fehler und der Termin bleibt, wo er war.
- Ziehen geht mit Maus oder Finger (auf dem Tablet erst nach kurzem Halten, damit sich die Seite weiter wischen lässt). Per Tastatur ändert man Datum und Ressource im Formular, das `onItemClick` öffnet.
- Der Griff zum Ende sitzt am letzten Stück eines Balkens in der Woche, in der der Termin endet.
- `loadVisibleRange` filtert bei einer `record`-Quelle und bei SQL auf der eigenen Datenbank; die SQL-Abfrage wird dafür in `SELECT * FROM (…) WHERE …` gelegt, die Spalten sind die, die sie liefert. Über eine externe Verbindung (`connectionId`) lädt der Kalender weiter alles. Termine ohne Beginn fallen dabei heraus — der Kalender zeigt sie ohnehin nicht.
- Eine andere Quelle, die `${page.elements.<name>.from}` nennt, lädt beim Blättern nur mit `loadVisibleRange` nach; beim ersten Laden kennt sie den Wert noch nicht, ein Rückfallwert hilft (`${page.elements.plan.from|2026-01-01}`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Datumsspalte | `config.dateColumn` | Text | – | `date` | z. B. date (Fach: Daten) |
| Endespalte | `config.endColumn` | Text | – | – | Spalte mit dem letzten Tag des Zeitraums. Dann erscheint der Termin als ein Balken von der Datumsspalte bis hierher, je Woche ein Stück. Leer = eintägiger Termin. Liegt das Ende vor dem Beginn, steht der Termin eintägig am Beginn. (Fach: Daten) |
| Ressourcenspalte | `config.resourceColumn` | Text | – | – | Spalte, deren Wert die Ressource eines Termins ist – etwa die Kolonne. Dann gibt es die Ansicht „Ressourcen“, und jeder Termin bekommt die Farbe seiner Ressource, wenn keine Farbspalte gesetzt ist. Termine ohne Wert stehen in einer eigenen Zeile „ohne Zuordnung“. (Fach: Daten) |
| Ressourcen aus Tabelle | `config.resourceCollection` | Text | – | – | Tabelle des Datenmodells, deren gleichnamiges Feld die Ressourcen als Auswahlwerte nennt. So erscheinen auch Ressourcen ohne Termin als Zeile. Bei einer Datenquelle vom Typ „Datensätze“ ist es deren Tabelle; leer = nur die Werte, die in den Terminen vorkommen. (Fach: Daten, fortgeschritten) |
| Titelspalte | `config.titleColumn` | Text | – | `title` | z. B. title (Fach: Daten) |
| Farbspalte | `config.colorColumn` | Text | – | – | (Fach: Daten, fortgeschritten) |
| Nur sichtbaren Zeitraum laden | `config.loadVisibleRange` | Ja/Nein | – | `false` | Lädt nur die Termine, die in den angezeigten Monat oder die angezeigte Woche reichen, und beim Blättern die nächsten nach. Für Pläne mit vielen Terminen: Ohne diese Einstellung holt der Kalender alle Zeilen der Quelle, von einer Tabelle höchstens 1000. Geht bei einer Tabelle als Quelle und bei SQL auf der eigenen Datenbank, nicht über eine externe Verbindung. Andere Elemente lesen den Zeitraum als ${page.elements.<kalender>.from} und .to. (Fach: Daten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Ansicht | `config.view` | Auswahl | – | `month` | Ansicht beim Öffnen. „Ressourcen“ zeigt je Ressource (Kolonne, Mitarbeiter, Gerät) eine Zeile mit den Tagen der Woche und braucht die Ressourcenspalte. Im Kalender lässt sich jederzeit umschalten. Optionen: `month`, `week`, `resources` (Fach: Darstellung) |
| Arbeitstage | `config.workdays` | Mehrfachauswahl | – | – | Die Tage, an denen gearbeitet wird (1 = Montag … 7 = Sonntag). Ein mehrtägiger Termin wird über die übrigen Tage nicht weitergezogen, sondern dort unterbrochen; diese Tage sind als frei markiert. Leer = alle Tage, nur Samstag und Sonntag sind markiert. Optionen: `1`, `2`, `3`, `4`, `5`, `6`, `7` (Fach: Darstellung) |
| Feiertage | `config.holidayRegion` | Auswahl | – | – | Gesetzliche Feiertage, die der Kalender markiert und benennt – bundesweit oder die eines Landes. Mit Arbeitstagen sind sie frei wie das Wochenende: Ein Termin wird dort unterbrochen, und beim Ziehen zählen sie nicht als Arbeitstag. Feiertage einzelner Gemeinden (etwa das Augsburger Friedensfest) fehlen; Mariä Himmelfahrt gilt für ganz Bayern. Leer = keine Feiertage. Optionen: `DE`, `BW`, `BY`, `BE`, `BB`, `HB`, `HH`, `HE`, `MV`, `NI`, `NW`, `RP`, `SL`, `SN`, `ST`, `SH`, `TH` (Fach: Darstellung) |
| Farbe je Ressource | `config.resourceColors` | JSON | – | – | Feste Farben je Ressource als Zuordnung Wert → Farbe. Ohne Angabe nimmt der Kalender eine feste Palette in der Reihenfolge der Ressourcen. Eine Farbspalte der Datenquelle hat Vorrang. (Fach: Darstellung, fortgeschritten) |
| Für Tablet (große Knöpfe und Termine) | `config.touch` | Ja/Nein | – | `false` | Zurück, Weiter, Heute, die Wahl der Ansicht und die Terminbalken in Fingergröße (mindestens 44 px); lange Termintexte brechen um, statt abgeschnitten zu werden — für den Kalender am Tablet. Volle Wochen werden dadurch höher, der Kalender rollt dann. (Fach: Darstellung) |
| Klick auf einen Termin | `config.onItemClick` | table-row-click | – | – | Was ein Klick auf einen Termin auslöst: zu einer Adresse gehen (Platzhalter ${row.<spalte>} aus dem Termin) oder ein Ereignis senden – etwa das Öffnen-Ereignis eines Dialogs mit einem Formular. Unabhängig davon ist der angeklickte Termin der Wert des Kalenders: ${page.elements.<name>.value.record_key}. (Fach: Verhalten) |
| Klick auf einen Tag | `config.onDayClick` | table-row-click | – | – | Was ein Klick auf einen Tag auslöst – meist dasselbe Ereignis wie beim Termin. Der Wert des Kalenders ist dann ein neuer Termin ohne Schlüssel mit dem Tag als Beginn und Ende und, in der Ressourcenansicht, der Ressource der Zeile. Ein Formular legt damit an; seine Vorgaben übernehmen die Werte, etwa ${page.elements.<name>.value.datum}. Leer = Tage sind nicht anklickbar. (Fach: Verhalten) |
| Termine ziehen | `config.editable` | Ja/Nein | – | `false` | Termine mit der Maus (auf dem Tablet nach kurzem Halten) auf einen anderen Tag ziehen, am rechten Rand das Ende ziehen und in der Ressourcenansicht in eine andere Zeile ziehen. Gespeichert wird sofort in der Tabelle des Datenmodells – bei einer SQL-Quelle in der unter „Schreibt in Tabelle“ gewählten; die Quelle muss record_key liefern. Mit Arbeitstagen behält ein Termin seine Zahl an Arbeitstagen. (Fach: Verhalten) |
| Schreibt in Tabelle | `config.targetCollection` | Text | – | – | Nur bei einer SQL-Quelle: die Tabelle des Datenmodells, in die gezogene Termine geschrieben werden. Bei einer Tabelle als Datenquelle ist es immer diese. nur wenn `editable` = `true` (Fach: Verhalten) |
| Feld für den Beginn | `config.startField` | Text | – | – | Feld der Zieltabelle für den Beginn, wenn die Quelle die Spalte anders nennt (etwa datum statt termin_start). Leer = Spalte für das Datum. nur wenn `editable` = `true` (Fach: Verhalten, fortgeschritten) |
| Feld für das Ende | `config.endField` | Text | – | – | Feld der Zieltabelle für das Ende. Leer = Spalte für das Ende. nur wenn `editable` = `true` (Fach: Verhalten, fortgeschritten) |
| Feld für die Ressource | `config.resourceField` | Text | – | – | Feld der Zieltabelle für die Ressource. Leer = Spalte für die Ressource. nur wenn `editable` = `true` (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Fälligkeiten

```json
{ "type": "calendar", "config": { "dateColumn": "faellig_am", "titleColumn": "titel" } }
```

### Beispiel 2: Einsatzplanung: Zeitraum je Auftrag, Montag bis Freitag

```json
{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "colorColumn": "farbe", "workdays": [1, 2, 3, 4, 5] } }
```

Die Quelle liefert **eine Zeile je Auftrag** (`SELECT record_key, termin_start, termin_ende, … FROM auftraege`), nicht eine je Tag.

### Beispiel 3: Wochenplan je Kolonne

```json
{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "workdays": [1, 2, 3, 4, 5] } }
```

Je Kolonne eine Zeile, die Kolonnen aus den Auswahlwerten von `auftraege.kolonne` — eine Kolonne ohne Einsatz steht trotzdem da.

### Beispiel 4: Termine ziehen (SQL-Quelle)

Die Quelle nennt die Spalten um (`SELECT record_key, termin_start AS datum, termin_ende AS ende, titel, kolonne FROM auftraege`); geschrieben wird in die Felder der Tabelle.

```json
{ "type": "calendar", "config": { "dateColumn": "datum", "endColumn": "ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "workdays": [1, 2, 3, 4, 5], "holidayRegion": "BY", "editable": true, "targetCollection": "auftraege", "startField": "termin_start", "endField": "termin_ende" } }
```

Ein Balken von Montag bis Mittwoch, auf Donnerstag gezogen, endet am folgenden Montag — drei Arbeitstage. Fällt ein bayerischer Feiertag dazwischen, etwa Fronleichnam, endet er einen Arbeitstag später.

### Beispiel 5: Termin im Dialog öffnen, am Tag anlegen

Kalender `plan` (SQL-Quelle mit `record_key, datum, ende, titel, kolonne`): Klick auf Termin oder Tag öffnet denselben Dialog.

```json
{ "type": "calendar", "config": { "dateColumn": "datum", "endColumn": "ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "onItemClick": { "type": "emit_event", "eventName": "auftrag_oeffnen" }, "onDayClick": { "type": "emit_event", "eventName": "auftrag_oeffnen" } } }
```

Dialog mit `openEvent: "auftrag_oeffnen"`, `closeEvent: "auftrag_gespeichert"`; darin das Formular:

```json
{ "type": "record-form", "config": { "collection": "auftraege", "successEvent": "auftrag_gespeichert", "reloadRefs": ["plan"], "fields": [ { "name": "termin_start", "type": "date", "defaultValue": "${page.elements.plan.value.datum}" }, { "name": "termin_ende", "type": "date", "defaultValue": "${page.elements.plan.value.ende}" }, { "name": "kolonne", "type": "select", "defaultValue": "${page.elements.plan.value.kolonne}" } ] }, "dataSource": { "type": "record", "collection": "auftraege", "where": [ { "field": "record_key", "op": "eq", "value": "${page.elements.plan.value.record_key}" } ] } }
```

Termin angeklickt → das Formular lädt ihn; Tag angeklickt → kein Schlüssel, das Formular legt an, vorbelegt mit Tag und Kolonne. Nach dem Speichern schließt der Dialog, und der Kalender lädt neu.

### Beispiel 6: Viele Termine: nur den sichtbaren Zeitraum laden

```json
{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "view": "week", "loadVisibleRange": true }, "dataSource": { "type": "record", "collection": "auftraege" } }
```

Der Server liefert die Aufträge, die in die angezeigte Woche reichen — auch einen, der vor drei Wochen begann und noch läuft. Eine Woche weiter blättern braucht keine Anfrage, zwei Wochen weiter lädt nach.

## Verwandte Elemente

- timeline – lineare Achse
- table – Liste
- dialog – Fenster zum Termin
- record-form – Termin bearbeiten
