# Fachregeln im Datenmodell (`fachregeln`)

> Was immer gelten muss, steht im Datenmodell — bedingte Pflicht, Prüfungen über mehrere Felder, Statusketten, Protokolle, die man nicht ändern kann. Die Datenbank hält es an jedem Weg.

## Überblick

Eine Regel, die nur auf einer Seite oder in einer Aktion steht, gilt nur dort: Der Import, eine zweite Seite, eine Aktion von morgen oder der Assistent kommen daran vorbei. Was **immer** gelten muss, gehört deshalb ins Datenmodell (`define_collection`, im Editor „Datenmodell“). Dort setzt die Datenbank es durch — mit der Meldung des Admins am Feld.

**1. Regeln (`rules`)** — eine Formel, die für jeden Datensatz gelten muss:
- **Bedingte Pflicht:** `when` + `check: "NOT(ISBLANK(feld))"` — „bei mehr als 7 °C gehört eine Maßnahme dazu“.
- **Über mehrere Felder:** `"ende >= beginn"`, `"stunden <= 10"`, `"MOD(stunden * 4; 1) = 0"` (Viertelstunden), `"IF(kundentyp = \"privat\"; TRUE; ISBLANK(lohnanteil))"`.
- Verletzt ist eine Regel nur, wenn das Ergebnis **ausdrücklich falsch** ist: Leere Werte verletzen nichts. „Ende nach Beginn“ greift, sobald beide gesetzt sind; wer eine Pflicht meint, schreibt `NOT(ISBLANK(…))`.
- Die Sprache: Feldnamen, Zahlen (`1,5` oder `1.5`), `"Text"`, `= <> < <= > >=`, `+ - * / ^`, `&` (Text verbinden), `IF`, `AND`, `OR`, `NOT`, `ISBLANK`, `ROUND`, `ABS`, `MOD`, `CONCAT`, `TRUE`/`FALSE` — deutsch geht auch (`WENN`, `UND`, `ODER`, `NICHT`, `ISTLEER`, `RUNDEN`, `REST`). Argumente trennt `;`. Text vergleicht ohne Groß/klein, ein Datum mit einem Datum oder `"JJJJ-MM-TT"`. Mit einem Datum rechnen geht in ganzen Tagen: `ausgestellt_am + 28` ist ein Datum, `ende - beginn` die Zahl der Tage dazwischen — eine Frist braucht kein Hilfsfeld (`ODER(ISTLEER(erste_behandlung); erste_behandlung <= ausgestellt_am + 28)`). Mit Zeitpunkten (Datum mit Uhrzeit) rechnen geht nicht; `HEUTE()` gibt es in Regeln nicht, weil eine Regel für jeden gespeicherten Datensatz dauerhaft gelten muss.

**2. Statusketten (`transitions`)** — welcher Wert eines Auswahlfelds in welchen wechseln darf:
- Nur, wenn die Aufgabe eine Reihenfolge nennt, deren Überspringen abgelehnt werden soll. Wer einen Datensatz ab einem Status nur festhalten will, nimmt Festschreiben (`lock`).
- `"": [...]` nennt die Anfangswerte — nur setzen, wenn die Aufgabe sagt, womit ein Datensatz beginnt: Es lehnt auch das Anlegen und den Import von Datensätzen ab, die schon weiter sind (eine bezahlte Rechnung, ein versandter Plan). Ohne `""` ist der Anfang frei.
- Ein Wert ohne Eintrag ist ein Endzustand; leeren geht nicht.
- Die Knöpfe („Bestellt“, „Abgeholt“) bleiben Aktionen oder Tabellen-Aktionen — die Kette sorgt dafür, dass kein anderer Weg einen Schritt überspringt. Zeigen Sie je Zeile nur den nächsten Schritt (`visibleIf` an der Aktion).

**3. Nur anhängen (`appendOnly`)** — für Protokolle (HACCP, Prüfungen, Messungen): anlegen ja, ändern und löschen nie. Eine Korrektur ist ein neuer Eintrag. Mit Aufbewahrungspflicht (`retention`) darf ein Eintrag nach Ablauf der Frist weg.

**4. Regeln über mehrere Zeilen (`groupRules`)** — was eine Regel am Datensatz nicht sieht, weil sie nur ihre Zeile kennt. Zeilen mit gleichen Werten in `groupBy` bilden eine Gruppe; es zählen nur Zeilen, für die `when` gilt, und eine Zeile mit leerem Gruppenfeld, Beginn oder Ende zählt nicht mit:
- **Nie überschneidend** (`no_overlap`, `start`, `end`): ein Therapeut, Raum oder Gerät nie doppelt belegt — `{ "kind": "no_overlap", "groupBy": ["therapeut"], "start": "beginn", "end": "ende", "when": "status <> \"abgesagt\"" }`. Mit Uhrzeit darf der nächste Termin beginnen, wenn der vorige endet; mit Datum zählt der Tag ganz. Für den Raum eine zweite Regel mit `groupBy: ["raum"]`.
- **Nur einmal** (`unique`): eine Verordnung nur einmal abrechnen, nach einem Storno wieder — `{ "kind": "unique", "groupBy": ["verordnung", "art"], "when": "status <> \"storniert\"" }`.
- **Höchstens n** (`max_count`, `max`): eine feste Zahl oder ein Zahlenfeld des Datensatzes, auf den ein Verweisfeld zeigt — `"max": { "via": "verordnung", "field": "anzahl" }` = nicht mehr Termine als verordnet. Die verwiesene Tabelle zuerst anlegen.
- Die Datenbank hält sie an jedem Weg, auch wenn zwei gleichzeitig speichern. Baue sie nie zusätzlich als Prüfung in eine Aktion — die schützt nur sich selbst.
- Wird eine Höchstzahl im verwiesenen Datensatz gesenkt, bleiben schon vorhandene Zeilen; neue und geänderte zählen gegen die neue Zahl.

Daneben gibt es, was schon länger trägt: Pflicht, Eindeutigkeit, Wertgrenzen (`min`/`max`/`maxLength`), eindeutige Kombinationen (`uniqueGroups`), Festschreiben ab einem Status (`lock`) und Nummernkreise (`auto`).

**Positionen mit dem Beleg festschreiben (`parentLock`):** Die Zeilen einer Rechnung, eines Angebots oder Lieferscheins tragen `"parentLock": { "via": "rechnung" }` — `via` ist ihr Verweisfeld. Ist der Beleg nach seiner Regel (`lock`) festgeschrieben, lassen sich keine Zeilen mehr anlegen, ändern oder löschen. Eine Status-Kopie in den Positionen mit eigenem `lock` hält eine **neue** Zeile nicht auf — sie beginnt mit dem Anfangswert. Im Editor: „Mit dem Elternsatz festschreiben“ im Reiter „Struktur“.

**Von Hand und im Formular:** Im Reiter „Struktur“ einer Tabelle stehen die ersten drei unter den Feldern — Regeln mit Prüfung beim Tippen, Statusketten als Tabelle „von ↓ nach →“, „Nur anhängen“ beim Festschreiben. Ein Datensatz-Formular rechnet die Regeln vorab: Ein Feld, das eine Regel gerade zur Pflicht macht, trägt den Stern; ein Statusfeld bietet nur den bisherigen Wert und seine nächsten Schritte an. Regeln über mehrere Zeilen stehen dort zum Nachlesen; gepflegt werden sie im Datenmodell (Assistent, Bündel), und ein Speichern im Reiter lässt sie stehen.

## Voraussetzungen & Grenzen

- Eine Regel, die die Datenbank halten kann, gehört nie (nur) in eine Seite oder Aktion — dort gilt sie an genau einem Weg.
- Bestand, der eine neue Regel verletzt, lässt das Speichern mit seiner Zahl scheitern: erst bereinigen, dann die Regel.
- Regeln, Statusketten und „nur anhängen“ bleiben, wenn ein Aufruf sie nicht nennt; weg nimmt sie nur `rules: []`, `transitions: {}` bzw. `appendOnly: false`.
- „Nur anhängen“ lässt sich nicht abschalten, solange Einträge da sind — das ist der Sinn eines Protokolls.
- Die Meldung (`message`) schreibt der Admin für die Anwender — in deren Sprache und als Handlungsanweisung („Bitte eine Maßnahme eintragen“).

## Beispiele

### Beispiel 1: Kühlprotokoll: Maßnahme bei Überschreitung, nie änderbar

```jsonc
{ "collection": "kuehlprotokoll",
  "fields": [ /* gemessen_am, geraet, temperatur, grenzwert, massnahme … */ ],
  "appendOnly": true,
  "rules": [{
    "name": "massnahme_bei_ueberschreitung",
    "when": "temperatur > grenzwert",
    "check": "NOT(ISBLANK(massnahme))",
    "message": "Über dem Grenzwert gehört eine Maßnahme dazu."
  }] }
```

### Beispiel 2: Vorbestellung als Statuskette

```jsonc
{ "transitions": { "status": {
    "": ["offen"],
    "offen": ["bestellt", "storniert"],
    "bestellt": ["eingetroffen", "storniert"],
    "eingetroffen": ["abgeholt"]
} } }
```

„Abgeholt“ und „storniert“ sind Endzustände; „offen“ → „abgeholt“ lehnt die Datenbank ab.

### Beispiel 3: Stunden in Viertelstunden, höchstens zehn am Tag

```jsonc
{ "rules": [
  { "name": "viertelstunden", "check": "MOD(stunden * 4; 1) = 0",
    "message": "Bitte Stunden in Viertelstunden erfassen (1,25 — nicht 1,3)." },
  { "name": "hoechstens_zehn", "check": "stunden <= 10",
    "message": "Mehr als zehn Stunden am Tag erlaubt das Arbeitszeitgesetz nicht." }
] }
```

## Tipps & Stolperfallen

- Erst `describe_collection`: Es zeigt Regeln, Ketten und `appendOnly` einer Tabelle — und den Bestand, an dem eine neue Regel scheitern würde.
- Eine Regel mit `when` statt einer langen `IF`-Formel liest sich besser und meldet sich an den Feldern aus `check`.
- Nach dem Anlegen einmal probieren: einen Datensatz speichern, der die Regel verletzt — die Meldung muss am richtigen Feld stehen.

## Verwandte Elemente

- branche/lebensmittel
- branche/handwerk
- element/record-form
- element/table
