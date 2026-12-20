# Tabelle (`table`)

> Die zentrale Datentabelle mit Spalten-Formatierung, Sortierung, Filtern, Paging und Zeilen-Aktionen.

## Überblick

Das mächtigste Datenelement. Spalten werden einzeln definiert (Format, Breite, fixiert, sortierbar); je nach Konfiguration mit Suche, serverseitigem Paging, Virtualisierung, Inline-Edit und Zeilen-Aktionen (z. B. Bearbeiten/Löschen). Daten kommen aus dem Reiter „Daten".

## Voraussetzungen & Grenzen

- Jede Spalte braucht `field` (Datenspalte) **und** `title` (Überschrift); Formatierung über ein `formatter`-Objekt (`{ "type": "money", "params": { … } }`), nicht über einen `format`-String.
- Der `badge`-Formatter nimmt je Wert einen Anzeigetext (`params.labels`, z. B. `{ "stale": "Überfällig" }`) — für Kennungen, die eine Gegenstelle liefert — und eine Farbe (`params.colors`) als Preset `red`, `green`, `yellow`, `blue` oder `gray` — oder als Ton `kritisch`, `warnung`, `gut`, `info`, `neutral`. In der aktuellen Optik (Optik-Generation 2) tragen die Farben die Töne der Kacheln (rot = kritisch, gelb = Warnung, grün = gut, blau = Info), hell und dunkel abgestimmt; eine Plakette ohne Farbe ist neutral. Ein Wert ohne Eintrag erscheint, wie er ist. Der Spalten-Editor bietet beides als „Bezeichnungen" und „Farben" an, eine Zeile je Wert (`stale = yellow`).
- `options.serverMode` für lokale SQL-, Tabellen- (`record`) und `api`-Datenquellen — **nicht** für externe Connector-Quellen; Basis-Query ohne eigenes LIMIT; Tokens lösen dort nur aus `params`/`app`/`user`/`sys`/`flow` auf. Bei einer `record`-Quelle ist er zugleich der einzige Weg, mehr als 1000 Zeilen vollständig zu sehen (ADR 0078).
- `options.virtualized` deaktiviert Paginierung, Gruppierung und Detail-Zeilen; `options.groupBy` deaktiviert die Paginierung.
- Die Zeilen-Auswahl steht anderen Aktionen als `${page.elements.<ref>.selectedRows}` zur Verfügung (bei `selectable: "multi"`).
- Filtert eine SQL-Quelle auf die Auswahl einer anderen Tabelle (`${page.elements.liste.value.record_key}`), **wartet** sie, solange nichts ausgewählt ist: Sie fragt die Datenbank nicht und zeigt den Leerzustand „wartet auf einen Wert“ bzw. `options.pendingParamsMessage` (ADR 0498). Dasselbe gilt für einen fehlenden Adress-Parameter (`${params.<name>}`). Mit Rückfallwert (`${page.elements.liste.value.record_key|}`) läuft sie dagegen sofort, mit leerem Wert. Ein unaufgelöster Token aus einem festen Bereich (`${app.…}`, `${user.…}`) bleibt ein sichtbarer Fehler — meist ein Tippfehler.
- Eine Standard-Aktion steht als `builtin: "<schlüssel>"` statt `actionId` in der Aktion (bei „Bearbeitung": `saveBuiltin` bzw. `addRow.builtin`); ist beides gesetzt, gewinnt `builtin`. Sie kennt weder `params` noch `resultMappings` — dafür braucht es eine eigene Aktion.
- Standard-Aktionen schreiben in die Tabelle der `record`-Quelle. Liest die Tabelle per SQL, wählt `options.editing.targetCollection` („Schreibt in Tabelle") das Ziel (ADR 0228); die Abfrage muss dazu `record_key` der Zieltabelle liefern, und nur Spalten mit einem Feld dort sind bearbeitbar. Bei einer `record`-Quelle gilt immer deren Tabelle.
- Eine bearbeitbare Spalte mit Eingabetyp „Auswahl" (`edit.inputType: "select"` bzw. `"autocomplete"`) ohne eigene Werte (`edit.options`) und ohne Wertequelle (`edit.optionsSource`) bietet die Auswahlwerte ihres Feldes im Datenmodell der Schreibtabelle an — dieselben, gegen die beim Speichern geprüft wird, und sie folgen ihm, wenn sie sich dort ändern (ADR 0265). Eigene Werte gehen vor.
- Bearbeitet wird immer nur **eine** Zelle: Ein Doppelklick in eine andere Zelle schließt die offene (ADR 0265).
- Rückfrage je Aktion: `confirm: true` fragt mit einem Standardtext nach; `confirm: { "title": …, "text": … }` setzt eigene Texte (`${row.<feld>}` erlaubt), leere Teile füllt der Standardtext. Ohne `confirm` läuft die Aktion sofort — außer bei löschenden Standard-Aktionen, die ihre Rückfrage mitbringen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text | – | – | Steht über der Tabelle. Erspart ein eigenes Text-Element daneben — das kostet eine Layout-Zeile und kann beim Umsortieren verrutschen. Platzhalter werden eingesetzt, etwa »Aufträge: ${params.status\|alle}« (nach dem senkrechten Strich der Text, wenn der Wert fehlt). (Fach: Inhalt) |
| Spalten | `config.columns` | table-columns | – | – | Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text\|select\|multiselect\|boolean\|number\|date\|datetime\|time; die Auswahl-Filter optional durchsuchbar), Aggregat im Fuß **und im Kopf** (sum\|avg\|min\|max\|count), berechnete Spalten (add\|subtract\|multiply\|divide\|percent\|concat — oder eine gespeicherte Rechenvorschrift, die beim Laden in der Sandbox läuft), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text\|number\|date\|datetime\|select\|autocomplete\|checkbox\|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten — bei einer Tabelle des Datenmodells samt Filter, Format und **Bearbeiten** (Eingabetyp, Pflichtfeld, Schlüssel nur beim Anlegen, Auswahlwerte, Vorbelegung) — und ergänzt bei vorhandenen Spalten fehlende Bearbeiten-Vorgaben. Gesetztes bleibt unverändert, eine abgeschaltete Spalte bleibt aus; Beziehungen bleiben ohne Bearbeiten. Ein Auswahl-Filter nimmt seine Werte statisch, aus einem anderen Seiten-Element (Quell-Element/Wert-Feld/Anzeige-Feld) oder, wenn beides fehlt, aus den geladenen Daten. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter. »Formate aus dem Datenmodell übernehmen« zeigt bei einer Tabelle des Datenmodells, welche Spalten ohne Format das Format ihres Feldes bekämen (Auswahl → Plakette, Geldbetrag und Prozent aus der Einheit oder Beschriftung, Zahl, Datum, Ja/Nein), nennt Auswahlwerte, die wie Kennungen aussehen und keine Beschriftung haben, und übernimmt erst auf Klick — ein gesetztes Format bleibt. Beim Format »number« setzt »Einheit aus Spalte« (`suffixField`) die Einheit je Zeile: „250 m“ neben „120 Stk“. (Fach: Daten, Kernfeld) |
| Serverseitig laden | `config.options.serverMode` | Ja/Nein | – | – | Lädt bei großen Datenmengen nur die aktuelle Seite vom Server (Sortierung/Filter/Paginierung serverseitig). Möglich für lokale SQL-, Tabellen- (record) und API-Datenquellen — nicht für externe Connector-Quellen. Basis-Query ohne eigenes LIMIT. Tokens lösen aus params/app/user/sys/flow auf, nicht aus anderen Elementen. Footer-Aggregate und die Auswahlwerte der select-Filter rechnet in diesem Fall der Server über den **gesamten** gefilterten Bestand — sonst zeigte der Fuß die Summe der aktuellen Seite und der Filter nur die Werte, die ohnehin zu sehen sind. Bei einer Tabellen-Datenquelle ist das zugleich der einzige Weg, mehr als 1000 Zeilen vollständig zu sehen: Ohne ihn kappt der Lesepfad stillschweigend. (Fach: Daten, fortgeschritten) |
| Pflicht-Parameter | `config.options.pendingParams` | table-token-list | – | – | Token-Pfade (z. B. params.STANDORT): solange einer leer ist, zeigt die Tabelle die Meldung statt Daten. (Fach: Daten, fortgeschritten) |
| Meldung bei fehlenden Parametern | `config.options.pendingParamsMessage` | Text | – | – | wirkungslos ohne `options.pendingParams` (Fach: Daten, fortgeschritten) |
| Text, wenn nichts da ist | `config.options.emptyText` | Text | – | – | Ersetzt den Standardsatz, wenn die Quelle keine Zeilen geliefert hat — z. B. „Noch kein Budget. Ein Budget begrenzt die Kosten je Tag; ‚Neues Budget' legt eines an.". Fehlt die Datenquelle ganz, bleibt der Hinweis auf den Baufehler stehen. (Fach: Daten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Optik | `config.options.look` | table-look | – | `standard` | Zehn fertige Gestaltungen für Kopf, Zeilen, Linien und Rahmen — die Kacheln zeigen die Tabelle so, wie sie auf der Seite erscheint. Jede Optik folgt Hell/Dunkel und dem Erscheinungsbild der App (Akzent nimmt dessen Akzentfarbe). »Gestreift« und »Kompakt« gelten zusätzlich und gewinnen gegen die Optik. Standard erbt den Tabellen-Stil von App und Instanz. Optionen: `standard`, `minimal`, `zebra`, `grid`, `dense`, `airy`, `contrast`, `accent`, `card`, `ledger` (Fach: Darstellung, Kernfeld) |
| Gestreift | `config.options.striped` | Ja/Nein | – | `false` | (Fach: Darstellung) |
| Kompakt | `config.options.compact` | Ja/Nein | – | `false` | (Fach: Darstellung) |
| Für Tablet (große Knöpfe) | `config.options.touch` | Ja/Nein | – | `false` | Zeilen-Aktionen, die Knöpfe über der Tabelle („+ Neue Zeile“, Aktionen der Leiste), die Pfeile zum Blättern, der Pfeil zum Aufklappen der Detailzeile und die Filterfelder im Tabellenkopf in Fingergröße (mindestens 44 px) und Zeilen mit mehr Luft — für Theke, Lager und Baustelle. (Fach: Darstellung) |
| Als Karten anzeigen | `config.options.cards` | Ja/Nein | – | `false` | Jede Zeile als Karte: Titel, Plaketten, Felder untereinander und die Zeilen-Aktionen als große Knöpfe — für Theke, Lager und Baustelle. In einer schmalen Spalte stehen die Karten untereinander. Die Spalten-Filter der Tabelle stehen als Leiste über den Karten, in Fingergröße. schließt sich aus mit `options.groupBy`, `options.detailFields`, `options.rowReorder`, `options.serverMode`, `options.virtualized` (Fach: Darstellung) |
| Karten-Titel | `config.options.cardTitle` | table-field | – | – | Die Spalte, die groß oben auf der Karte steht. Ohne Angabe die erste Spalte. nur wenn `options.cards` = `true` (Fach: Darstellung) |
| Karten-Plaketten | `config.options.cardBadges` | table-fields | – | – | Spalten, die als Plakette oben rechts stehen — Status, Fälligkeit, Menge. Eine Spalte mit dem Format badge oder traffic behält ihre Farben. nur wenn `options.cards` = `true` (Fach: Darstellung) |
| Karten-Felder | `config.options.cardFields` | table-fields | – | – | Spalten, die als »Bezeichnung: Wert« auf der Karte stehen. Ohne Angabe alle übrigen Spalten. nur wenn `options.cards` = `true` (Fach: Darstellung) |
| Bedingte Zeilen-Formatierung | `config.options.rowFormat` | table-row-format | – | – | Regeln {field, op, value, style}: trifft eine Regel auf eine Zeile zu, wird ihr Stil angewandt (rot/grün/gelb/blau/grau/fett/durchgestrichen/blass). Mehrere Treffer werden kombiniert. Zell-genaue Regeln je Spalte im Spalten-Editor (Bedingte Formatierung). In der aktuellen Optik (Optik-Generation 2) tragen die Farben die Töne der Kacheln: rot = kritisch, gelb = Warnung, grün = gut, blau = Info. (Fach: Darstellung) |
| Responsiv einklappen | `config.options.responsive` | Ja/Nein | – | – | Ist die Tabelle zu schmal, klappen Spalten in eine aufklappbare Detailzeile ein — höchste Einklapp-Priorität (Spalten-Editor) zuerst, Spalten ohne Priorität bleiben. In der aktuellen Optik (Optik-Generation 2) ist das die Vorgabe, und trägt keine Spalte eine eigene Priorität, kommt sie aus dem Spaltentyp: Die erste Spalte bleibt immer, dann Status, Beträge und Zahlen, Text; Datum, Verweis und Kennungen weichen zuerst. Aus: Die Tabelle scrollt quer. Nicht mit den Detail-Feldern kombinieren (zwei Aufklapp-Spalten). schließt sich aus mit `options.detailFields`, `options.virtualized` (Fach: Darstellung) |
| Detail-Felder | `config.options.detailFields` | table-fields | – | – | Zeilen erhalten eine ▸-Spalte und klappen zu einer Detail-Ansicht dieser Felder auf. schließt sich aus mit `options.responsive`, `options.virtualized` (Fach: Darstellung, fortgeschritten) |
| Virtualisiert | `config.options.virtualized` | Ja/Nein | – | `false` | Rendert bei sehr vielen Zeilen nur das sichtbare Fenster (flüssiges Scrollen). Deaktiviert Paginierung, Gruppierung und Detail-Zeilen. schließt sich aus mit `options.pagination`, `options.groupBy`, `options.detailFields`, `options.responsive`, `options.rowReorder` (Fach: Darstellung, fortgeschritten) |
| Gruppieren nach | `config.options.groupBy` | table-field | – | – | Gruppiert Zeilen zu auf-/zuklappbaren Gruppen mit Aggregaten (deaktiviert die Paginierung). Die Spalte darf ausgeblendet sein — dann steht der Name der Gruppe in der ersten Spalte. schließt sich aus mit `options.pagination`, `options.virtualized`, `options.rowReorder` (Fach: Ordnung) |
| Gruppen anfangs offen | `config.options.groupStartOpen` | Ja/Nein | – | `true` | (Fach: Ordnung) |
| Paginierung | `config.options.pagination` | Ja/Nein | – | `true` | Teilt die Zeilen auf Seiten auf. Aus: alle Zeilen untereinander — bei großen Listen langsam. In der aktuellen Optik (Optik-Generation 2) erscheint die Blätterleiste erst, wenn es mehr als eine Seite gibt; »Blätterleiste immer zeigen« hält sie. schließt sich aus mit `options.virtualized`, `options.groupBy` (Fach: Ordnung, Kernfeld) |
| Einträge pro Seite | `config.options.pageSize` | Zahl | – | `25` | nur wenn `options.pagination` = `true` (Fach: Ordnung) |
| Blätterleiste immer zeigen | `config.options.pagerAlways` | Ja/Nein | – | `false` | In der aktuellen Optik (Optik-Generation 2) entfällt die Leiste mit »1–6 von 6« und den Pfeilen, wenn alle Zeilen auf eine Seite passen — Knöpfe im Fuß bleiben stehen. An: Sie steht immer da, wie in der bisherigen Optik. nur wenn `options.pagination` = `true` (Fach: Ordnung, fortgeschritten) |
| Initiale Sortierung | `config.options.initialSort` | table-sort | – | – | In welcher Reihenfolge die Tabelle ihre Zeilen beim ersten Öffnen zeigt. Mehrere Stufen sind möglich: Erst wird nach der ersten Spalte sortiert, bei gleichem Wert nach der nächsten. Ein Klick auf einen Spaltenkopf sortiert zur Laufzeit um; merkt sich die Tabelle ihr Layout, gilt danach die Sortierung des Nutzers. (Fach: Ordnung, Kernfeld) |
| Filter voneinander abhängig | `config.options.dependentFilters` | Ja/Nein | – | – | Die Auswahl-Filter (Auswahl, Mehrfachauswahl) bieten nur noch Werte an, die es unter den übrigen gesetzten Filtern gibt: Ist unter »Kategorie« »Musik« gewählt, zeigt der Filter unter »Disk« nur die Träger, auf denen es Musik gibt. Der eigene Filter zählt dabei nicht mit, und Gewähltes bleibt immer in der Liste — so lässt sich jede Wahl wieder lockern. Ohne Häkchen zeigt jeder Filter alle Werte. (Fach: Ordnung) |
| Spalten-Filter | `config.options.filterRow` | Auswahl | – | – | Wo die Filterfelder der Spalten stehen. »Immer sichtbar«: als eigene Zeile unter den Spaltenköpfen. »Hinter einem Knopf«: Die Zeile ist zugeklappt, ein Knopf über der Tabelle öffnet sie und zeigt, wie viele Filter gerade wirken; ein gemerkter Filter öffnet sie von selbst. Ohne Angabe »Immer sichtbar«, in der aktuellen Optik (Optik-Generation 2) hinter dem Knopf. Optionen: `open`, `collapsed` (Fach: Ordnung) |
| Spaltenbreiten | `config.options.layoutMode` | Auswahl | – | – | Bestimmt, wie breit die Spalten werden. »Aus dem Inhalt« misst jede Spalte einmal an ihrem breitesten angezeigten Wert und an ihrer Überschrift und hält die Breite danach fest: Filtern, Blättern und das Auf- und Zuklappen von Spaltengruppen ändern sie nicht mehr. Die Tabelle ist dann so breit wie ihre Spalten. »Volle Breite füllen, nie stauchen« misst genauso, streckt die Spalten aber auf die Elementbreite; reicht der Platz nicht, bleibt jede Spalte bei ihrem Inhalt und die Tabelle scrollt quer — kein Wert bricht mitten im Wort um. In der aktuellen Optik (Optik-Generation 2) bekommen dabei die Textspalten den zusätzlichen Platz, Beträge, Zahlen, Daten und Plaketten bleiben so breit wie ihr Inhalt, und eine leere Tabelle wird nicht breiter als ihr Element. »Auf Elementbreite einpassen« verteilt die Elementbreite proportional auf die Spalten und staucht sie dafür auch bis zur Mindestbreite. »Browser entscheidet« ist das alte Verhalten: Die Breiten werden fortlaufend aus dem sichtbaren Inhalt abgeleitet und ändern sich mit jedem gesetzten Filter. Ohne Angabe gilt »Aus dem Inhalt«, in der aktuellen Optik »Volle Breite füllen«. Eine ausdrücklich gesetzte Spaltenbreite und eine vom Nutzer gezogene gelten immer vorrangig. Optionen: `fitData`, `fill`, `fitColumns`, `auto` (Fach: Ordnung) |
| Spaltenbreite anpassbar | `config.options.resizableColumns` | Ja/Nein | – | `false` | Nutzer ziehen die Spaltenränder, um Breiten anzupassen. Mit "Layout merken" werden sie je Nutzer gespeichert. wirkungslos ohne `options.layoutPersist` (Fach: Ordnung) |
| Spalten umsortierbar | `config.options.reorderableColumns` | Ja/Nein | – | `false` | Nutzer ziehen Spaltenköpfe, um die Reihenfolge zu ändern. Mit "Layout merken" wird sie je Nutzer gespeichert. wirkungslos ohne `options.layoutPersist` (Fach: Ordnung) |
| Layout merken | `config.options.layoutPersist` | Ja/Nein | – | `false` | Speichert Sortierung, ausgeblendete Spalten, Spaltenbreiten, Spaltenreihenfolge und gesetzte Filter je Nutzer — serverseitig, also auf jedem Gerät gleich. Zeigt zusätzlich ein Spalten-Menü in der Toolbar, über das sich die eigene Ansicht auch wieder zurücksetzen lässt. (Fach: Ordnung) |
| Spaltengruppen | `config.options.columnGroups` | table-column-groups | – | – | Fasst Spalten unter einer gemeinsamen Überschrift zusammen. Über den Spaltenköpfen erscheint eine Gruppenzeile; ihr Knopf (▾/▸) klappt die Gruppe zu und wieder auf. Zugeklappt bleiben die Spalten mit »bleibt sichtbar« stehen — ohne Wahl die erste der Gruppe —, dahinter steht, wie viele verborgen sind. »Anfangs zugeklappt« bestimmt den ersten Eindruck; mit »Layout merken« merkt sich die Tabelle den Zustand je Nutzer. Eine Spalte gehört höchstens einer Gruppe; stehen die Spalten einer Gruppe nicht nebeneinander, teilt sich ihre Überschrift. (Fach: Ordnung) |
| Optik der Spaltengruppen | `config.options.columnGroupLook` | Auswahl | – | – | Wie die Gruppenzeile über den Spaltenköpfen aussieht. »Kompakt« (Vorgabe) setzt den Titel klein und linksbündig, ein Pfeil davor klappt die Gruppe. »Zentriert« stellt den Titel mittig über seine Spalten, in der Größe der Spaltenüberschriften; ein Plus-/Minus-Knopf daneben klappt die Gruppe auf und zu. Optionen: `compact`, `centered` nur wenn `options.columnGroups` gesetzt ist (Fach: Ordnung) |
| Auswählbar | `config.options.selectable` | Auswahl | – | – | Einfach: Ein Klick wählt eine Zeile; sie steht anderen Elementen als page.elements.<ref>.value zur Verfügung (ein Formular daneben zeigt sie). Mehrfach zeigt eine Checkbox-Spalte; die Auswahl steht Aktionen als page.elements.<ref>.selectedRows zur Verfügung. Ohne Angabe wählt ein Klick trotzdem eine Zeile, sobald ein anderes Element der Seite die Auswahl liest; »Nein« schaltet das ab. Optionen: ``, `single`, `multi` (Fach: Verhalten, Kernfeld) |
| Zeilen-Aktionen | `config.options.rowActions` | table-actions | – | – | Buttons je Zeile. Bei »Aktion ausführen« stehen oben die Standard-Aktionen (Datensatz löschen/duplizieren) — sie brauchen keine gebaute Aktion und bringen Beschriftung, Symbol, Stil und Rückfrage mit; Voraussetzung ist eine Tabelle des Datenmodells als Datenquelle oder — bei einer SQL-Quelle — als Ziel unter »Bearbeitung« (»Schreibt in Tabelle«). URL/Parameter dürfen ${row.feld}-Platzhalter enthalten. Bei einer eigenen Aktion schreibt »Ergebnis → Elemente« Ergebnis-Variablen des Laufs in Seiten-Elemente zurück (abhängige Datenquellen laden neu). Je Aktion lässt sich festlegen, **wann** sie an einer Zeile erscheint (»Nur zeigen, wenn«) bzw. benutzbar ist (»Nur benutzbar, wenn«) — dieselben Bedingungen wie bei der bedingten Formatierung. »Symbol je Wert« wechselt das Icon abhängig von einem Feld der Zeile. »Nur Icon zeigen« lässt die Bezeichnung weg — sie bleibt Hinweis beim Überfahren und Name für Vorleseprogramme; ohne Icon bleibt sie sichtbar. »Hinweis beim Überfahren« ersetzt dabei die Bezeichnung (z. B. »Datensatz löschen?«) und darf ${row.feld}-Platzhalter enthalten. (Fach: Verhalten) |
| Kopf- und Fuß-Aktionen | `config.options.headerActions` | table-actions | – | – | Knöpfe über oder unter der Tabelle. Je Aktion wählt »Lage«, wo sie steht: im Kopf oder im Fuß, links- oder rechtsbündig (ohne Angabe: Kopf, rechts). Im Fuß teilen sich die Knöpfe die Zeile mit der Paginierung; ohne Paginierung erscheint die Fuß-Leiste, sobald dort etwas steht. Bei »Aktion ausführen« steht oben die Standard-Aktion »Ausgewählte löschen« (ohne gebaute Aktion; vorausgesetzt ist eine Tabelle des Datenmodells als Datenquelle oder als Ziel unter »Bearbeitung«). »Auf Auswahl anwenden« verarbeitet die markierten Zeilen (Mehrfach-Auswahl nötig). »Ergebnis → Elemente« wie bei Zeilen-Aktionen. Bedingungen (»Nur zeigen, wenn« / »Nur benutzbar, wenn«) gelten hier für **jede** markierte Zeile; ohne Auswahl bleiben sie unausgewertet. »Nur Icon zeigen« und »Hinweis beim Überfahren« wie bei Zeilen-Aktionen. (Fach: Verhalten) |
| Bearbeitung | `config.options.editing` | table-editing | – | – | Inline-Edit und »Neue Zeile« laufen über Aktionen — die Tabelle schreibt nie selbst. Für den Normalfall genügen die Standard-Aktionen »Änderung speichern« bzw. »Datensatz anlegen«: Sie schreiben direkt in die Tabelle des Datenmodells, ohne dass eine Aktion gebaut werden muss. Wie eine neue Zeile **erfasst** wird, wählt »Erfassung«: als Fenster (Vorgabe), direkt in der Tabelle als Entwurfszeile (Enter übernimmt, Esc verwirft) oder auf einer eigenen Seite, die Sie selbst bauen — diese schreibt dann auch selbst, hier wird keine Aktion gebraucht. Ohne gewähltes Speicher-Ziel bleibt eine als »Editierbar« markierte Spalte in der laufenden Seite schreibgeschützt; der Spalten-Editor weist in der Rubrik »Bearbeiten« darauf hin. Welche Spalten bearbeitbar sind und mit welchen Vorgaben (Eingabetyp, Pflichtfeld, Grenzen, Muster, Auswahlwerte, Vorbelegung, Anlegen/Ändern), steht je Spalte im Spalten-Editor. Liest die Tabelle per SQL, wählt »Schreibt in Tabelle«, wohin die Standard-Aktionen schreiben: gelesen wird über die Abfrage, geschrieben in diese Tabelle des Datenmodells. Die Abfrage muss dazu die Spalte record_key der Tabelle liefern (sie darf ausgeblendet sein), und bearbeitbar sind nur Spalten, die es dort gibt — Spalten aus einem Join oder berechnete Werte bleiben lesend. Steht hinter dem ersten FROM eine Tabelle des Datenmodells, schlägt der Editor sie vor. »Öffnen über Ereignis« lässt die Erfassung von außen öffnen: Ein Ereignis dieses Namens (»Ereignis senden« an Knopf, Seitenkopf oder Regel) wirkt wie der eigene Knopf, Felder der mitgeschickten Nutzlast belegen gleichnamige Felder vor. So öffnet die Hauptaktion im Seitenkopf das Anlegen dieser Tabelle; der eigene Knopf in der Leiste lässt sich dann abwählen. (Fach: Verhalten, Kernfeld) |
| Zeilen-Klick | `config.options.onRowClick` | table-row-click | – | – | Ersetzt das Standard-Klickverhalten (Auswahl). (Fach: Verhalten, fortgeschritten) |
| Aktions-Spalte fixieren | `config.options.frozenActions` | Ja/Nein | – | `false` | Hält die Zeilen-Aktions-Spalte beim horizontalen Scrollen am rechten Rand sichtbar. Daten-Spalten werden je Spalte im Spalten-Editor (Fixiert: links/rechts) fixiert. (Fach: Verhalten, fortgeschritten) |
| Zeilen umsortieren | `config.options.rowReorder` | table-row-reorder | – | – | Zeilen per Ziehen (⠿) umsortieren. »Sortierfeld« ist die Spalte, die die Position hält; »Speichern über« die Standard-Aktion »Reihenfolge speichern« (oder eine eigene Aktion). Geschrieben werden nur die Zeilen, deren Position sich wirklich ändert — vorhandene Abstände (10, 20, 30) bleiben erhalten. Der Griff erscheint nur, solange die Tabelle ihre gespeicherte Reihenfolge zeigt: Sortiert der Nutzer nach einer anderen Spalte oder ist gruppiert, verschwindet er. schließt sich aus mit `options.groupBy`, `options.virtualized` (Fach: Verhalten, fortgeschritten) |
| Als CSV | `config.options.exportCsv` | Ja/Nein | – | `false` | Der Knopf steht unten rechts unter der Tabelle, zusammen mit den übrigen Export-Knöpfen. Exportiert werden die angezeigten Spalten. (Fach: Ausgabe, fortgeschritten) |
| Als JSON | `config.options.exportJson` | Ja/Nein | – | `false` | Der Knopf steht unten rechts unter der Tabelle. Je Zeile ein Objekt mit den angezeigten Spalten. (Fach: Ausgabe, fortgeschritten) |
| Als Excel | `config.options.exportXlsx` | Ja/Nein | – | `false` | Erzeugt ein Tabellenblatt aus den **angezeigten** Zeilen und Spalten — also gefiltert, sortiert und in der gewählten Spaltenauswahl. Anders als CSV und JSON entsteht die Datei auf dem Server; sehr große Listen (über 20.000 Zeilen) lehnt der Export ab. (Fach: Ausgabe, fortgeschritten) |
| Formatiert ausgeben | `config.options.exportFormatted` | Ja/Nein | – | `false` | money/datetime-Spalten formatiert exportieren statt Rohwerte. (Fach: Ausgabe, fortgeschritten) |
| Dateiname | `config.options.exportFileName` | Text/Token | – | – | Ohne Endung; ${...}-Tokens erlaubt, z. B. bestellungen-${sys.TODAY}. (Fach: Ausgabe, fortgeschritten) |

## Beispiele

### Beispiel 1: Rechnungsliste: Formate, Plakette nach Bedeutung, Leertext

Betrag als Geld und rechtsbündig, Datum lesbar, der Status als Plakette mit Tönen nach Bedeutung, und ein Leertext, der sagt, was leer heißt (Abhakliste: `design.feinschliff`):

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr." }, { "field": "datum", "title": "Datum", "formatter": { "type": "datetime", "params": { "dateStyle": "medium" } } }, { "field": "betrag", "title": "Betrag", "align": "right", "formatter": { "type": "money", "params": { "currency": "EUR" } } }, { "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "Offen": "info", "Überfällig": "kritisch", "Bezahlt": "gut" } } } } ], "options": { "emptyText": "Keine offenen Rechnungen — alles bezahlt." } } }
```

### Beispiel 2: Record-Store-Liste mit Zeilen-Aktionen

Datenquelle (Reiter „Daten"):

```json
{ "type": "record", "collection": "rechnungen", "orderBy": "datum", "orderDir": "desc" }
```

Zeilen-Aktionen in der Element-Konfiguration — `${row.<feld>}` wird je Zeile aufgelöst. „Löschen" ist hier eine **Standard-Aktion**: Sie muss nicht angelegt werden und bringt Beschriftung, Symbol, roten Stil und Rückfrage mit:

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr." } ], "options": { "rowActions": [ { "type": "navigate", "label": "Öffnen", "url": "/${app.APP_SLUG}/detail?key=${row.record_key}" }, { "type": "run_action", "builtin": "record_delete" } ] } } }
```

### Beispiel 3: Bearbeitbare Liste ohne eine einzige gebaute Aktion

Spalten als „Editierbar" markieren, unter „Bearbeitung" bei „Speichern" die Standard-Aktion „Änderung speichern" wählen und „Neue Zeile" auf „Datensatz anlegen" setzen:

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr.", "edit": { "editable": true } }, { "field": "betrag", "title": "Betrag", "edit": { "editable": true, "inputType": "number" } } ], "options": { "editing": { "saveBuiltin": "record_save_cell", "addRow": { "builtin": "record_create", "title": "Neue Rechnung" } } } } }
```

### Beispiel 4: SQL-Abfrage lesen, in eine Tabelle schreiben

Die Liste zeigt Rechnungen mit dem Namen des Kunden aus einem Join. Gelesen wird per SQL (Reiter „Daten"), geschrieben in die Tabelle `rechnungen` — unter „Bearbeitung" bei „Schreibt in Tabelle" gewählt. Die Abfrage liefert dafür `record_key`; die Spalte bleibt ausgeblendet, „Kunde" nur lesend:

```sql
SELECT r.record_key, r.nummer, r.betrag, k.name AS kunde_name
  FROM rechnungen r JOIN kunden k ON k.record_key = r.kunde
```

```json
{ "type": "table", "config": { "columns": [ { "field": "record_key", "title": "Schlüssel", "visible": false }, { "field": "nummer", "title": "Nr.", "edit": { "editable": true } }, { "field": "betrag", "title": "Betrag", "edit": { "editable": true, "inputType": "number" } }, { "field": "kunde_name", "title": "Kunde" } ], "options": { "editing": { "targetCollection": "rechnungen", "saveBuiltin": "record_save_cell" } } } }
```

Steht hinter dem ersten `FROM` eine Tabelle des Datenmodells, schlägt der Editor sie als Ziel vor; gesetzt wird sie erst auf Klick.

### Beispiel 5: Erfassen in Folge: Entwurfszeile statt Fenster

Mit `mode: "inline"` erscheint die neue Zeile **in** der Tabelle; Enter übernimmt, Esc verwirft. Das Datum ist vorbelegt, die Belegnummer lässt sich nur beim Anlegen setzen (`scope: "create"`), der Vermerk nur später (`scope: "update"`):

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr.", "edit": { "editable": true, "scope": "create", "required": true } }, { "field": "datum", "title": "Datum", "edit": { "editable": true, "inputType": "date", "defaultValue": "${sys.TODAY}" } }, { "field": "vermerk", "title": "Vermerk", "edit": { "editable": true, "scope": "update" } } ], "options": { "editing": { "saveBuiltin": "record_save_cell", "addRow": { "mode": "inline", "builtin": "record_create", "position": "top" } } } } }
```

### Beispiel 6: Erfassen auf einer eigenen Seite

Reicht Feld-je-Spalte nicht (Erklärtexte, Abschnitte, mehrere Sammlungen in einem Schritt), führt `mode: "page"` auf eine Seite, die Sie selbst bauen. Sie erfasst mit Ihren Elementen und **schreibt selbst** — hier wird darum keine Aktion gebraucht, nur eine Adresse (${…}-Tokens erlaubt):

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr." } ], "options": { "editing": { "addRow": { "mode": "page", "url": "/${app.APP_SLUG}/erfassen?kunde=${params.KUNDE}", "label": "Rechnung erfassen" } } } } }
```

Auf der Zielseite nennt das `record-form` im Feld `reloadRefs` den Referenznamen dieser Tabelle — dann ist die Liste nach dem Zurückgehen aktuell.

### Beispiel 7: Theke und Tablet: Zeilen als Karten

Mit `options.cards` wird jede Zeile eine Karte: Titel groß oben, Plaketten oben rechts, darunter die Felder und am Fuß die Zeilen-Aktionen als große Knöpfe (mindestens 44 px — wie mit `options.touch`). Datenquelle, Formate, `visibleIf`/`disabledIf`, Rückfragen und Zeilen-Formatierung wirken wie in der Tabelle; in einer schmalen Spalte stehen die Karten untereinander. Die Spalten-Filter der Tabelle (`columns[].filter`) stehen als Leiste über den Karten, in Fingergröße (44 px), und filtern wie im Tabellenkopf; eigene Filter-Elemente braucht es dafür nicht.

```json
{ "type": "table", "config": { "columns": [ { "field": "kunde", "title": "Kunde" }, { "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "bereit": "gut", "offen": "warnung" } } } }, { "field": "abholung", "title": "Abholung", "formatter": { "type": "datetime", "params": { "dateStyle": "short", "timeStyle": "short" } } }, { "field": "artikel", "title": "Artikel" } ], "options": { "cards": true, "cardTitle": "kunde", "cardBadges": ["status"], "cardFields": ["abholung", "artikel"], "rowActions": [ { "type": "run_action", "label": "Abgeholt", "actionId": 12, "variant": "primary", "visibleIf": [ { "field": "status", "op": "==", "value": "bereit" } ] } ] } } }
```

## Tipps & Stolperfallen

- Bei großen Datenmengen serverseitiges Paging (`serverMode`) bzw. Virtualisierung aktivieren.
- **Vorgaben in der aktuellen Optik (Optik-Generation 2, neue Apps):** Ohne Angabe füllt die Tabelle die Breite ihres Elements (`layoutMode: "fill"`) — die Textspalten nehmen den zusätzlichen Platz, Beträge, Zahlen, Daten und Plaketten bleiben so breit wie ihr Inhalt, und eine leere Tabelle wird nicht breiter als ihr Element. Die Blätterleiste erscheint erst, wenn es mehr als eine Seite gibt (`options.pagerAlways: true` hält sie), und die Spalten-Filter stehen hinter dem Knopf „Filter“ über der Tabelle, der zeigt, wie viele Filter wirken (`options.filterRow: "open"` stellt sie als Zeile unter die Köpfe). Auf einer scrollenden Seite ohne füllendes Element wächst die Tabelle mit ihren Zeilen („Höhe: Nach Inhalt“); „Zeilen“ im Fach „Platzierung“ hält eine feste Höhe. Die Tabelle steht auf einer Abschnittskarte: Titel, „Filter“, Export und „Neue Zeile“ teilen sich deren Kopfzeile (der Export stand vorher in einer Leiste unter der Tabelle), die Optik `card` ist darin überflüssig, und der Tabellen-Stil der App wird auf der Karte sichtbar; „Als Karte zeigen“ (`sectionCard: false`) wählt sie ab, als Karten-Liste (`options.cards`) hat die Tabelle keine. Apps der bisherigen Optik behalten ihr Verhalten, bis sie in „Erscheinungsbild“ umgestellt werden.
- „Spalten aus Tabelle lesen" (bei einer SQL-Quelle: „aus Abfrage lesen") ergänzt im Spalten-Editor die fehlenden Spalten — bei einer Tabelle des Datenmodells mit Filter, Format und den **Bearbeiten-Vorgaben**, die das Speichern braucht: Eingabetyp nach Feldtyp (Datum mit Uhrzeit als eigener Typ), Pflichtfeld, das Schlüsselfeld nur beim Anlegen, Auswahlwerte und die Vorgabe des Modells als Vorbelegung. Vorhandene Spalten bekommen fehlende Bearbeiten-Vorgaben nachgetragen; Gesetztes bleibt, und eine Spalte mit abgewähltem „Editierbar" bleibt aus — ein zweiter Klick kostet also keine Einstellung. Beziehungen zeigen ihr Label und bleiben ohne Bearbeiten. Ein Speicher-Ziel wählt „Spalten lesen" nicht: Das bleibt die Entscheidung unter „Bearbeitung".
- **Formate aus dem Datenmodell:** Bei einer Tabelle des Datenmodells (`record`-Quelle) zeigt der Knopf „Formate aus dem Datenmodell übernehmen“ im Spalten-Editor, welche Spalten **ohne** Format das Format ihres Feldes bekämen — Auswahl → Plakette (`badge`, mit kurzen Wertbedeutungen als Bezeichnungen), Zahl → Geldbetrag bzw. Prozent, wenn die Einheit des Feldes oder seine Beschriftung Euro bzw. `%` nennt („Netto (EUR)“), sonst Zahl in der Anzeigesprache (Jahre und Nummern bleiben roh), Datum und Zeitpunkt → `datetime`, Ja/Nein → ✓/✗ — und übernimmt es erst auf Klick. Ein gesetztes Format bleibt. Er meldet auch, was das Datenmodell nicht hergibt: Auswahlwerte, die wie Kennungen aussehen (`in_arbeit`), ohne Beschriftung — die Bezeichnungen setzt man dann an der Spalte. Der Bau-Assistent wendet dieselbe Regel an, wenn er eine Tabelle anlegt oder Spalten hinzufügt; bestehende Spalten fasst er nicht an. Bei einer SQL-Quelle kennt eine Spalte ihr Feld nicht — dort bleibt das Format Handarbeit.
- Der Feldname wird aus den Feldern der Datenquelle gewählt. Freie Eingabe braucht nur, was dort nicht steht: berechnete Spalten und SQL-Aliase.
- Die Reihenfolge der Spalten ist die Spaltenfolge der laufenden Tabelle: am Griff (⠿) ziehen oder mit den Pfeilen um eine Position schieben.
- Das Aussehen wählt „Optik" (Fach „Darstellung"): zehn fertige Gestaltungen (`options.look`: `standard`, `minimal`, `zebra`, `grid`, `dense`, `airy`, `contrast`, `accent`, `card`, `ledger`), als Kacheln mit der echten Tabelle in der Vorschau — zugeklappt, bis „Ändern" sie öffnet; eine Wahl klappt sie wieder zu. Sie folgen Hell/Dunkel und dem Erscheinungsbild der App; „Gestreift" und „Kompakt" gelten zusätzlich und gewinnen.
- Header-Filter stehen in einer eigenen Zeile unter den Überschriften — alle Überschriften auf einer Linie, alle Filter auf der nächsten, darüber gegebenenfalls die Spaltengruppen. Die „Mehrfachauswahl" ist ein Aufklappfeld mit einem Häkchen je Wert („Alle", der gewählte Wert oder „3 ausgewählt"); ab neun Werten hat es ein Suchfeld.
- „Filter voneinander abhängig" (Fach „Ordnung", `options.dependentFilters: true`): Auswahl und Mehrfachauswahl bieten nur Werte an, die es unter den **übrigen** gesetzten Filtern noch gibt — ist „Kategorie = Musik" gewählt, zeigt „Disk" nur noch die Träger mit Musik. Der eigene Filter zählt nicht mit, Gewähltes bleibt in der Liste. Im serverseitigen Betrieb rechnet der Server die Werte; dort wirken nur die Text- und Auswahl-Filter, die er auch beim Blättern anwendet.
- Breite Tabellen aufräumen: „Spaltengruppen" (Fach „Ordnung", Schublade „Spalten") fasst Spalten unter einer Überschrift zusammen, die sich per ▾/▸ zu- und aufklappen lässt (`options.columnGroups: [{ "title": "Anschrift", "columns": ["strasse", "ort"], "keep": ["ort"], "collapsed": true }]`). Zugeklappt bleiben die `keep`-Spalten stehen (ohne Angabe die erste); mit „Layout merken" gilt der Zustand je Nutzer.
- Knöpfe über **und unter** der Tabelle: Unter „Kopf- und Fuß-Aktionen" wählt jede Aktion ihre Lage (`placement`: `top-right` als Vorgabe, `top-left`, `bottom-left`, `bottom-right`). Die Export-Knöpfe stehen unten rechts; im Fuß teilen sich die Knöpfe die Zeile mit der Paginierung.
- Inline-Edit und „Neue Zeile" laufen immer über Aktionen (`options.editing`) — die Tabelle schreibt nie selbst. Das Häkchen „Editierbar" an einer Spalte genügt also nicht: Ohne gewähltes Speicher-Ziel bleibt die Spalte in der laufenden Seite schreibgeschützt. Für den Normalfall genügt dafür die Standard-Aktion „Änderung speichern" — eine eigene Aktion braucht erst, wer mehr tun will als das Feld zu schreiben.
- Jedes „Aktion wählen"-Feld bietet oben **Standard-Aktionen** an: fertige Schreibvorgänge auf der Tabelle des Datenmodells, die niemand anlegen muss (löschen, ausgewählte löschen, duplizieren, Änderung speichern, Datensatz anlegen). Sie brauchen eine Tabelle als Ziel: die der `record`-Datenquelle oder — bei einer SQL-Quelle — die unter „Bearbeitung" bei „Schreibt in Tabelle" gewählte. Ohne Ziel erscheint der Knopf in der laufenden Seite nicht.
- Bei einer SQL-Quelle mit Zieltabelle bringt „Spalten aus Abfrage lesen" die Bearbeiten-Vorgaben des Datenmodells für jede Spalte mit, die in der Zieltabelle ein gleichnamiges Feld hat; Spalten aus einem Join oder berechnete Werte bleiben ohne Bearbeiten. Ist eine solche Spalte trotzdem als „Editierbar" markiert, nennt der Editor sie — Speichern würde dort scheitern.
- Wie eine neue Zeile **erfasst** wird, ist eine eigene Wahl unter „Bearbeitung" → „Erfassung": Fenster (Vorgabe), Entwurfszeile in der Tabelle oder eigene Seite. Alle drei schreiben über dasselbe Ziel — außer der Seiten-Variante, die selbst schreibt.
- Soll die Erfassung als Overlay über der Liste erscheinen statt als eigene Seite: ein `dialog`-Element mit eigenen Kind-Elementen anlegen und über eine Kopf-Aktion `emit_event` mit dessen `openEvent` öffnen. Dafür braucht es keinen eigenen Erfassungs-Modus.
- **Erfassung von außen öffnen:** `options.editing.addRow.openEvent` nennt ein Ereignis; sendet ein Knopf, eine Regel oder die Hauptaktion des Seitenkopfs es (`emit_event`), öffnet die Tabelle ihre Erfassung wie mit dem eigenen Knopf — Felder der mitgeschickten Nutzlast belegen gleichnamige Anlege-Felder vor. `showButton: false` nimmt den Knopf „Neue Zeile“ dann aus der Leiste der Tabelle: `{ "editing": { "addRow": { "builtin": "record_create", "openEvent": "neuer-auftrag", "showButton": false } } }` und im Seitenkopf `{ "primaryAction": { "label": "Neuer Auftrag", "type": "emit_event", "eventName": "neuer-auftrag" } }`.
- **Auswahl ohne Angabe:** Liest ein anderes Element der Seite die gewählte Zeile (`${page.elements.<ref>.value.<feld>}` in einem Formular, einer zweiten Liste oder einer Regel), wählt ein Klick eine Zeile auch ohne `options.selectable` — das Formular daneben zeigt sie. `selectable: ""` (Nein) schaltet das ab; ein eigener Zeilenklick (`onRowClick`) gewinnt.
- **Gruppieren nach einer ausgeblendeten Spalte** (`groupBy` auf eine Spalte mit `visible: false`) wirkt: Der Name der Gruppe steht dann in der ersten Spalte.
- **Schmale Bildschirme (aktuelle Optik):** Passt die Tabelle nicht in ihren Platz, weichen Spalten in eine aufklappbare Detailzeile, statt dass die Tabelle quer scrollt (`options.responsive` ist Vorgabe, `false` schaltet ab). Trägt keine Spalte eine eigene Einklapp-Priorität (`responsivePriority`), kommt sie aus dem Format: Die erste Spalte bleibt, dann Status-Plaketten, Beträge und Zahlen, Text; Datum, Verweise und Kennungen weichen zuerst. Wer eine Priorität setzt, entscheidet für alle Spalten — dann gilt nur, was gesetzt ist.
- Anlegen und Ändern sind je Spalte trennbar („Eingabe erlaubt"): Eine Belegnummer wird beim Anlegen gesetzt und danach nie wieder (`scope: "create"`), ein Bearbeitungsvermerk erst später (`scope: "update"`). Dazu die Vorbelegung beim Anlegen (`defaultValue`, token-fähig — z. B. `${sys.TODAY}`). „Nie – beim Anlegen vorbelegen" (`scope: "preset"`) setzt die Vorbelegung still, ohne Eingabefeld und ohne Änderbarkeit in der Zelle — etwa `${user.USERNAME}` für den Erfasser.
- Sobald „Neue Zeile" aktiv ist, **prüft der Editor**, ob damit überhaupt ein Eintrag entstehen kann: Pflichtfelder des Datenmodells, die keine Spalte erfasst (rot — jedes Anlegen scheitert), sowie nicht erfasste Schlüssel- und Eindeutigkeits-Felder und feste Vorbelegungen eindeutiger Felder (gelb — der Eintrag entsteht, taugt aber nichts). Die Meldung blockiert nicht; sie steht direkt unter der Einstellung, die sie verursacht, und nennt je Feld die Wege hinaus: „Beim Anlegen erfassen" (legt die Spalte notfalls an), „Vorbelegung setzen" (springt ins Feld der Spalte) und „Im Datenmodell klären" (öffnet den Datenmodell-Editor in einem neuen Fenster, mit den nächsten Schritten zum Befund). „Warum?" erklärt, wo was einzustellen ist.
- Ein Pflichtfeld muss **nicht** als Spalte in der Liste stehen: Eine ausgeblendete Spalte mit „Nur beim Anlegen" ist ein reines Erfassungsfeld und erscheint nur im Fenster. In der **Entwurfszeile** geht das nicht — sie hat nur die Zellen der sichtbaren Spalten, und der Editor weist darauf hin. Alternativ bekommt das Feld eine Vorbelegung; sie zählt als erfasst, solange die Spalte beim Anlegen erfasst oder still vorbelegt wird — eine Vorbelegung an einer nicht bearbeitbaren Spalte reist nicht mit.
- Soll eine Nummer **hochzählen** (Rechnungs-, Auftragsnummer — auch formatiert wie `R-2026-0042`), gehört das ins Datenmodell: „Automatisch vergeben" am Feld. Dann braucht die Tabelle dafür weder Spalte noch Vorbelegung, und die Anlege-Prüfung zählt das Feld als erfasst. Aus dem Befund führt „Im Datenmodell klären" mit diesem Schritt dorthin.

## Vertiefung

<details>
<summary>Rezept: Bearbeiten-Flow (Tabelle → Formular)</summary>

Der Standard-Flow „Liste → Datensatz bearbeiten" kombiniert drei Bausteine:

1. Zeilen-Aktion `navigate` mit `url: "/${app.APP_SLUG}/bearbeiten?record_key=${row.record_key}"` (Beispiel oben). App-Seiten liegen unter `/<App-Kürzel>/<Seite>` — `${app.APP_SLUG}` setzt das Kürzel ein und bleibt beim Umbenennen der App richtig; `/bearbeiten` allein wäre eine Adresse außerhalb der App. Bleibt es bei derselben Seite, genügt `?record_key=…`.
2. Auf der Zielseite ein `record-form` derselben Tabelle mit `prefillFromParams: true` — es liest `${params.record_key}` und lädt den Datensatz.
3. `reloadRefs` des Formulars nennt den Referenznamen der Tabelle, damit die Liste nach dem Speichern aktualisiert.

</details>

<details>
<summary>Alle Formatter (`columns[].formatter`)</summary>

Jede Spalte formatiert über `{ "type": "<art>", "params": { … } }`. Ohne Formatter zeigt die Zelle den Rohwert — eine Zahl dann mit Punkt statt Komma. **`money` nur für Geld:** Er setzt immer ein Währungszeichen; Stunden, Mengen und Prozente gehören zu `number` bzw. `percent`. Unbekannte Parameter wirken nicht.

| Art | Parameter | Beispiel |
|---|---|---|
| `money` | `currency` (Vorgabe `EUR`), `precision` | `1.240,00 €` |
| `number` | `precision` (Nachkommastellen), `suffix` (Einheit, z. B. `" h"`), `suffixField` (Spalte der Zeile mit der Einheit — „250 m“ neben „120 Stk“; leer: `suffix`) | `{ "precision": 2, "suffix": " h" }` → `6,50 h` |
| `percent` | `precision` (Vorgabe 1), `factor` (`true`: 0,42 → 42 %; `false`: 42 → 42 %) | `{ "factor": false }` → `3,8 %` |
| `datetime` | `dateStyle`, `timeStyle` (`short`/`medium`/`long`), `invalidPlaceholder` | `{ "dateStyle": "medium" }` → `04.11.2026` |
| `relativeTime` | — | `vor 5 Minuten` |
| `duration` | `unit` (`ms` Vorgabe, `s`) | `12394` → `12,4 s` |
| `bytes` | `precision` | `1536` → `1,5 kB` |
| `badge` | `labels` (Wert → Text), `colors` (Wert → `red`/`green`/`yellow`/`blue`/`gray` oder Ton `kritisch`/`warnung`/`gut`/`info`/`neutral`) | Status-Plakette |
| `traffic` | `green`, `yellow`, `red` (je eine Liste von Werten) | Ampelpunkt vor dem Wert |
| `progress` | `min`, `max` (Vorgabe 0/100), `color`, `legend` (`percent`/`value`) | Balken |
| `tickCross` | `allowEmpty` | ✓ / ✗ |
| `link` | `url` oder `urlField`, `labelField`, `target` | Verweis |
| `highlight` | `terms` oder `termsField` | Suchbegriffe markiert |
| `shortId` | `length` (Vorgabe 8) | gekürzte Kennung |
| `star` | `stars` (1–10, Vorgabe 5) | Sterne-Bewertung |
| `image` | `urlPrefix`, `width`, `height` (Vorgabe 40), `alt` | Vorschaubild |
| `color` | — | Farbfeld zum Wert |
| `downloadLink` | `urlTemplate`, `labelTemplate`, `icon`, `target` | Download-Verweis |
| `rownum` | — | laufende Nummer |

</details>

<details>
<summary>Anti-Beispiel: veraltete Spalten-Form</summary>

So **nicht** — `header` und `format` existieren nicht (richtig: `title` + `formatter`-Objekt):

```jsonc
{ "field": "betrag", "header": "Betrag", "format": "currency" }
```

</details>

## Verwandte Elemente

- pivot-table – Kreuztabelle
- detail-card – Einzeldatensatz
- record-form – Bearbeiten
- spreadsheet – frei editierbares Raster
