import type { HelpSpec } from './render.js';

/**
 * Design guides (category `design`, ADR 0088):
 * the knowledge of HOW a good page comes about, not WHAT a building block can do. One source, four
 * output channels (ADR 0060): Help center (human), builder agent (`get_config_help` with scope
 * `design.<thema>`), MCP (`apps_help`) and the skill export.
 *
 * Conventions: `guide: true` (no parameter section); code blocks as ```jsonc — the
 * guides deliberately show ILLUSTRATIVE excerpts, the complete, Zod-valid examples
 * are in the building-block helps (`element/<typ>.md` …).
 */
export const DESIGN_SPECS: Record<string, HelpSpec> = {
  'seiten-anatomie': {
    label: 'Seiten-Anatomie',
    guide: true,
    summary:
      'Seitenarten statt eines Rezepts: Jede Seite folgt dem Muster ihrer Aufgabe — und sechs Regeln für alle: Seitenkopf mit Hauptaktion, Kacheln nur mit Ziel, eine Hauptliste, Stammdaten mit Dialog, keine Seite aus Verweisen, füllen oder scrollen.',
    overview:
      'Eine gute Seite beantwortet in drei Sekunden drei Fragen: Wo bin ich? Was ist der Stand? ' +
      'Was kann ich hier tun? Ein festes Rezept für jede Seite — Text als Kopf, eine Reihe Kacheln, ' +
      'darunter Tabellen — beantwortet sie schlecht: Fünf Apps aus fünf Branchen sahen damit gleich ' +
      'aus, und Kacheln standen auch dort, wo keine Zahl zu einer Handlung führte. Darum gibt es ' +
      '**Seitenarten**, jede mit ihrem Muster, und **sechs Regeln**, die für alle gelten.\n\n' +
      '**Die Seitenarten** (`archetype` von `layout_page` — die Werkzeugbeschreibung nennt zu jeder ' +
      'die Abschnitte, die Varianten und ob die Seite füllt oder scrollt):\n\n' +
      '| Seitenart | Wofür | Kern |\n' +
      '|---|---|---|\n' +
      '| `startseite` | Start, „heute zu tun“ | Seitenkopf mit der Hauptaktion des Tages, 3–4 Kacheln mit Sprungziel, **ein** Reiter-Element mit den Listen |\n' +
      '| `stammdaten` | Kunden, Artikel, Mitarbeiter | eine Tabelle, die den Bildschirm füllt; Anlegen im Dialog |\n' +
      '| `liste-detail` | Vorgänge einzeln bearbeiten | Tabelle, daneben die gewählte Zeile als Formular oder Detailkarte |\n' +
      '| `erfassung` | eigene Eingabeseite, etwa die Zeiterfassung am Tablet | ein zentriertes Formular, sonst nichts |\n' +
      '| `arbeitsvorrat` | Freigaben, Aufgaben | ein Board oder Posteingang, der den Bildschirm füllt |\n' +
      '| `planung` | Einsätze, Termine | ein Kalender, der den Bildschirm füllt |\n' +
      '| `dashboard` | Auswertung | Diagramme, je eines für eine Frage; höchstens eine Tabelle |\n' +
      '| `monitor` | Betrieb, Eingang | Kacheln mit Ton, ein Verlauf, die Ereignistabelle |\n\n' +
      '**Die Regeln für jede Seitenart:**\n\n' +
      '1. **Kopf: der Seitenkopf mit der Hauptaktion — oder gar keiner.** Das Element `page-header` ' +
      'trägt den Titel (leer: der Name der Seite), einen Satz Zweck und die **Hauptaktion** der Seite, ' +
      'höchstens zwei Knöpfe. Eine Aktion ist ein Verweis (`navigate`), ein Dialog (`emit_event` mit ' +
      'dem Öffnen-Ereignis des Dialogs) oder ein Ablauf (`run_action`). Hat die Seite nichts zu sagen, ' +
      'was ihr Name nicht schon sagt, bekommt sie **keinen** Kopf: In der aktuellen Optik ' +
      '(Optik-Generation 2, jede neue App) zeigt die Plattform dann den Seitentitel. Einen Kopf aus ' +
      'einem `text`-Element baut der Assistent nicht mehr — bestehende bleiben gültig und stehen ab ' +
      'Generation 2 im selben Maß wie der Seitenkopf. Soll die Hauptaktion einen Eintrag in einer ' +
      'Tabelle derselben Seite anlegen, sendet sie das Öffnen-Ereignis der Tabelle (`emit_event` mit ' +
      '`options.editing.addRow.openEvent`); deren eigener Knopf kann dann weg (`showButton: false`).\n' +
      '2. **Kacheln nur, wenn sie zu einer Handlung führen.** Drei, höchstens vier; jede mit ' +
      'Klickziel (`url`: eine Seite mit Filter oder `#<urlKey>=<key>` für einen Reiter derselben ' +
      'Seite), einer Unterzeile, die sagt, was dahinter steckt, und — wo der Wert eine Bewertung ' +
      'trägt — einem Ton (`tone`). Eine Zahl, die zu keiner Handlung führt, ist keine Kachel: ' +
      'weglassen. Eine Kachelreihe, die niemand braucht, kostet die Zeile, in der die Liste ohne ' +
      'Scrollen sichtbar wäre.\n' +
      '3. **Eine Hauptliste.** Weitere Listen stehen in **einem** Reiter-Element (`tabs`) mit Zähler ' +
      'je Reiter (`tabs[].count: true`), nicht untereinander gestapelt. Wer zwei gleichrangige ' +
      'Hauptinhalte braucht, braucht zwei Seiten.\n' +
      '4. **Stammdaten: eine Tabelle, Anlegen im Dialog.** Kunden, Artikel, Mitarbeiter baut ' +
      '`generate_crud_page` in einem Aufruf: eine Tabelle, die den Bildschirm füllt, „Neue Zeile“ ' +
      'öffnet einen Dialog (`form: "dialog"`; bei wenigen kurzen Feldern `"list"` mit Entwurfszeile), ' +
      'bearbeitet wird in der Zeile. Wer Vorgänge einzeln durcharbeitet, nimmt `form: ' +
      '"master-detail"` (Formular neben der Liste) — das ist die Seitenart `liste-detail`.\n' +
      '5. **Keine Seite aus Verweisen.** Eine Sammelseite mit Verweis-Knöpfen zu anderen Seiten kann ' +
      'weniger als das Menü: Die Ziel-Seiten kommen im Menü unter einen Ordner (`set_navigation` mit ' +
      '`parentId`). Der Oberflächen-Linter meldet Seiten, die nur aus Verweisen bestehen.\n' +
      '6. **Füllen oder scrollen.** Ist der Kern der Seite **eine** lange Liste, ein Board oder ein ' +
      'Kalender (`stammdaten`, `liste-detail`, `arbeitsvorrat`, `planung`), füllt er den Rest des ' +
      'Bildschirms (`fill: true` am Abschnitt). Soll die Seite nie scrollen, ist sie eine ' +
      '**Arbeitsfläche** (`fit: "viewport"`) — Stammdaten, Board und Kalender; die Bauformen von ' +
      '`generate_crud_page` setzen sie am Desktop selbst. Hat die Seite mehrere ' +
      'Teile (`startseite`, `dashboard`, `monitor`, `erfassung`), **scrollt** sie, und nichts füllt.\n\n' +
      'Eine **Erfassungsseite** bleibt karg: zentriertes Formular, sonst nichts — jedes ' +
      'zusätzliche Element konkurriert mit dem Ausfüllen. Kurze Felder stehen **nebeneinander**: Ein ' +
      '`record-form` ohne `layout` stellt sie in der aktuellen Optik (Optik-Generation 2) von selbst ' +
      'zu zweit; in Formular-Containern und Reitern gibt `slotSpan` am Kind die Breite (z. B. 6 + 6 ' +
      'oder 8 + 4). Ein Knopf ist nicht voll breit — ein Jahresfeld über die ganze Bildschirmbreite liest sich wie ein Fehler. ' +
      'Die Platzierung übernimmt die Plattform ' +
      '(typ-bewusste Slots + `layout_page` mit Seitenarten); wer baut, steuert über die **Reihenfolge** ' +
      'und die **Section-Zuordnung**, nie über Koordinaten.\n\n' +
      '**Den Bildschirm füllen.** Ist der Hauptinhalt eine lange Liste, ein Board oder ein Kalender, ' +
      'soll er nicht auf einer festen Höhe stehen bleiben, sondern den Rest des Bildschirms nutzen. ' +
      'Im Fach „Platzierung" heißt das **Höhe: Rest füllen** (im Canvas der Knopf mit dem Pfeil nach ' +
      'unten oder ein Doppelklick auf den unteren Griff), für den Bau-Agenten `fill: true` am Abschnitt. ' +
      'Das Element wächst dann bis an den unteren Rand; was darüber steht, wird abgezogen, was darunter ' +
      'steht, rutscht an den unteren Rand. Die eingestellte Höhe bleibt die **Mindesthöhe** — auf einem ' +
      'kleinen Bildschirm scrollt die Seite wie gewohnt. **Breite: Bis zum Rand** hält ein Element an der ' +
      'rechten Kante, auch wenn sich die Spaltenzahl ändert. Die Seitenhöhe **Arbeitsfläche** (Raster-' +
      'Einstellungen, für den Agenten `fit: "viewport"`) geht einen Schritt weiter: Die Seite scrollt nie, ' +
      'füllende Elemente schrumpfen und scrollen innen — gedacht für Boards, Kalender und Stammdaten-Tabellen.\n\n' +
      '**Mehrere Listen: Reiter statt Stapel.** Eine Startseite mit „Termine heute“, „Offene ' +
      'Störungen“ und „Fällige Prüfungen“ stellt die Listen in **ein** Reiter-Element: Jeder Reiter ' +
      'zeigt seine Zeilenzahl (`tabs[].count: true`), und die Kacheln darüber springen in den ' +
      'passenden Reiter (`urlKey` am Reiter-Element, `key` je Reiter, Klickziel `#<urlKey>=<key>`). ' +
      'In der aktuellen Optik (Optik-Generation 2) wächst der Reiter mit seinem Inhalt. Nur wenn ' +
      'Listen **zugleich** gelesen werden müssen, stehen sie untereinander — dann ist jede **so hoch ' +
      'wie ihre Zeilen**: Im Fach „Platzierung“ heißt das **Höhe: Nach Inhalt**, für den Bau-Agenten ' +
      'der Abschnitt `"kind": "lists"`. Eine leere Liste bleibt klein, eine volle wächst bis etwa ' +
      'zwölf Zeilen und scrollt darüber innen; die Seitengröße (`options.pageSize`, 5–10) legt fest, ' +
      'wie viele Zeilen eine Liste zeigt, bevor sie blättert. Nur auf scrollenden Seiten. In der ' +
      'aktuellen Optik ist „Nach Inhalt“ für Tabellen die Vorgabe, sobald die Seite scrollt und ' +
      'nichts füllt — eine feste Höhe versteckte sonst Zeilen im inneren Scrollbereich, und die Seite ' +
      'wirkte vollständig.\n\n' +
      '**Der Seitentitel kommt von der Plattform, wenn der Kopf fehlt.** In der aktuellen Optik ' +
      '(Optik-Generation 2) setzt die Seite ihren Titel (`meta.title`, derselbe Name wie im Menü) als ' +
      'Überschrift über den Inhalt, sobald sie **nicht mit einem Kopf beginnt**. Ein Kopf ist das ' +
      '**erste Element in Bildschirm-Reihenfolge** (oberste Zeile, darin das linke) — ein Seitenkopf ' +
      '(`page-header`) oder ein Text, dessen Inhalt mit einer Überschrift anfängt (`# …` im Markdown, ' +
      '`<h1>`…`<h6>` im HTML). Ein Hinweissatz ' +
      'ohne Überschrift, eine Tabelle oder eine Kachel oben bekommen den Titel darüber; ein Kopf im ' +
      'Container zählt, einer in einem Reiter nicht. Wer selbst einen Kopf baut, bekommt keinen zweiten. ' +
      'Abschalten je Seite: Seiteneinstellung **Überschrift zeigen** (`meta.headingVisible: false`); eine ' +
      'eigene **Überschrift** (`meta.heading`) ersetzt den Titel. Füllt die Seite den Bildschirm, wird die ' +
      'Höhe des Titels abgezogen. In Apps ohne Generation 2 gibt es diesen Titel nicht — dort braucht ' +
      'eine Seite ab drei Elementen einen Seitenkopf (der Design-Linter meldet es).\n\n' +
      '**Jede Datenfläche steht auf einer Karte.** In der aktuellen Optik (Optik-Generation 2) tragen ' +
      'Tabelle, Diagramm, Reiter, Kachel, Kennzahlen-Gruppe, Formular, Kalender, Aufgabenliste und die ' +
      'Workflow-Bausteine dieselbe Abschnittskarte: Fläche, feiner Rahmen, Titelzeile mit den Knöpfen ' +
      'rechts — keine Liste liegt mehr nackt auf dem Seitengrund. Der Titel eines Elements (`title`) ist ' +
      'die Titelzeile der Karte; bei der Tabelle stehen „Filter“, Export und „Neue Zeile“ in derselben ' +
      'Zeile. Kein eigenes Text-Element als Überschrift über eine Tabelle stellen — es kostet eine ' +
      'Rasterzeile und steht außerhalb der Karte. Texte, Knöpfe, Verweise und Eingabefelder bekommen ' +
      'keine Karte; ein Reiter trägt eine für alle seine Inhalte, und in Dialogen und Formular-' +
      'Containern gibt es keine Karte in der Karte. Abwählen je Element: **Als Karte zeigen** ' +
      '(`sectionCard: false`), etwa für eine Kachel, die bewusst frei stehen soll.',
    constraints: [
      'Ein Hauptinhalt je Seite — getrennte Anliegen werden getrennte Seiten (Navigation ist billig, ein überladener Bildschirm nicht).',
      'Der Abschluss jedes Seitenbaus ist EIN `layout_page`-Aufruf mit der passenden Seitenart (`archetype`) — er erzeugt Desktop, Tablet und Mobile zugleich und stellt einen Seitenkopf immer nach oben.',
      'Füllen bekommt nur der Hauptinhalt, und unter ihm steht höchstens eine schmale Fußzeile — alles darunter rutscht an den unteren Rand und nimmt ihm den Platz (der Design-Linter warnt ab mehr als drei Rasterzeilen).',
      'Die Arbeitsfläche braucht ein füllendes Element; ohne eines bleibt sie wirkungslos. Auf dem Handy setzt der Agent sie nie — dort bleibt die Seite eine Rolle, die man scrollt.',
    ],
    examples: [
      {
        title: 'Startseite als Abschnittsfolge (layout_page)',
        body:
          'Elemente: 11 Seitenkopf, 12–14 Kacheln (je mit `url` `"#liste=<key>"`), 15 Reiter-Element ' +
          'mit `urlKey` `"liste"` und drei Reitern (`count: true`, darin je eine Tabelle):\n\n' +
          '```jsonc\n' +
          '{\n' +
          '  "archetype": "startseite",\n' +
          '  "sections": [\n' +
          '    { "kind": "page-header", "elementIds": [11] },\n' +
          '    { "kind": "kpi-row",     "elementIds": [12, 13, 14] },\n' +
          '    { "kind": "full",        "elementIds": [15] }\n' +
          '  ]\n' +
          '}\n' +
          '```\n\n' +
          'Die Tabellen in den Reitern stehen in keinem Abschnitt — der Reiter platziert sie. Die ' +
          'Kachel „Überfällig“ mit `"url": "#liste=ueberfaellig"` öffnet den Reiter mit diesem `key`; ' +
          'die Seite scrollt, nichts füllt.',
      },
      {
        title: 'Stammdaten in einem Aufruf (generate_crud_page)',
        body:
          '```jsonc\n' +
          '{ "collection": "kunden", "form": "dialog", "title": "Kunden" }\n' +
          '```\n\n' +
          'Eine Tabelle, die den Bildschirm füllt (Arbeitsfläche); „Neue Zeile“ öffnet einen Dialog, ' +
          'bearbeitet wird in der Zeile. Kein Kopf-Element: Der Seitentitel steht darüber.',
      },
    ],
    tips: [
      'Der Seitenkopf trägt Titel UND Zweck: Titel „Offene Anträge“, Zweck „Genehmigen oder zurückweisen — die ältesten zuerst.“, nicht nur „Anträge“.',
      'Halbbreite Elemente treten paarweise auf — ein einzelnes halbbreites Element lässt die halbe Zeile leer.',
      'Tabellen und Boards brauchen die volle Breite (nie unter 8 Spalten); Quetschen erzeugt Spalten-Abschneiden statt Übersicht. Ausnahme: eine Tabelle als Karten (`options.cards`) — sie darf schmal neben dem Formular stehen, die Karten stehen dann untereinander.',
      'Seiten-Hilfe nicht vergessen: `update_page` mit `help` — ein Absatz, wozu die Seite da ist und wie man sie benutzt.',
    ],
    related: [
      'element/page-header',
      'element/tabs',
      'element/kpi',
      'design/element-wahl',
      'design/sprache-und-microcopy',
    ],
  },

  'element-wahl': {
    label: 'Element-Wahl',
    guide: true,
    summary:
      'Welcher Baustein für welchen Zweck — je Baustein wann ja und wann nein (Seitenkopf, Kachel, Kennzahlen-Gruppe, Reiter, Detailkarte, Verlauf, Zustand, Fortschritt) und welche Diagrammform zu welcher Frage gehört.',
    overview:
      'Falsche Bausteine sind der häufigste Grund, warum eine Seite „generiert“ aussieht. Die Wahl ' +
      'folgt der Frage, die das Element beantwortet. **Was auf eine Seite gehört** — Kopf oder keiner, ' +
      'Kacheln nur mit Ziel, eine Hauptliste — regelt `design.seiten-anatomie`; hier steht, **welcher ' +
      'Baustein** es umsetzt.\n\n' +
      '**Gliederung, Kennzahlen und Detail — wann ja, wann nein:**\n\n' +
      '| Baustein | Wann ja | Wann nein |\n' +
      '|---|---|---|\n' +
      '| `page-header` | Die Seite hat eine Hauptaktion oder etwas zu sagen, was ihr Name nicht sagt: Titel, ein Satz Zweck (`description`), höchstens zwei Knöpfe. | Als Überschrift über einer Tabelle — das ist der `title` des Elements. Kein `text`-Element als Seitenkopf; ohne Kopf zeigt die Plattform in der aktuellen Optik den Seitentitel (Regel 1 in `design.seiten-anatomie`). |\n' +
      '| `kpi` | Eine Zahl mit eigener Abfrage, die zu einer Handlung führt: Beschriftung, Unterzeile (`subtitle`), Ton (`tone` oder `thresholds` mit `tone`), Klickziel (`url`). Ob eine Kachel überhaupt hingehört: Regel 2 in `design.seiten-anatomie`. | Mehrere Zahlen aus einer Abfrage (→ `metric-group`); ein Zustand in Worten (→ `status`); eine Zahl, die zu keiner Handlung führt — weglassen. |\n' +
      '| `metric-group` | Mehrere Kennzahlen aus **einer** Datenzeile — eine Abfrage, je Kennzahl eine Spalte; je Metrik dieselben Angaben wie an der Kachel, dazu `formatter`. In der aktuellen Optik bricht die Reihe nach der Breite um (4 → 2 → 1). In `layout_page` nimmt die Gruppe die volle Breite — im Abschnitt `full` wie in `kpi-row`, dort als eigene Zeile vor oder nach einzelnen Kacheln. | Zahlen aus verschiedenen Quellen oder an verschiedenen Stellen der Seite (→ einzelne `kpi`); mehr als vier Zahlen — das ist eine Auswertung (`dashboard`) oder eine Tabelle. |\n' +
      '| `tabs` | Zwei oder mehr Listen auf einer Seite: je Liste ein Reiter mit Zähler (`count: true`); Kacheln springen mit `#<urlKey>=<key>` hinein. | Listen, die zugleich gelesen werden müssen (dann untereinander, Abschnitt `lists`); als Ersatz für Menüpunkte zu eigenen Seiten. |\n' +
      '| `detail-card` | **Ein** Datensatz zum Lesen: die gewählte Zeile neben der Liste (Seitenart `liste-detail`), die Antwort eines Dienstes; je Feld ein `formatter` wie in der Tabelle. | Der Datensatz soll geändert werden (→ `record-form`); viele Datensätze (→ `table`); eine einzelne Zahl (→ `kpi`). |\n' +
      '| `timeline` | Der Verlauf **eines** Vorgangs: wenige datierte Einträge in Zeitfolge, etwa die Schritte einer Reklamation — in einem Reiter oder neben der Detailkarte. | Termine planen (→ `calendar`); viele Einträge, die man filtert oder sortiert (→ `table` mit Datumsspalte). |\n' +
      '| `status` | **Ein** Zustand eines Ganzen in Worten, aus einer Datenzeile: „Schnittstelle: gestört“; die Beschriftung je Wert über `mappings`. | Der Zustand je Datensatz (→ Plakette in der Tabelle, Format `badge`); eine Zahl mit Bewertung (→ `kpi` mit `tone`). |\n' +
      '| `progress` | **Ein** Fortschritt gegen ein festes Ziel, bei dem der Balken die Aussage ist: „Budget: 72 % verbraucht“ (`max` gesetzt). | Fortschritt je Datensatz (→ Tabellenformat `progress`); ein Prozentwert ohne Ziel (→ `kpi`). |\n\n' +
      '**Noch nicht auf der Abschnittskarte:** `detail-card` behält in der aktuellen Optik ' +
      '(Optik-Generation 2) seine bisherige Fläche statt der Karte, die Tabelle, Diagramm, Reiter und ' +
      'Kachel tragen.\n\n' +
      '**Zustand, Fortschritt, Verlauf:** `timeline`, `status` und `progress` stehen auf der Karte, nehmen ohne Angabe den ' +
      'Akzent der App und kennen die Töne (`tone`, wie an der Kachel). Trotzdem gilt für sie die Spalte ' +
      '„wann ja“: Was die Tabelle kann (Plakette, Format `progress`), macht die Tabelle.\n\n' +
      '**Weitere Einzelwerte:** `gauge` nur, wenn ein Wert in einem Toleranzband gelesen wird ' +
      '(Auslastung, Temperatur) — nie als Deko für gewöhnliche Zahlen. `computed` für abgeleitete Werte ' +
      'aus anderen Elementen der Seite.\n\n' +
      '**Diagramme — die Form folgt der Frage** (`chart`, Feld `chartType`):\n' +
      '- Entwicklung über Zeit → **Linie** (`line`). Viele Punkte, Trends, Saisonverläufe.\n' +
      '- Anteile am Ganzen → **Donut/Torte** (`doughnut`/`pie`) — nur bei WENIGEN Teilen (≤ 5); ab sechs Teilen wird es ein Balken-Diagramm.\n' +
      '- Vergleich zwischen Kategorien → **Balken** (`bar`). Auch für Rankings.\n' +
      '- Verteilung/Ausreißer → Tabelle mit Sortierung schlägt jedes Diagramm.\n' +
      '- **Farben nicht setzen:** Ohne `datasetColumns[].color` und `options.colors` folgen die Reihen ' +
      'in der aktuellen Optik dem Akzent der App; gesetzte Farben gewinnen und bleiben blau in einer ' +
      'bernsteinfarbenen App. Der Oberflächen-Linter meldet sie.\n\n' +
      '**Sammlungen:** `table` ist der Standard (Filter, Sortierung, Inline-Bearbeitung, Standard-Aktionen ' +
      'eingebaut); weitere Listen derselben Seite stehen in `tabs` (oben). `kanban` NUR, wenn Einträge ' +
      'zwischen wenigen Status-Spalten WANDERN und das Ziehen der Arbeitsschritt ist. `calendar`, wenn ' +
      'das Datum die dominante Dimension ist; ' +
      'für eine **Einsatzplanung** (wer arbeitet wann wo) ein Kalender mit Zeitraum (`endColumn`) in der ' +
      'Ressourcenansicht (`view: "resources"`), der die Seite füllt (Seitenart `planung`) — nicht eine ' +
      'Zeile je Tag und nicht eine Tabelle mit Datumsspalten. `record-form` für die ' +
      'Erfassung — die Felder kommen aus dem Collection-Schema, nie als Kopie ins Element.\n\n' +
      '**Theke, Lager, Baustelle:** Wird die Liste mit dem Finger auf dem Tablet bedient, ist es eine ' +
      '`table` mit `options.cards: true` — jede Zeile eine Karte mit Titel, Status-Plakette und großen ' +
      'Knöpfen für den nächsten Schritt (`cardTitle`, `cardBadges`, `cardFields`). Bleibt es eine ' +
      'Tabelle mit Spalten, dann mindestens `options.touch: true` für fingergroße Zeilen-Knöpfe.',
    constraints: [
      'Erst die Frage, dann der Baustein: „Was will die Nutzerin hier ablesen oder tun?“ — ein Element, das keine Frage beantwortet, fliegt.',
      'Ein Donut mit mehr als fünf Segmenten ist unlesbar — dann Balken.',
      'Kein `gauge`/`iframe`/`html` als Schmuck: Jedes Element muss Daten oder eine Handlung tragen.',
    ],
    examples: [
      {
        title: 'Dieselbe Zahl, drei richtige Formen',
        body:
          '„Wie viele Anträge sind offen?“ → `kpi` mit Ziel. „Wie hat sich das über das Jahr ' +
          'entwickelt?“ → Diagramm mit Linie. „Wie verteilt sich das auf die Abteilungen?“ → ' +
          'Diagramm mit Balken:\n\n' +
          '```jsonc\n' +
          '// kpi: die Zahl, eingeordnet und mit Ziel\n' +
          '{ "type": "kpi", "config": { "label": "Offene Anträge", "valueColumn": "offen", "subtitle": "ältester seit ${row.tage} Tagen", "url": "/app/antraege?status=offen" } }\n' +
          '// chart: Verlauf → line, Vergleich → bar, Anteil (≤ 5 Teile) → doughnut — ohne Farben\n' +
          '{ "type": "chart", "config": { "chartType": "line", "labelColumn": "monat" } }\n' +
          '```',
      },
      {
        title: 'Die Bausteine in Kurzform',
        body:
          'Je Baustein der Kern der Konfiguration (Datenquellen weggelassen; vollständige Beispiele ' +
          'in `element.<typ>`):\n\n' +
          '```jsonc\n' +
          '{ "type": "page-header", "config": { "title": "Offene Mängel", "description": "Beheben oder an den Nachunternehmer geben — die ältesten zuerst.", "primaryAction": { "label": "Mangel erfassen", "type": "emit_event", "eventName": "mangel_neu" } } }\n' +
          '{ "type": "kpi", "config": { "label": "Überfällige Mängel", "valueColumn": "offen", "subtitle": "in ${row.projekte} Projekten", "thresholds": [{ "value": 1, "tone": "kritisch" }], "url": "#liste=maengel" } }\n' +
          '{ "type": "metric-group", "config": { "metrics": [{ "label": "Offene Angebote", "column": "angebote", "url": "#liste=angebote" }, { "label": "Offene Rechnungen", "column": "summe", "formatter": { "type": "money" }, "tone": "warnung", "url": "#liste=rechnungen" }] } }\n' +
          '{ "type": "tabs", "config": { "urlKey": "liste", "tabs": [{ "label": "Mängel", "key": "maengel", "count": true, "children": [21] }, { "label": "Rechnungen", "key": "rechnungen", "count": true, "children": [22] }] } }\n' +
          '{ "type": "detail-card", "config": { "title": "Auftrag", "fields": [{ "column": "kunde", "label": "Kunde" }, { "column": "betrag", "label": "Betrag", "formatter": { "type": "money" } }] } }\n' +
          '{ "type": "timeline", "config": { "dateColumn": "datum", "titleColumn": "schritt", "descriptionColumn": "notiz" } }\n' +
          '{ "type": "status", "config": { "label": "Schnittstelle", "valueColumn": "zustand", "mappings": [{ "value": "ok", "label": "Läuft", "tone": "gut" }, { "value": "fehler", "label": "Gestört", "tone": "kritisch" }] } }\n' +
          '{ "type": "progress", "config": { "label": "Budget verbraucht", "valueColumn": "verbraucht", "max": 25000, "unit": " €" } }\n' +
          '```',
      },
    ],
    tips: [
      'Kacheln einer Reihe gleich bauen — alle mit oder alle ohne Unterzeile, ein Typ je Reihe —, dann stehen die Zahlen auf einer Linie. Wie viele und wann überhaupt: `design.seiten-anatomie`.',
      'Hätte eine Tabelle nur 2–3 Spalten und wenige Zeilen, prüfen, ob sie in einen Reiter neben die Hauptliste gehört oder ob eine Detailkarte zum gewählten Datensatz die Frage beantwortet.',
      'Vor der Wahl unsicher? `get_config_help` mit `element.<typ>` lesen — jede Baustein-Hilfe nennt Grenzen und Anti-Muster.',
    ],
    related: [
      'design/seiten-anatomie',
      'design/feinschliff',
      'element/page-header',
      'element/kpi',
      'element/metric-group',
      'element/tabs',
      'element/detail-card',
      'element/chart',
      'element/table',
    ],
  },

  feinschliff: {
    label: 'Feinschliff',
    guide: true,
    summary:
      'Die Abhakliste vor dem Abschluss: lesbare Auswahlwerte, Status als Plakette, Formate, Leertexte, höchstens sieben Spalten, keine Lösch-Zeilen, eine Hauptaktion, Kacheln mit Ziel, Diagramme ohne feste Farben, gegliederte Formulare, Menü-Icons und ein Theme mit Stil — je Punkt ein Beispiel.',
    overview:
      'Eine Seite kann richtig gebaut und trotzdem roh sein: `in_arbeit` in der Statusspalte, „0.65“ ' +
      'statt „0,65 €“, eine leere Liste, die nur „Keine Daten“ sagt. Diese Liste ist der letzte ' +
      'Durchgang vor dem Abschluss eines Baus.\n\n' +
      '**So wird sie abgearbeitet:** `check_app` ruft den Oberflächen-Linter. Seine Hinweise stehen ' +
      'unter `surface` nach Regel gruppiert, die wichtigsten zuerst — je Regel **ein** Weg (`fix`), ' +
      'die Fundstellen (`at`) und der Punkt dieser Liste (`guide`, z. B. `design.feinschliff #4`); ' +
      'dazu `dataModel` (Punkt 1) und `menu` (Punkt 11). Die Hinweise sind keine Fehler: Was bewusst ' +
      'so bleibt, bleibt — mit einem Satz Begründung an die Nutzerin. Punkte ohne Linter-Regel ' +
      '(Hauptaktion, Formular, Theme) prüft, wer baut, an dieser Liste selbst. Was eine Seite gliedert ' +
      '— Kopf, Kacheln, Reiter — regelt `design.seiten-anatomie`, welcher Baustein `design.element-wahl`; ' +
      'hier steht nur, wie er fertig aussieht.\n\n' +
      '**1. Auswahlwerte lesbar anlegen, Verweise auflösen.** Ein Auswahlfeld speichert, was Anwender lesen sollen: ' +
      '„In Arbeit“, nicht `in_arbeit`. Regeln, Abfragen, Zeilenformate und Statusketten vergleichen ' +
      "dann mit dem lesbaren Wert (`status = 'In Arbeit'`). Eine Kennung sieht jeder roh — im " +
      'Formular, im Filter, in der Plakette. Vorhandene Daten nie umbenennen: Dort zeigt die Spalte ' +
      'lesbare Texte über `params.labels`, die Bedeutung der Werte (`valueMeanings`) pflegt ein Mensch ' +
      'im Datenmodell-Editor.\n\n' +
      '```jsonc\n' +
      '// define_collection: ein Feld\n' +
      '{ "name": "status", "type": "select", "label": "Status", "options": ["Offen", "In Arbeit", "Erledigt"] }\n' +
      '```\n\n' +
      'Auch ein **Verweis** speichert eine Kennung: den Schlüssel des Zieldatensatzes. Hat die Zieltabelle ' +
      'kein Schlüsselfeld, ist er technisch (`sample-7`, eine UUID) und gehört in keine sichtbare Spalte. ' +
      'Dort steht `<feld>_label`: Eine `record`-Quelle löst ihn mit `resolveReferences: true` auf, wenn das ' +
      'Verweisfeld ein Anzeigefeld hat (`reference.display`); eine SQL-Quelle holt das Anzeigefeld per ' +
      '`JOIN`. Braucht das Anlegen den Schlüssel, bleibt seine Spalte ausgeblendet (`visible: false`).\n\n' +
      '```jsonc\n' +
      '{ "type": "table", "config": { "columns": [{ "field": "auftrag_label", "title": "Auftrag" }] }, "dataSource": { "type": "record", "collection": "stundenzettel", "resolveReferences": true } }\n' +
      '```\n\n' +
      '**2. Status als Plakette, nach Bedeutung gefärbt.** Eine Spalte, die einen Zustand nennt ' +
      '(Status, Ergebnis, Dringlichkeit, Phase), trägt das Format `badge` mit lesbarer Beschriftung; die ' +
      'Farben sind Töne nach Bedeutung (`params.colors`: `gut`, `warnung`, `kritisch`, `info`), ohne ' +
      'Farbe ist die Plakette neutral. Bei einer `record`-Quelle setzt `add_element` die Plakette selbst ' +
      '(`formatsFromDataModel`), die Farben nicht. Kategorien („Satteldach“) und Einheiten („Stk“) ' +
      'bleiben Text — als Plakette lesen sie sich schlechter.\n\n' +
      '```jsonc\n' +
      '{ "type": "table", "config": { "columns": [{ "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "Offen": "info", "In Arbeit": "warnung", "Überfällig": "kritisch", "Erledigt": "gut" } } } }] } }\n' +
      '```\n\n' +
      '**3. Geld, Datum, Prozent, Menge formatiert und rechtsbündig.** Geld `money`, Prozent `percent` ' +
      '(`factor: false`, wenn die Zahl schon 42 heißt), Datum `datetime` (`dateStyle: "medium"`), Menge ' +
      '`number` mit Einheit — `suffix` (`" h"`) oder `suffixField`, wenn die Einheit je Zeile in einer ' +
      'Spalte steht („250 m“ neben „120 Stk“). Zahlen stehen rechtsbündig (`align: "right"`). Bei einer ' +
      '`record`-Quelle setzt `add_element` das Format aus dem Feld (`formatsFromDataModel`): Geld und ' +
      'Prozent erkennt es an der Klammer in der Beschriftung („Netto (EUR)“, „Rabatt (%)“) oder an ' +
      '`unit` — die setzt auch `define_collection` (`{ "name": "netto", "type": "number", "unit": "€" }`); ' +
      'Beschreibung und Wertbedeutungen pflegt weiter ein Mensch im Datenmodell-Editor. **Bei einer SQL-Quelle kennt die Plattform kein Feld:** Dort setzt, wer baut, ' +
      '`formatter` an jeder Spalte mit Geld, Datum, Prozent oder Menge selbst.\n\n' +
      '```jsonc\n' +
      '{ "type": "table", "config": { "columns": [{ "field": "betrag", "title": "Betrag", "align": "right", "formatter": { "type": "money" } }, { "field": "faellig", "title": "Fällig", "formatter": { "type": "datetime", "params": { "dateStyle": "medium" } } }, { "field": "menge", "title": "Menge", "align": "right", "formatter": { "type": "number", "params": { "suffixField": "einheit" } } }] } }\n' +
      '```\n\n' +
      '**4. Leertext je Liste.** Jede Tabelle hat `options.emptyText`, der sagt, was leer **bedeutet** ' +
      '— nie nur „Keine Daten“ (mehr in `design.sprache-und-microcopy`).\n\n' +
      '```jsonc\n' +
      '{ "type": "table", "config": { "columns": [{ "field": "titel", "title": "Mangel" }], "options": { "emptyText": "Keine offenen Mängel — alles erledigt." } } }\n' +
      '```\n\n' +
      '**5. Höchstens sieben sichtbare Spalten.** Was darüber hinausgeht, ist ausgeblendet (`visible: ' +
      'false`) oder weicht am schmalen Bildschirm in eine Detailzeile (`responsivePriority`, höher weicht ' +
      'zuerst; wirkt mit `options.responsive`). Der Oberflächen-Linter meldet erst **mehr als acht** ' +
      'immer sichtbare Spalten, also ab neun — eine Spalte über der Liste ist keinen Hinweis wert, ' +
      'sieben bleiben das Ziel.\n\n' +
      '```jsonc\n' +
      '{ "type": "table", "config": { "columns": [{ "field": "kunde", "title": "Kunde" }, { "field": "ort", "title": "Ort", "responsivePriority": 2 }, { "field": "angelegt", "title": "Angelegt", "visible": false }], "options": { "responsive": true } } }\n' +
      '```\n\n' +
      '**6. Löschen nie als einzige Zeilenaktion.** Als Zeilenaktion steht der nächste Arbeitsschritt ' +
      '(„Öffnen“, „Abschließen“); Löschen (`builtin: "record_delete"`) steht daneben nur als Symbol ' +
      '(`iconOnly: true`) oder im Bearbeiten-Formular (`allowDelete` am `record-form`). Reine Stammdaten ' +
      'mit Bearbeiten in der Zelle dürfen Löschen als einzige Aktion behalten — als Symbol ' +
      '(`iconOnly: true`), so wie `generate_crud_page` es anlegt.\n\n' +
      '```jsonc\n' +
      '{ "type": "table", "config": { "columns": [{ "field": "nummer", "title": "Nr." }], "options": { "rowActions": [{ "type": "navigate", "label": "Öffnen", "url": "?auftrag=${row.record_key}" }, { "type": "run_action", "builtin": "record_delete", "iconOnly": true }] } } }\n' +
      '```\n\n' +
      '**7. Eine benannte Hauptaktion je Seite.** Sie steht im Seitenkopf (`page-header`, ' +
      '`primaryAction`) und trägt ein Verb mit Gegenstand („Auftrag anlegen“, nicht „Neu“). Ob die Seite ' +
      'überhaupt einen Kopf hat: Regel 1 in `design.seiten-anatomie`.\n\n' +
      '```jsonc\n' +
      '{ "type": "page-header", "config": { "title": "Offene Aufträge", "description": "Heute fällige zuerst.", "primaryAction": { "label": "Auftrag anlegen", "type": "emit_event", "eventName": "auftrag_neu" } } }\n' +
      '```\n\n' +
      '**8. Kacheln: Unterzeile, Ton, Ziel.** Ob überhaupt Kacheln: Regel 2 in `design.seiten-anatomie`. ' +
      'Wenn ja, sagt die Unterzeile (`subtitle` mit `${row.<spalte>}` oder `subtitleColumn`), was hinter ' +
      'der Zahl steckt — nicht die Zahl noch einmal; bewertet wird mit `tone` bzw. Schwellen mit `tone` ' +
      '(`gut`, `warnung`, `kritisch`, `info`), nicht mit freier Farbe (`color`); das Klickziel ist `url` ' +
      '— eine Seite mit Filter oder `#<urlKey>=<key>` für einen Reiter derselben Seite, den es dort gibt. ' +
      'Geld und Prozent an der Kachel: `formatter` wie in der Tabelle (`{ "type": "money" }`, ' +
      '`{ "type": "percent" }`), nicht `suffix: " €"` — an `kpi` und je Metrik der `metric-group`.\n\n' +
      '```jsonc\n' +
      '{ "type": "kpi", "config": { "label": "Überfällige Rechnungen", "valueColumn": "anzahl", "subtitle": "älteste seit ${row.tage} Tagen", "thresholds": [{ "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" }], "url": "#liste=ueberfaellig" } }\n' +
      '```\n\n' +
      '**9. Diagrammfarben nicht setzen.** Ohne `datasetColumns[].color` und `options.colors` folgt die ' +
      'erste Reihe dem Akzent der App, die zweite ist neutral; eine gesetzte Farbe gewinnt immer und ' +
      'bleibt beim Theme-Wechsel stehen. Kein Titel, der Farben nennt („blau: Arbeit“).\n\n' +
      '```jsonc\n' +
      '{ "type": "chart", "config": { "title": "Stunden je Monat", "chartType": "bar", "labelColumn": "monat", "datasetColumns": [{ "field": "ist", "label": "Ist" }, { "field": "plan", "label": "Plan" }] } }\n' +
      '```\n\n' +
      '**10. Formular gliedern.** `record-form` ohne `layout` — kein ausdrückliches `layout: "column"`: ' +
      'In der aktuellen Optik stehen kurze Felder dann von selbst zu zweit. Ab etwa acht Feldern ' +
      'gliedern Zwischenüberschriften (`groups`). Die Einheit kommt aus dem Datenmodell (Punkt 3) und ' +
      'steht rechts im Feld („38,00 €“) — die Felder nicht als Liste ins Element kopieren.\n\n' +
      '```jsonc\n' +
      '{ "type": "record-form", "config": { "collection": "kunden", "groups": [{ "field": "strasse", "title": "Anschrift" }, { "field": "telefon", "title": "Kontakt" }] } }\n' +
      '```\n\n' +
      '**11. Menü-Icon je Menü-Seite.** Gleich beim Anlegen mitgeben: `create_page` und ' +
      '`generate_crud_page` nehmen `icon` („boxicons:<name>“); für bestehende Seiten `set_navigation`. ' +
      'Ein Icon wählt, wer baut — die Plattform rät keines. Eine Seite, die nur über einen Verweis ' +
      'erreichbar ist, bekommt `showInMenu: false` statt eines Icons.\n\n' +
      '```jsonc\n' +
      '// create_page\n' +
      '{ "slug": "auftraege", "title": "Aufträge", "icon": "boxicons:bx-briefcase" }\n' +
      '```\n\n' +
      '**12. Theme: Preset und Stil, ein Tabellen-Stil.** Jede neue App bekommt mit `set_app_theme` ein ' +
      'Preset nach Domäne **und** einen Stil: `sachlich` (Vorgabe) für dichte Arbeitsanwendungen — ' +
      'Disposition, Buchhaltung, Lager, Stammdaten; `weich` für ruhige, kundennahe Oberflächen — Termine, ' +
      'Beratung, Portale. Den Tabellen-Stil (`table`: Zebra, Linien, bündige Ziffern) setzt das Theme ' +
      'einmal für alle Tabellen der App, nicht `options.look` je Tabelle. Mehr in `design.theme-und-farbe`.\n\n' +
      '```jsonc\n' +
      '// set_app_theme\n' +
      '{ "preset": "fresh-green", "stil": "weich", "table": { "zebra": "rows", "numberFont": "tabular" } }\n' +
      '```',
    constraints: [
      'Die Liste ersetzt keine Regel der Seiten-Anatomie und keine Element-Wahl — sie setzt voraus, dass Seite und Bausteine stehen.',
      'Ein Hinweis ist kein Auftrag: Kein Ziel erfinden, keinen Wert umbenennen, keine fremde Seite anfassen, um eine Meldung loszuwerden. `check_app` mit `pages` prüft nur die Seiten des Auftrags.',
      'Gespeicherte Werte bestehender Daten bleiben, wie sie sind — lesbar gemacht wird die Anzeige (`params.labels`), nicht der Datenbestand.',
    ],
    examples: [
      {
        title: 'Ein Durchgang mit check_app',
        body:
          'Nach dem Bau `check_app` mit den Seiten des Auftrags rufen. Eine Regel aus der Antwort, gekürzt:\n\n' +
          '```jsonc\n' +
          '{ "messageKey": "problems.surfaceListWithoutEmptyText", "count": 3, "guide": "design.feinschliff #4",\n' +
          '  "fix": "update_element: set options.emptyText — one sentence …",\n' +
          '  "at": [{ "page": "start", "elementId": 41, "messageParams": { "element": "stoerungen" } }] }\n' +
          '```\n\n' +
          'Je Fundstelle ein `update_element` mit `options.emptyText`; danach die nächste Regel. Was bleibt, ' +
          'steht mit einem Satz in der Antwort.',
      },
    ],
    tips: [
      'Erst die Regeln oben in der Liste: Ein Ziel, das nichts tut, und Kennungen, die Anwender lesen, stören mehr als eine Spalte zu viel.',
      'Ein `update_element` je Element bündelt alle Punkte, die dieses Element betreffen — Format, Leertext und Zeilenaktion in einem Aufruf.',
    ],
    related: [
      'design/seiten-anatomie',
      'design/element-wahl',
      'design/sprache-und-microcopy',
      'design/theme-und-farbe',
      'element/table',
      'element/kpi',
      'element/record-form',
    ],
  },

  'sprache-und-microcopy': {
    label: 'Sprache & Microcopy',
    guide: true,
    summary:
      'Titel benennen das Ergebnis, Labels sind kurz und deutsch, Leerzustände sagen den nächsten Schritt — und nirgends steht Platzhaltertext.',
    overview:
      'Text ist Teil des Designs. Regeln, die eine App gebaut statt generiert wirken lassen:\n\n' +
      '- **Seitentitel benennen das Ergebnis**, nicht die Technik: „Offene Anträge", nicht „Antrags-Tabelle" ' +
      'oder „Seite 1".\n' +
      '- **Knöpfe tragen Verben** im Infinitiv: „Genehmigen", „Antrag stellen", „Exportieren" — nicht „OK", ' +
      '„Submit" oder Substantive.\n' +
      '- **Labels kurz und konsequent deutsch**, dieselbe Sache heißt überall gleich (nicht „Kunde" hier ' +
      'und „Klient" dort). Fachbegriffe der Nutzerin schlagen Techniksprache: „Tabelle" statt „Collection".\n' +
      '- **Leerzustände sind Wegweiser:** Eine leere Liste sagt, WARUM sie leer ist und WAS zu tun ist ' +
      '(„Noch keine Anträge — der erste entsteht über ‚Antrag stellen‘."), nie nur „Keine Daten".\n' +
      '- **Zahlen mit Einheit und deutschem Format** (1.234,56 €; 12.03.2026) — das Format regelt die ' +
      'Spalten-/Feldkonfiguration, nicht der Text.\n' +
      '- **Nie Platzhalter ausliefern:** Kein „Lorem ipsum", kein „TODO", keine Beispiel-Kategorienliste, ' +
      'die der Fachlichkeit nicht entspricht. Lieber ein Feld weniger als ein erfundenes.',
    constraints: [
      'Die Sprache der App ist die Sprache ihrer Nutzer — Feld-KEYS bleiben technisch (lowercase, `kunden_nr`), LABELS sind menschlich („Kunden-Nr.").',
      'Ein KI-Klassifikations-Prompt in einer Action zählt auch als Microcopy: echte Kategorien der Fachlichkeit, nie Beispielwerte stehen lassen.',
    ],
    examples: [
      {
        title: 'Leerzustand mit nächstem Schritt',
        body:
          'Der Unterschied zwischen Sackgasse und Wegweiser:\n\n' +
          '```jsonc\n' +
          '// ✗ "Keine Daten."\n' +
          '// ✓ als emptyText der Tabelle:\n' +
          '{ "options": { "emptyText": "Noch keine Anträge — der erste entsteht über ‚Antrag stellen‘." } }\n' +
          '```',
      },
    ],
    tips: [
      'Titel-Test: Würde die Nutzerin den Begriff am Telefon so sagen? Wenn nicht, umbenennen.',
      'Die Seiten-Hilfe (`update_page` mit `help`) ist der Ort für den EINEN erklärenden Absatz — nicht ein Dauertext-Element oben auf der Seite.',
      'Statuswerte so speichern, wie Anwender sie lesen — benannt wie die Fachlichkeit spricht: „Offen / In Arbeit / Erledigt", nicht „in_arbeit" oder „NEW / APPROVED_1" (Punkt 1 in `design.feinschliff`).',
    ],
    related: [
      'design/seiten-anatomie',
      'design/feinschliff',
      'element/text',
      'element/record-form',
    ],
  },

  'theme-und-farbe': {
    label: 'Theme & Farbe',
    guide: true,
    summary:
      'Preset nach Domäne wählen, Akzentfarbe als Signal statt Dekor einsetzen — und alles muss im Dark-Mode lesbar bleiben.',
    overview:
      'Farbe ist Bedeutung, nicht Schmuck. Der Weg zu einem stimmigen Auftritt:\n\n' +
      '- **Jede App bekommt sofort ein Theme** (`set_app_theme`), gewählt aus den kuratierten Presets ' +
      'nach Domäne: Geschäft/Finanzen → `corporate-blue`, Daten/Reporting → `clear-teal`, ' +
      'Betrieb/Monitoring → `dark-technical`, Gesundheit/Nachhaltigkeit → `fresh-green`, ' +
      'Fertigung/Logistik → `warm-amber`, Wissen/KI → `calm-violet`.\n' +
      '- **Eigene Hexwerte nur, wenn die Nutzerin eine Markenfarbe nennt** — dann als Akzent über dem ' +
      'nächstliegenden Preset, nicht als frei erfundene Palette.\n' +
      '- **Die Akzentfarbe ist ein Signal:** primäre Aktion, aktiver Zustand, Markierung. Wenn alles ' +
      'akzentfarben ist, ist nichts mehr wichtig.\n' +
      '- **Semantische Farben nicht umdeuten:** Rot bleibt Fehler/Gefahr, Grün bleibt Erfolg, Gelb/Amber ' +
      'bleibt Warnung — auch in Status-Elementen und Tabellen-Badges.\n' +
      '- **Dark-Mode mitdenken:** Die Presets bringen dafür einen **zweiten** Akzent mit ' +
      '(`accentDark`) — eine Farbe, die auf Weiß trägt, kann auf der dunklen Fläche durchfallen. ' +
      'Wer eigene Werte setzt, prüft beide Modi im Erscheinungsbild-Editor: Er zeigt sie ' +
      'nebeneinander und rechnet den Kontrast aus. Reines Schwarz/Weiß als Fläche vermeiden.\n' +
      '- **Der Grundton bestimmt mehr als der Akzent:** `neutral` (Schiefer, Grau, Zink, Stein) ' +
      'legt Flächen, Text und Rahmen fest — das ist der Teil, der eine App wirklich anders ' +
      'aussehen lässt. Der Akzent setzt nur Zeichen.\n' +
      '- **Der Tabellen-Stil gehört auf die App, nicht an jede Tabelle:** Zeilenhöhe, Zebra, ' +
      'Trennlinien, Kopfzeile und bündige Ziffern werden einmal gesetzt und vererbt; ein ' +
      'einzelnes Element darf abweichen.\n' +
      '- **Icons sparsam und konsistent:** ein Icon-Stil, Icons nur, wo sie schneller sind als das Wort ' +
      '(Aktionen, Status) — nicht vor jedem Label eins.\n' +
      '- **Die Optik-Generation entscheidet, welche Plattform-Vorgaben gelten** (`generation` im ' +
      'Theme): Eine App ohne Angabe bleibt bei 1 und sieht aus wie an dem Tag, an dem sie gebaut ' +
      'wurde; eine neu angelegte App beginnt bei der aktuellen Generation. Eine bestehende App stellt ' +
      'im Erscheinungsbild-Editor um („Auf die aktuelle Optik umstellen“) und zurück — der Editor sagt, ' +
      'was sich dabei sichtbar ändert. `set_app_theme` lässt sie stehen, wenn der Aufruf sie nicht nennt.\n' +
      '- **Ab Generation 2 trägt der Akzent die ganze App:** Speichern-Knöpfe, Verweise, gewählte ' +
      'Zeilen, Fokusringe, aktive Reiter und Diagramme ohne eigene Farben nehmen die Akzentfarbe statt ' +
      'eines festen Blaus. Als Schrift (Verweis, Reiter) wird der Akzent so abgestuft, dass er 4,5:1 ' +
      'erreicht. Darum Diagramm- und Knopffarben **nicht** von Hand setzen — eine gesetzte Farbe gewinnt ' +
      'immer und bleibt beim nächsten Theme-Wechsel stehen.\n' +
      '- **Ab Generation 2 hat jede Seite eine Überschrift:** Beginnt sie nicht mit einem Kopf (ein Seitenkopf ' +
      '`page-header` oder ein Text mit Überschrift oben links), setzt die Plattform den Seitentitel darüber — abschaltbar je Seite ' +
      '(„Überschrift zeigen“). Mehr in `design.seiten-anatomie`.\n' +
      '- **Ab Generation 2 stehen Datenflächen auf einer Karte:** Tabellen, Diagramme, Reiter, ' +
      'Kacheln, Formulare, Kalender und Aufgabenlisten tragen dieselbe Abschnittskarte mit Titelzeile ' +
      'auf dem eingesenkten Seitengrund. Der Tabellen-Stil der App (Kopfzeile, Zebra) wird erst auf ' +
      'dieser Fläche sichtbar; die Tabellen-Optik `card` ist darin überflüssig. Abwählbar je Element ' +
      '(„Als Karte zeigen“).\n' +
      '- **Ab Generation 2 gibt es einen Stil** (`stil` im Theme, ein Regler mit zwei fertigen ' +
      'Belegungen): **`sachlich`** (Vorgabe — Rahmen, knappe Rundung, ruhiger Grund) für dichte ' +
      'Arbeitsanwendungen: Disposition, Buchhaltung, Lager, Stammdaten; **`weich`** (Schatten statt ' +
      'Rahmen, runde Ecken und Plaketten, getönter Seitengrund, etwas größere Titel und Abstände) für ' +
      'kundennahe, ruhige Oberflächen: Termine, Beratung, Portale. Im Zweifel `sachlich`. Der Stil ist ' +
      'unabhängig vom Preset — ein Preset stellt ihn nie um. Kopf, Linien und Hover der Tabellen folgen ' +
      'ab Generation 2 dem Grundton der App.',
    constraints: [
      'Presets sind kuratiert und gegen appThemeSchema validiert — geratene Hexwerte umgehen die Kuratierung und landen schnell bei unlesbarem Kontrast.',
      'Ein Theme je App, nicht je Seite: Wechselnde Farbwelten innerhalb einer App lesen sich als Bruch.',
      'Die Kaskade ist Instanz → App → Element. Was eine App nicht selbst setzt, erbt sie — „nicht gesetzt" heißt erben, nicht „aus".',
      'Freies CSS gibt es nicht: Farben, Schrift und Tabellen-Stil kommen aus geprüften Werten, nie aus Rohtext.',
      'Die Optik-Generation gehört der App und wird nicht von der Instanz geerbt; Verwaltungsseiten und die festen Bestandteile (Core-Verwaltung, Wissen) bleiben bei 1. Eine App wird nur umgestellt, wenn jemand es will — nie nebenbei.',
      'Der Stil gehört wie die Generation der App (keine Instanz-Vorgabe) und wirkt erst ab Generation 2; in einer App der Generation 1 bleibt er ohne Wirkung. Werte gibt es nur zwei — keine Einzelwerte für Rundung, Schatten oder Schriftgrößen.',
    ],
    examples: [
      {
        title: 'Tabellen-Stil für die ganze App',
        body:
          'Alle Listen dieser App eng, mit Linien und bündigen Zahlen:\n\n' +
          '```jsonc\n' +
          '// theme.table gilt für jede Tabelle der App; ein Element darf abweichen\n' +
          '{ "density": "compact", "table": { "grid": "both", "numberFont": "tabular" } }\n' +
          '```',
      },
      {
        title: 'Preset plus Markenakzent',
        body:
          'Die Nutzerin nennt „unser Grün ist #1B7F4D":\n\n' +
          '```jsonc\n' +
          '// set_app_theme: Preset trägt die Palette, der Markenwert nur den Akzent\n' +
          '{ "preset": "fresh-green", "accent": "#1B7F4D" }\n' +
          '```',
      },
    ],
    tips: [
      'Im Zweifel `corporate-blue` — es ist die neutralste Wahl und wirkt nie falsch.',
      'Status-Farben kommen aus den Status-/Badge-Konfigurationen der Elemente, nicht aus dem App-Theme.',
      'Nach dem Theme-Wechsel eine daten-dichte Seite ansehen (Tabelle mit Badges): Dort zeigt sich zuerst, ob Kontraste tragen.',
      'Der Erscheinungsbild-Editor zeigt hell und dunkel nebeneinander und prüft die Lesbarkeit nach WCAG AA — ein Blick dorthin ersetzt das Raten.',
      '`check_app` meldet einen zu schwachen Akzent unter `appearance`; im Seiten-Editor steht derselbe Befund in der Problemliste.',
    ],
    related: ['design/seiten-anatomie', 'design/feinschliff', 'element/status', 'element/table'],
  },
  'aufgaben-im-workflow': {
    label: 'Aufgaben im Workflow',
    guide: true,
    summary:
      'Wenn ein Mensch in einem Ablauf etwas prüfen, ausfüllen oder freigeben soll: der Schritt legt fest, was er sieht und zurückgibt, eine Seite stellt es dar, „Meine Aufgaben“ zeigt, was wartet.',
    overview:
      'Eine Aufgabe besteht aus vier Teilen. Fehlt einer, wartet der Lauf, und niemand merkt es.\n\n' +
      '**1. Der Schritt** — `user_interaction` mit **Feldern** (`fields`). Der Schritt bestimmt, was der ' +
      'Mensch **sieht** (`mode: "show"`), **ändert** (`"edit"`) und **ausfüllt** (`"fill"`) — mit Typ ' +
      '(`text`, `textarea`, `number`, `date`, `select`, `checkbox`, `file`, `rows` für ein Raster), ' +
      'Pflicht und Grenzen. `from` ist der Punkt-Pfad in den Variablen (`angebot.kunde`). Das Ergebnis ' +
      'steht danach in `${vars.<outputKey>.<feld>}`. Der Server liefert der Seite **nur** diese Felder und ' +
      'prüft die Rückgabe dagegen — was die Seite nicht zeigen soll, steht nicht in `fields`. Für ein ' +
      'reines Ja/Nein genügt `approval`.\n\n' +
      '**2. Wer zuständig ist** — `assignTo`: eine Person (`{ "kind": "user", "value": "mia" }`) oder ' +
      'eine Gruppe (`"group"`); eine Gruppe trifft auch die **Fachrolle** gleichen Namens der App. Die ' +
      'Zuständigen bekommen eine Benachrichtigung, die die Aufgabe öffnet. Bei einer Gruppe übernimmt, ' +
      'wer zuerst „Übernehmen“ klickt oder zwischenspeichert. `notStarter: true` verbietet, dass der ' +
      'Starter selbst entscheidet (vier Augen). `dueHours` setzt eine Frist: danach eine Erinnerung, oder ' +
      '— mit einer Kante am Ausgang ⏰ (`overdue`) — die Eskalation.\n\n' +
      '**3. Die Seite** — `pageSlug` am Schritt nennt sie; geöffnet wird sie mit `?runId=`. Auf die Seite ' +
      'gehört das Element **`workflow-interaction`**: Es zeigt die Felder, nimmt Dateien an und hat ' +
      'Freigeben, Zurückgeben und Zwischenspeichern. Daneben dürfen beliebige Elemente stehen: Eine ' +
      'Detailkarte oder ein Text mit der Datenquelle **`workflow-task`** zeigt die Felder der Aufgabe ' +
      '(`${page.elements.<ref>.value.kunde}`); ein Eingabe-Element liefert über `fieldRefs` den Wert ' +
      'eines Felds. Die Seite gehört ins Menü nicht hinein (`showInMenu: false`) — man kommt über die ' +
      'Aufgabe dorthin.\n\n' +
      '**4. Wo man sie findet** — eine Seite mit dem Element **`task-list`** („Meine Aufgaben“), am ' +
      'besten die Startseite der Fachrolle. Es zeigt alle Aufgaben der App, die auf den Betrachter ' +
      'warten, mit Frist, Datensatz und Protokoll. Bindet die App den Workflow sonst nirgends ein (er ' +
      'startet über ein Ereignis), gehören seine Kennung in `workflowIds` des Elements.\n\n' +
      '**Nachvollziehbar:** `logText` an einem Schritt ist die Zeile, die Anwender im Protokoll des Laufs ' +
      'lesen („Angebot ${vars.nr} an ${vars.kunde} versendet“). `requireComment: "reject"` verlangt beim ' +
      'Zurückgeben eine Begründung. `set_subject` bindet den Lauf an seinen Datensatz; eine ' +
      '`workflow-status`-Matrix auf der Datensatz-Seite zeigt mit `subjectCollection`/`subjectKey` nur ' +
      'dessen Läufe.\n\n' +
      '**Zweige:** Mit `then`/`else` am Schritt verzweigt der Lauf nach der Entscheidung (freigegeben/' +
      'zurückgegeben). Ohne sie gehen die Schritte danach nur nach einer Freigabe weiter; ein Zurückgeben ' +
      'beendet den Lauf.',
    constraints: [
      'Ein Feld, das der Mensch nicht sehen soll, gehört nicht in `fields` — die übrigen Variablen des Laufs erreichen keine Seite.',
      'Ohne `pageSlug` (oder eine Seite am Element „Meine Aufgaben“) gibt es keinen Absprung: Die Aufgabe steht in der Liste, öffnen lässt sie sich nicht.',
      'Ein wartender Lauf behält die Fassung, mit der er pausierte: Ein Umbau des Workflows gilt für neue Läufe, nicht für wartende.',
      'Dateien, die ein Mensch hochlädt, reisen wie jede Datei-Hülle weiter — als Anhang (`send_email`, `source: "var"`) oder abgelegt (`save_resource`).',
    ],
    examples: [
      {
        title: 'Rezept: Angebotsfreigabe im Handwerk',
        body:
          '```jsonc\n' +
          '// 1. Knopf auf der Angebotsseite (workflow-trigger): startet mit den Werten der Detailkarte\n' +
          '//    payloadFields nr, kunde, summe, email (defaultValue "${page.elements.angebot.value.kunde}" …),\n' +
          '//    dazu "subjectCollection": "angebote", "subjectKey": "${params.id}" — der Lauf gehört zum Angebot\n' +
          '// 2. Workflow (create_workflow): Angebot prüfen lassen, dann versenden\n' +
          '{ "name": "Angebotsfreigabe", "steps": [\n' +
          '  { "type": "user_interaction", "name": "Angebot prüfen", "message": "Angebot ${vars.nr} prüfen",\n' +
          '    "assignTo": { "kind": "group", "value": "meister" }, "pageSlug": "angebot-pruefen", "dueHours": 48,\n' +
          '    "requireComment": "reject", "outputKey": "pruefung",\n' +
          '    "logText": "Angebot ${vars.nr} liegt zur Prüfung beim Meister",\n' +
          '    "fields": [\n' +
          '      { "key": "kunde", "mode": "show", "label": "Kunde" },\n' +
          '      { "key": "summe", "mode": "edit", "type": "number", "min": 0 },\n' +
          '      { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 },\n' +
          '      { "key": "aufmass", "mode": "fill", "type": "file", "label": "Aufmaß" } ],\n' +
          '    "then": [ { "type": "send_email", "to": "${vars.email}", "subject": "Ihr Angebot ${vars.nr}",\n' +
          '      "body": "…", "attachments": [ { "source": "var", "sourceKey": "pruefung.aufmass" } ],\n' +
          '      "logText": "Angebot ${vars.nr} an ${vars.kunde} versendet" } ] } ] }\n' +
          '// 3. Seite „angebot-pruefen“ (nicht im Menü): workflow-interaction, dazu eine Detailkarte\n' +
          '//    mit der Datenquelle { "type": "workflow-task" }\n' +
          '// 4. Startseite der Fachrolle „meister“: task-list mit "pageSlug": "angebot-pruefen"\n' +
          '```',
      },
    ],
    related: [
      'user_interaction – der Schritt',
      'workflow-interaction – die Seite',
      'task-list – Meine Aufgaben',
      'approval – nur Ja/Nein',
    ],
  },

  fachregeln: {
    label: 'Fachregeln im Datenmodell',
    guide: true,
    summary:
      'Was immer gelten muss, steht im Datenmodell — bedingte Pflicht, Prüfungen über mehrere Felder, Statusketten, Protokolle, die man nicht ändern kann. Die Datenbank hält es an jedem Weg.',
    overview:
      'Eine Regel, die nur auf einer Seite oder in einer Aktion steht, gilt nur dort: Der Import, eine ' +
      'zweite Seite, eine Aktion von morgen oder der Assistent kommen daran vorbei. Was **immer** ' +
      'gelten muss, gehört deshalb ins Datenmodell (`define_collection`, im Editor „Datenmodell“). ' +
      'Dort setzt die Datenbank es durch — mit der Meldung des Admins am Feld.\n\n' +
      '**1. Regeln (`rules`)** — eine Formel, die für jeden Datensatz gelten muss:\n' +
      '- **Bedingte Pflicht:** `when` + `check: "NOT(ISBLANK(feld))"` — „bei mehr als 7 °C gehört eine ' +
      'Maßnahme dazu“.\n' +
      '- **Über mehrere Felder:** `"ende >= beginn"`, `"stunden <= 10"`, `"MOD(stunden * 4; 1) = 0"` ' +
      '(Viertelstunden), `"IF(kundentyp = \\"privat\\"; TRUE; ISBLANK(lohnanteil))"`.\n' +
      '- Verletzt ist eine Regel nur, wenn das Ergebnis **ausdrücklich falsch** ist: Leere Werte ' +
      'verletzen nichts. „Ende nach Beginn“ greift, sobald beide gesetzt sind; wer eine Pflicht meint, ' +
      'schreibt `NOT(ISBLANK(…))`.\n' +
      '- Die Sprache: Feldnamen, Zahlen (`1,5` oder `1.5`), `"Text"`, `= <> < <= > >=`, `+ - * / ^`, ' +
      '`&` (Text verbinden), `IF`, `AND`, `OR`, `NOT`, `ISBLANK`, `ROUND`, `ABS`, `MOD`, `CONCAT`, ' +
      '`TRUE`/`FALSE` — deutsch geht auch (`WENN`, `UND`, `ODER`, `NICHT`, `ISTLEER`, `RUNDEN`, `REST`). ' +
      'Argumente trennt `;`. Text vergleicht ohne Groß/klein, ein Datum mit einem Datum oder ' +
      '`"JJJJ-MM-TT"`. Mit einem Datum rechnen geht in ganzen Tagen: `ausgestellt_am + 28` ist ein ' +
      'Datum, `ende - beginn` die Zahl der Tage dazwischen — eine Frist braucht kein Hilfsfeld ' +
      '(`ODER(ISTLEER(erste_behandlung); erste_behandlung <= ausgestellt_am + 28)`). Mit Zeitpunkten ' +
      '(Datum mit Uhrzeit) rechnen geht nicht; `HEUTE()` gibt es in Regeln nicht, weil eine Regel für ' +
      'jeden gespeicherten Datensatz dauerhaft gelten muss.\n\n' +
      '**2. Statusketten (`transitions`)** — welcher Wert eines Auswahlfelds in welchen wechseln darf:\n' +
      '- Nur, wenn die Aufgabe eine Reihenfolge nennt, deren Überspringen abgelehnt werden soll. Wer einen ' +
      'Datensatz ab einem Status nur festhalten will, nimmt Festschreiben (`lock`).\n' +
      '- `"": [...]` nennt die Anfangswerte — nur setzen, wenn die Aufgabe sagt, womit ein Datensatz ' +
      'beginnt: Es lehnt auch das Anlegen und den Import von Datensätzen ab, die schon weiter sind (eine ' +
      'bezahlte Rechnung, ein versandter Plan). Ohne `""` ist der Anfang frei.\n' +
      '- Ein Wert ohne Eintrag ist ein Endzustand; leeren geht nicht.\n' +
      '- Die Knöpfe („Bestellt“, „Abgeholt“) bleiben Aktionen oder Tabellen-Aktionen — die Kette sorgt ' +
      'dafür, dass kein anderer Weg einen Schritt überspringt. Zeigen Sie je Zeile nur den nächsten ' +
      'Schritt (`visibleIf` an der Aktion).\n\n' +
      '**3. Nur anhängen (`appendOnly`)** — für Protokolle (HACCP, Prüfungen, Messungen): anlegen ja, ' +
      'ändern und löschen nie. Eine Korrektur ist ein neuer Eintrag. Mit Aufbewahrungspflicht ' +
      '(`retention`) darf ein Eintrag nach Ablauf der Frist weg.\n\n' +
      '**4. Regeln über mehrere Zeilen (`groupRules`)** — was eine Regel am Datensatz nicht sieht, weil ' +
      'sie nur ihre Zeile kennt. Zeilen mit gleichen Werten in `groupBy` bilden eine Gruppe; es zählen ' +
      'nur Zeilen, für die `when` gilt, und eine Zeile mit leerem Gruppenfeld, Beginn oder Ende zählt ' +
      'nicht mit:\n' +
      '- **Nie überschneidend** (`no_overlap`, `start`, `end`): ein Therapeut, Raum oder Gerät nie ' +
      'doppelt belegt — `{ "kind": "no_overlap", "groupBy": ["therapeut"], "start": "beginn", "end": ' +
      '"ende", "when": "status <> \\"abgesagt\\"" }`. Mit Uhrzeit darf der nächste Termin beginnen, wenn ' +
      'der vorige endet; mit Datum zählt der Tag ganz. Für den Raum eine zweite Regel mit `groupBy: ["raum"]`.\n' +
      '- **Nur einmal** (`unique`): eine Verordnung nur einmal abrechnen, nach einem Storno wieder — ' +
      '`{ "kind": "unique", "groupBy": ["verordnung", "art"], "when": "status <> \\"storniert\\"" }`.\n' +
      '- **Höchstens n** (`max_count`, `max`): eine feste Zahl oder ein Zahlenfeld des Datensatzes, auf ' +
      'den ein Verweisfeld zeigt — `"max": { "via": "verordnung", "field": "anzahl" }` = nicht mehr ' +
      'Termine als verordnet. Die verwiesene Tabelle zuerst anlegen.\n' +
      '- Die Datenbank hält sie an jedem Weg, auch wenn zwei gleichzeitig speichern. Baue sie nie ' +
      'zusätzlich als Prüfung in eine Aktion — die schützt nur sich selbst.\n' +
      '- Wird eine Höchstzahl im verwiesenen Datensatz gesenkt, bleiben schon vorhandene Zeilen; neue und ' +
      'geänderte zählen gegen die neue Zahl.\n\n' +
      'Daneben gibt es, was schon länger trägt: Pflicht, Eindeutigkeit, Wertgrenzen (`min`/`max`/' +
      '`maxLength`), eindeutige Kombinationen (`uniqueGroups`), Festschreiben ab einem Status (`lock`) ' +
      'und Nummernkreise (`auto`).\n\n' +
      '**Positionen mit dem Beleg festschreiben (`parentLock`):** Die Zeilen einer Rechnung, eines ' +
      'Angebots oder Lieferscheins tragen `"parentLock": { "via": "rechnung" }` — `via` ist ihr ' +
      'Verweisfeld. Ist der Beleg nach seiner Regel (`lock`) festgeschrieben, lassen sich keine Zeilen ' +
      'mehr anlegen, ändern oder löschen. Eine Status-Kopie in den Positionen mit eigenem `lock` hält ' +
      'eine **neue** Zeile nicht auf — sie beginnt mit dem Anfangswert. Im Editor: „Mit dem Elternsatz ' +
      'festschreiben“ im Reiter „Struktur“.\n\n' +
      '**Von Hand und im Formular:** Im Reiter „Struktur“ einer Tabelle stehen die ersten drei unter den ' +
      'Feldern — Regeln mit Prüfung beim Tippen, Statusketten als Tabelle „von ↓ nach →“, „Nur ' +
      'anhängen“ beim Festschreiben. Ein Datensatz-Formular rechnet die Regeln vorab: Ein Feld, das eine ' +
      'Regel gerade zur Pflicht macht, trägt den Stern; ein Statusfeld bietet nur den bisherigen Wert und ' +
      'seine nächsten Schritte an. Regeln über mehrere Zeilen stehen dort zum Nachlesen; gepflegt werden ' +
      'sie im Datenmodell (Assistent, Bündel), und ein Speichern im Reiter lässt sie stehen.',
    constraints: [
      'Eine Regel, die die Datenbank halten kann, gehört nie (nur) in eine Seite oder Aktion — dort gilt sie an genau einem Weg.',
      'Bestand, der eine neue Regel verletzt, lässt das Speichern mit seiner Zahl scheitern: erst bereinigen, dann die Regel.',
      'Regeln, Statusketten und „nur anhängen“ bleiben, wenn ein Aufruf sie nicht nennt; weg nimmt sie nur `rules: []`, `transitions: {}` bzw. `appendOnly: false`.',
      '„Nur anhängen“ lässt sich nicht abschalten, solange Einträge da sind — das ist der Sinn eines Protokolls.',
      'Die Meldung (`message`) schreibt der Admin für die Anwender — in deren Sprache und als Handlungsanweisung („Bitte eine Maßnahme eintragen“).',
    ],
    examples: [
      {
        title: 'Kühlprotokoll: Maßnahme bei Überschreitung, nie änderbar',
        body:
          '```jsonc\n' +
          '{ "collection": "kuehlprotokoll",\n' +
          '  "fields": [ /* gemessen_am, geraet, temperatur, grenzwert, massnahme … */ ],\n' +
          '  "appendOnly": true,\n' +
          '  "rules": [{\n' +
          '    "name": "massnahme_bei_ueberschreitung",\n' +
          '    "when": "temperatur > grenzwert",\n' +
          '    "check": "NOT(ISBLANK(massnahme))",\n' +
          '    "message": "Über dem Grenzwert gehört eine Maßnahme dazu."\n' +
          '  }] }\n' +
          '```',
      },
      {
        title: 'Vorbestellung als Statuskette',
        body:
          '```jsonc\n' +
          '{ "transitions": { "status": {\n' +
          '    "": ["offen"],\n' +
          '    "offen": ["bestellt", "storniert"],\n' +
          '    "bestellt": ["eingetroffen", "storniert"],\n' +
          '    "eingetroffen": ["abgeholt"]\n' +
          '} } }\n' +
          '```\n\n' +
          '„Abgeholt“ und „storniert“ sind Endzustände; „offen“ → „abgeholt“ lehnt die Datenbank ab.',
      },
      {
        title: 'Stunden in Viertelstunden, höchstens zehn am Tag',
        body:
          '```jsonc\n' +
          '{ "rules": [\n' +
          '  { "name": "viertelstunden", "check": "MOD(stunden * 4; 1) = 0",\n' +
          '    "message": "Bitte Stunden in Viertelstunden erfassen (1,25 — nicht 1,3)." },\n' +
          '  { "name": "hoechstens_zehn", "check": "stunden <= 10",\n' +
          '    "message": "Mehr als zehn Stunden am Tag erlaubt das Arbeitszeitgesetz nicht." }\n' +
          '] }\n' +
          '```',
      },
    ],
    tips: [
      'Erst `describe_collection`: Es zeigt Regeln, Ketten und `appendOnly` einer Tabelle — und den Bestand, an dem eine neue Regel scheitern würde.',
      'Eine Regel mit `when` statt einer langen `IF`-Formel liest sich besser und meldet sich an den Feldern aus `check`.',
      'Nach dem Anlegen einmal probieren: einen Datensatz speichern, der die Regel verletzt — die Meldung muss am richtigen Feld stehen.',
    ],
    related: ['branche/lebensmittel', 'branche/handwerk', 'element/record-form', 'element/table'],
  },
  zeilenrechte: {
    label: 'Wer sieht welche Zeilen',
    guide: true,
    summary:
      '„Jeder Geselle sieht nur seine Zeiten“: eine Regel am Datenmodell, die die Datenbank an jedem ' +
      'Weg durchsetzt — Seite, Suche, Auswahlliste, Historie und selbst geschriebenes SQL.',
    overview:
      'Ein Filter mit `${user.RECORD}` oder `${user.USERNAME}` in einer Datenquelle formt **ein** ' +
      'Element. Er ist keine Grenze: Suche, Auswahllisten eines Verweisfelds, die Historie eines ' +
      'Datensatzes, der KI-Chat der Seite und das Speichern erreichen weiter alle Zeilen. Wer meint ' +
      '„jede Person sieht nur ihre Zeilen“, setzt das deshalb **an der Tabelle** (`rowAccess`, im ' +
      'Reiter „Struktur“: „Wer sieht welche Zeilen“).\n\n**Die Regel** (`"rowAccess": { "see": { … } ' +
      '}`):\n- `own.field` — das Feld, das die Person einer Zeile nennt: ein **Verweis auf die ' +
      'Personen-Tabelle** der App (`meta.persons`, in den App-Einstellungen bzw. `set_app_persons`) ' +
      'oder ein **Textfeld mit dem Login** (verglichen ohne Groß-/Kleinschreibung).\n- `roles` — ' +
      'Fachrollen der App, die **alle** Zeilen sehen („buero“, „meister“).\n- `inherit.field` — ' +
      '**geerbt**: ein Verweis auf eine andere Tabelle der App mit eigener Regel; eine Zeile ist ' +
      'sichtbar, wenn die verwiesene es ist (die Aufgaben eines Projekts).\n- `change` — **Ändern ' +
      'getrennt**: `{ "own": { "field": … }, "roles": […] }` sagt, wer anlegen, ändern und löschen ' +
      'darf; ohne `change` darf es, wer die Zeile sieht.\n- Immer alles sehen: die ' +
      'Verwalter der App, Instanz-Admins, Abläufe, Zeitpläne, Webhooks und Aktionen „mit ' +
      'Systemsicht“.\n\n**Was sie bewirkt:** ' +
      'Eine Person sieht, zählt, summiert und findet nur ihre Zeilen — auch in selbst geschriebenem ' +
      'SQL und gespeicherten Abfragen. Ändern und löschen kann sie nur, was sie sieht; eine Zeile für ' +
      'jemand anderen anlegen oder eine eigene einer anderen Person zuschieben lehnt die Datenbank ab. ' +
      'Bleibt das Personenfeld beim Anlegen leer, trägt der Server die schreibende Person ein.\n\n' +
      '**Im Namen einer Person:** Der Assistent der App, die Leiste, „Heute“, Routinen und der ' +
      'persönliche Agent sehen die Zeilen ihrer Person — der Agent nie als Verwalter. Eine Aktion ' +
      'läuft als die Person, die sie auslöst. Ein MCP-Zugang ohne Person sieht keine Zeile, bis der ' +
      'Instanz-Admin ihm „Alle Zeilen“ gibt.\n\n**Wer in der ' +
      'Personen-Tabelle fehlt oder doppelt steht**, hat keine eigenen Zeilen — die Zuordnung ist ' +
      'eindeutig oder keine.',
    constraints: [
      'Ein Filter in einer Datenquelle ist keine Zeilenregel — für „nur meine“ gehört `rowAccess` an ' +
        'die Tabelle.',
      'Zeilenregeln brauchen getrennte Datenbank-Rollen; auf einer Installation, deren Dienste noch ' +
        'als Superuser angemeldet sind, lehnt das Speichern sie ab.',
      'Die Regel bleibt, wenn ein Aufruf sie nicht nennt; weg nimmt sie nur `"rowAccess": { "see": {} ' +
        '}`. Das Feld der Regel lässt sich erst löschen, wenn die Regel weg ist.',
      'Besucher einer öffentlichen App sind niemand: Eine so geschützte Tabelle zeigt ihnen keine Zeile.',
      'Geerbt wird nur aus einer Tabelle mit eigener Regel und nie im Kreis; solange eine Tabelle ' +
        'von ihr erbt, lässt sich ihre Regel nicht entfernen und die Tabelle nicht löschen.',
      'Ein Wert in einem eindeutigen Feld verrät, dass es eine Zeile gibt, die man nicht sieht; ein ' +
        'Verweis auf eine unsichtbare Zeile wird angenommen.',
    ],
    examples: [
      {
        title: 'Zeiterfassung: jeder sieht seine Stunden, das Büro alle',
        body:
          '```jsonc\n// App-Einstellungen: "persons": { "collection": "mitarbeitende", "loginField": ' +
          '"benutzer" }\n{ "collection": "zeiten",\n  "fields": [\n    { "name": "mitarbeiter", "type": ' +
          '"reference", "reference": { "collection": "mitarbeitende" } },\n    { "name": "datum", "type": ' +
          '"date" }, { "name": "stunden", "type": "number" } ],\n  "rowAccess": { "see": { "own": { ' +
          '"field": "mitarbeiter" }, "roles": ["buero"] } } }\n```\n\nDas Formular „Zeit buchen“ belegt ' +
          '`mitarbeiter` mit `${user.RECORD}` vor (oder lässt das Feld weg — dann trägt der Server die ' +
          'buchende Person ein). Die Seite „Meine Zeiten“ braucht keinen Filter mehr — ' +
          'die Tabelle zeigt ohnehin nur die eigenen.',
      },
      {
        title: 'Urlaubsanträge über das Login',
        body:
          '```jsonc\n{ "collection": "urlaub",\n  "fields": [ { "name": "antragsteller", "type": "text" }, ' +
          '… ],\n  "rowAccess": { "see": { "own": { "field": "antragsteller" }, "roles": ["leitung"] } } ' +
          '}\n```\n\nOhne Personen-Tabelle: Das Textfeld trägt das Login (`${user.USERNAME}` als ' +
          'Vorbelegung).',
      },
    ],
    tips: [
      'Urlaubsplan für alle: `"rowAccess": { "see": {}, "change": { "own": { "field": ' +
        '"mitarbeiter" }, "roles": ["leitung"] } }` — alle sehen jeden Eintrag, ändern darf man nur ' +
        'die eigenen, die Leitung alle.',
      '`check_app` und die Rechte-Übersicht nennen Seiten, die nur per Filter „meine“ zeigen, und ' +
        'Seiten, die die Personen-Tabelle schreiben lassen.',
      'Prüfen mit „Ansehen als Rolle“ zeigt, was eine Rolle sieht; wählt man darunter eine Person der ' +
        'Rolle, zeigt die Vorschau zusätzlich deren eigene Zeilen. Die Rechte-Übersicht listet jede ' +
        'Zeilenregel der App.',
      'Muss eine Aktion über fremde Zeilen hinwegsehen (die nächste freie Nummer, Überschneidung mit ' +
        'fremden Terminen), bekommt sie im Aktionseditor „Mit Systemsicht“. Die Rechte-Übersicht nennt ' +
        'jede solche Aktion.',
    ],
    related: ['design/fachregeln', 'element/record-form', 'element/table'],
  },
  'agenten-im-blick': {
    label: 'Agenten im Blick',
    guide: true,
    summary:
      'Was die Agenten des Core getan haben, wie oft ein Mensch eingreifen musste und was es kostet: zwei Datenquellen liefern Läufe und Kennzahlen als Zeilen, die jedes Element zeigt — Kennzahl, Diagramm, Tabelle, Zeitachse.',
    overview:
      'Ein Agent, der allein arbeitet, braucht eine Stelle, an der sein Verantwortlicher sieht, was er ' +
      'tut. Dafür gibt es zwei Datenquellen. Beide lesen beim Core, beide liefern gewöhnliche Zeilen, ' +
      'und jedes Element kann sie zeigen.\n\n' +
      '**`agent-runs` — Läufe.** Eine Zeile je Lauf, die neuesten zuerst: `agent`, `started_at`, ' +
      '`status` (`ok`, `error`, `cancelled`), `trigger` (was ihn startete), `finish_reason`, ' +
      '`output_valid`, `tool_calls`, `approvals`, `approvals_pending`, `question`, `answer`, `tokens`, ' +
      '`duration_ms`, `cost`, `currency`, `responsible`, `started_by`, `path`. Eingrenzen mit `agent`, ' +
      '`days` (Vorgabe 30), `runStatus`, `limit` (Vorgabe 50, höchstens 200) und `offset`.\n\n' +
      '**`agent-metrics` — Kennzahlen.** `metricsView` bestimmt, was eine Zeile ist:\n\n' +
      '- `agents` (Vorgabe): eine Zeile je Agent — `runs`, `ok`, `errors`, `cancelled`, `error_rate`, ' +
      '`tokens`, `cost`, `cost_per_run`, `avg_duration_ms`, `without_tools_rate`, `output_valid_rate`, ' +
      '`approvals`, `approvals_pending`, `rule_share`, `avg_decision_seconds`, `intervention_rate`, ' +
      '`budget_used`, `state`, `last_run_at`, `last_run_status`, `next_run_at`.\n' +
      '- `totals`: **eine** Zeile mit den Summen — die Quelle für Kennzahl-Kacheln.\n' +
      '- `timeline`: eine Zeile je Tag (`day`, `runs`, `errors`, `cancelled`, `tokens`) — für ein Diagramm.\n' +
      '- `tools`: eine Zeile je Agent und Werkzeug (`calls`, `errors`, `error_rate`, `avg_duration_ms`).\n\n' +
      '**Umfang.** `agentScope: "app"` (Vorgabe) meint die Agenten der App, zu der die Seite gehört; ' +
      '`"all"` alle Agenten, die die Person sieht. `agent` nimmt einen Namen oder einen Token ' +
      '(`${page.elements.liste.value.agent}`) — so zeigt eine Tabelle der Agenten daneben die Läufe ' +
      'des gewählten.\n\n' +
      '**Wer was sieht, entscheidet der Server bei jedem Aufruf**, nicht die Quelle. Läufe sieht, wer sie ' +
      'gestartet hat, wer den Agenten verantwortet und wer seine App verwaltet. Kennzahlen sieht, wer ' +
      'verantwortet oder verwaltet. Frage und Antwort eines Laufs liest nur, wer ihn gestartet hat oder ' +
      'verantwortet; der Verwalter der App sieht, dass der Lauf stattfand. Einen persönlichen Agenten ' +
      'sieht nur seine Person. Dieselbe Seite zeigt darum jedem etwas anderes — und wer nichts sehen ' +
      'darf, bekommt keine Zeile, auch keine mit Nullen.\n\n' +
      '**Welche Zahl was sagt.** `status` sagt, ob ein Lauf abgestürzt ist, nicht ob er taugte. Die ' +
      'ehrlicheren Zahlen sind: `intervention_rate` (wie oft ein Mensch abbrechen oder ablehnen musste), ' +
      '`without_tools_rate` (Läufe, die geantwortet haben, ohne nachzusehen — bei einem Agenten mit ' +
      'Datenwerkzeugen ein Warnzeichen), `output_valid_rate` (traf die Antwort das Ausgabe-Schema), ' +
      '`avg_decision_seconds` (wie lange Freigaben auf einen Menschen warten) und `rule_share` (wie ' +
      'viel der Agent schon nach Regeln selbst darf).',
    constraints: [
      'Kennzahlen gibt es je Agent, nie je Person: Keine Zeile von `agent-metrics` nennt, wer einen Lauf gestartet hat. `started_by` steht nur am einzelnen Lauf, als Nachweis.',
      '`cost` ist leer, wenn kein Preis bekannt ist (lokales Modell ohne Preis, persönlicher Agent) — leer heißt unbekannt, nicht kostenlos. Für eine Kachel darum `cost_unknown` der Summe dazuschreiben.',
      'Läufe von vor der Einführung der Kennzahlen kennen `tool_calls`, `finish_reason` und `output_valid` nicht; die Quoten rechnen nur über Läufe, bei denen der Wert bekannt ist.',
      'Ohne Verbindung zum Core sind beide Quellen leer, nicht fehlerhaft.',
      'Bauen und Ändern eines Agenten bleibt im Element `agent-workspace`, Entscheiden über Freigaben in der Aufsicht — diese Quellen zeigen nur.',
      'Für die Agenten als Kacheln mit Pausieren und Abbrechen gibt es das Element `agent-overview`; die fertige Seite legt „Agenten-Cockpit“ unter „Seiten verwalten“ an.',
    ],
    examples: [
      {
        title: 'Rezept: eine Seite „Agenten“ für den Verantwortlichen',
        body:
          '```jsonc\n' +
          '// Oben vier Kacheln aus EINER Zeile (metricsView "totals"):\n' +
          '{ "element_type": "kpi", "config": { "label": "Läufe (30 Tage)", "valueColumn": "runs",\n' +
          '    "subtitle": "${row.errors} fehlgeschlagen · ${row.cancelled} abgebrochen" },\n' +
          '  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }\n' +
          '{ "element_type": "kpi", "config": { "label": "Warten auf Freigabe", "valueColumn": "approvals_pending",\n' +
          '    "thresholds": [{ "value": 0, "tone": "gut" }, { "value": 1, "tone": "warnung" }] },\n' +
          '  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }\n' +
          '{ "element_type": "kpi", "config": { "label": "Eingriffe", "valueColumn": "intervention_rate",\n' +
          '    "formatter": { "type": "percent" }, "subtitle": "abgebrochen oder Freigabe abgelehnt" },\n' +
          '  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }\n' +
          '{ "element_type": "kpi", "config": { "label": "Kosten", "valueColumn": "cost",\n' +
          '    "formatter": { "type": "money" }, "subtitle": "${row.cost_unknown} Agenten ohne Preis" },\n' +
          '  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }\n' +
          '\n' +
          '// Darunter die Agenten (ref_name "liste") und ein Diagramm über die Tage:\n' +
          '{ "element_type": "table", "ref_name": "liste",\n' +
          '  "data_source": { "type": "agent-metrics" } }   // Spalten: agent, state, runs, error_rate, next_run_at …\n' +
          '{ "element_type": "chart",\n' +
          '  "data_source": { "type": "agent-metrics", "metricsView": "timeline" } }   // day → runs, errors\n' +
          '\n' +
          '// Die Läufe des in der Tabelle gewählten Agenten:\n' +
          '{ "element_type": "table",\n' +
          '  "data_source": { "type": "agent-runs", "agent": "${page.elements.liste.value.agent}", "days": 14 } }\n' +
          '```',
      },
    ],
    related: [
      'element/agent-overview',
      'element/agent',
      'element/agent-workspace',
      'element/kpi',
      'element/table',
    ],
  },
};
