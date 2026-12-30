import type { HelpSpec } from './render.js';

/**
 * Help content for the page builder elements. The parameter table is NOT maintained here,
 * but pulled live by the generator from app.config_schema (scope `element.<typ>`) — exactly the
 * source from which the editor builds its properties forms. Only prose parts stand here
 * (overview, examples, tips, related). `config.*` keys refer to the
 * element `config` object; data sources are maintained in the “Daten” (Data) tab, not in `config`.
 */
export const ELEMENT_SPECS: Record<string, HelpSpec> = {
  text: {
    label: 'Text',
    summary: 'Zeigt einen (token-aufgelösten) Text — wahlweise als Plaintext, Markdown oder HTML.',
    overview:
      'Das einfachste Anzeige-Element. `content` ist token-fähig (`${page.params.x}`, `${user.NAME}` …); `renderMode` schaltet zwischen Text, Markdown und HTML um.',
    constraints: [
      'Der `html`-Modus ist für **selbst geschriebenes** HTML: Eingesetzte Token-Werte werden maskiert (sie erscheinen als Text, nie als Markup), und das Ergebnis wird mit DOMPurify bereinigt. Soll HTML **aus Daten** erscheinen, das `html`-Element nehmen.',
      'Ausrichtung/Schriftgröße/Farbe laufen über `style.*` (`style.align`, `style.fontSize`, `style.color`), nicht über eigene Top-Level-Felder.',
    ],
    examples: [
      {
        title: 'Begrüßung',
        body: '```json\n{ "type": "text", "config": { "content": "Willkommen, ${user.NAME}!" } }\n```',
      },
      {
        title: 'Zentrierter Hinweis in Markdown',
        body: '```json\n{ "type": "text", "config": { "content": "**Wartung** am ${sys.TODAY}", "renderMode": "markdown", "style": { "align": "center" } } }\n```',
      },
    ],
    tips: ['Für reine Markdown-Dokumente das dedizierte `markdown`-Element nutzen.'],
    related: [
      'markdown – eigener Markdown-Block',
      'html – bereinigter HTML-Block',
      'computed – berechneter Wert',
    ],
  },

  kpi: {
    label: 'KPI-Karte',
    summary:
      'Eine große Kennzahl mit Beschriftung — optional mit Icon, Unterzeile, Ton, Trend und Klickziel.',
    overview:
      'Zeigt einen Einzelwert aus der ersten Datenzeile (`valueColumn`, Standard `value`). `formatter` schreibt ihn wie eine Tabellenspalte (`{ "type": "money" }`, `percent`, `number`); `prefix`/`suffix` rahmen den Wert; `trendColumn` blendet einen Trend ein. Die zweite Fassung der Kachel (ADR 0484) kann mehr, jede Angabe optional: `subtitle` ordnet die Zahl in einer Zeile ein (`${row.<spalte>}` setzt Werte ein, `subtitleColumn` nimmt eine Spalte), `tone` sagt, wie die Zahl zu lesen ist (`neutral`, `gut`, `warnung`, `kritisch`, `info` — auch aus `thresholds` mit `tone`), `icon` steht vor der Beschriftung, und `url` macht die ganze Kachel zum Verweis: auf eine Seite mit Filter (`/app/rechnungen?status=offen`) oder auf einen Reiter derselben Seite (`#reiter=maengel`, siehe `tabs` → `urlKey`). In der aktuellen Optik (Optik-Generation 2) tönen kritisch und Warnung die Fläche und setzen eine Kante, jeder Ton trägt ein Zeichen; Unterzeile und Klickziel wirken in jeder Optik.',
    constraints: [
      'Die Datenquelle sollte genau **eine** Zeile liefern — gelesen wird nur die erste. Werte für die Unterzeile liefert dieselbe Zeile (`SELECT count(*) AS offen, count(DISTINCT projekt) AS projekte …`).',
      '`thresholds`-Semantik: Es gewinnt die höchste Schwelle mit `wert ≥ value` — `[{"value":0,"tone":"gut"},{"value":1,"tone":"kritisch"}]`: 0 ist gut, ab 1 kritisch. `tone` geht vor einem festen `tone` der Kachel; `color` (Hexwert) ist die ältere Form und färbt nur die Ziffer.',
      '**Eine Kachel zeigt einen Wert nie zweimal:** Liest die Unterzeile die Spalte der Kachelzahl (`subtitleColumn` oder `${row.<valueColumn>}`), entfällt sie. Die Unterzeile sagt, **was dahinter steckt** (»in 4 Projekten · ältester seit 27 Tagen«), nicht die Zahl noch einmal.',
      'Beschriftung und Unterzeile bleiben **einzeilig** und enden mit »…«, der volle Text steht im Hinweis — so bleiben Kacheln einer Reihe gleich hoch. Kurz halten; Kacheln einer Reihe gleich bauen (alle mit oder alle ohne Unterzeile), dann stehen die Zahlen auf einer Linie.',
      'Klickziel `url`: Seite und Filter wie beim Knopf mit `navigate` — `?status=offen` hängt Parameter an dieselbe Seite, `/app/seite?…` öffnet eine andere. `#<urlKey>=<key>` wählt einen Reiter **derselben** Seite ohne Neuladen und ohne Datenabruf; andere Angaben im Anker bleiben stehen. Ohne `url` bleibt die Kachel ein Block ohne Zeiger.',
      'Der Trend erscheint nur, wenn `trendColumn` gesetzt ist **und** die Spalte in der Datenzeile existiert.',
      '**Geld und Prozent an der Kachel:** `formatter` wie in der Tabelle — `{ "type": "money" }` schreibt „12.340,50 €“ (Währung `params.currency`, Stellen `params.precision`), `{ "type": "percent" }` macht aus 0,42 „42,0 %“ (`params.factor: false`, wenn die Zahl schon 42 heißt). Ohne Format steht die Zahl in der Sprache der Oberfläche, gruppiert und ab Tausend ohne Nachkommastellen („12.340“); `suffix: " €"` hängt nur ein Zeichen an und ist für Geld die schlechtere Wahl.',
    ],
    examples: [
      {
        title: 'Umsatz heute — mit Unterzeile und Ziel',
        body: 'Die Datenquelle liefert `summe` und `anzahl` in einer Zeile; ein Klick öffnet die Liste der heutigen Aufträge:\n\n```json\n{ "type": "kpi", "config": { "label": "Umsatz heute", "valueColumn": "summe", "formatter": { "type": "money" }, "subtitle": "aus ${row.anzahl} Aufträgen", "url": "/app/auftraege?datum=heute" } }\n```',
      },
      {
        title: 'Mit Trend und Ton aus Schwellen',
        body: 'Die Datenquelle liefert `summe` und `delta` in einer Zeile:\n\n```json\n{ "type": "kpi", "config": { "label": "Neukunden", "valueColumn": "summe", "trendColumn": "delta", "trendFormat": "percent", "thresholds": [ { "value": 0, "tone": "warnung" }, { "value": 10, "tone": "gut" } ], "url": "/app/kunden?neu=1" } }\n```',
      },
      {
        title: 'Kachel mit Icon, Unterzeile, Ton und Klickziel',
        body: 'Die Datenquelle liefert `offen`, `projekte` und `tage` in einer Zeile; ein Klick öffnet den Reiter »Mängel« eines `tabs`-Elements derselben Seite mit `urlKey: "reiter"`. Eine zweite Kachel führt mit Filter auf eine andere Seite.\n\n```json\n{ "type": "kpi", "config": { "label": "Überfällige Mängel", "valueColumn": "offen", "icon": "boxicons:bx-error", "subtitle": "in ${row.projekte} Projekten · ältester seit ${row.tage} Tagen", "thresholds": [ { "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" } ], "url": "#reiter=maengel" } }\n```\n\n```json\n{ "type": "kpi", "config": { "label": "Offene Rechnungen", "valueColumn": "summe", "formatter": { "type": "money", "params": { "precision": 0 } }, "icon": "boxicons:bx-receipt", "subtitleColumn": "anzahl_text", "tone": "warnung", "url": "/arch/abschlagsrechnungen?status=offen" } }\n```',
      },
    ],
    related: ['gauge – Wert auf Skala', 'metric-group – mehrere KPIs', 'sparkline – Mini-Verlauf'],
  },

  button: {
    label: 'Button',
    summary:
      'Eine Schaltfläche, die navigiert, Daten neu lädt, ein Event sendet oder eine Aktion auslöst.',
    overview:
      'Interaktives Element. `action.type` bestimmt das Verhalten: `navigate` (mit `url`), ' +
      '`reload_data`, `emit_event` (mit `eventName`) oder `run_action` (mit `actionId` + optionalen ' +
      '`params`). Eine optionale `confirm`-Konfiguration blendet eine Rückfrage vor der Ausführung ein. ' +
      'Bei `run_action` können Ergebnis-Variablen der Aktion über `resultMappings` in Seiten-Elemente zurückfließen.',
    constraints: [
      '`label` und `action` sind Pflicht; je `action.type` gehört das passende Feld dazu (`url`, `eventName` bzw. `actionId`).',
      '`${row.<feld>}`-Tokens gibt es hier **nicht** — die stehen nur in Zeilen-Aktionen einer Tabelle zur Verfügung; Buttons nutzen `${params.…}`/`${page.elements.<ref>.…}`.',
    ],
    examples: [
      {
        title: 'Zur Detailseite',
        body: '```json\n{ "type": "button", "config": { "label": "Öffnen", "action": { "type": "navigate", "url": "/${app.APP_SLUG}/detail?id=${params.id}" } } }\n```',
      },
      {
        title: 'Aktion mit Rückfrage',
        body: '```json\n{ "type": "button", "config": { "label": "Archivieren", "variant": "danger", "action": { "type": "run_action", "actionId": 7, "params": { "id": "${params.id}" } }, "confirm": { "title": "Archivieren?", "text": "Der Vorgang wird archiviert." } } }\n```',
      },
      {
        title: 'Ergebnis in die Seite zurückspielen',
        body:
          'Die Aktion legt einen Datensatz an und setzt per Step-`resultKey` die Variable `NEW_ID`; nach dem Lauf landet der Wert im Element `detail` (z. B. als Parameter einer Detail-Datenquelle — sie lädt automatisch neu):\n\n' +
          '```json\n{ "type": "button", "config": { "label": "Anlegen", "action": { "type": "run_action", "actionId": 12, "resultMappings": { "NEW_ID": "detail" } } } }\n```',
      },
    ],
    tips: [
      'Für gefährliche Aktionen (Löschen) `confirm` setzen und `variant: "danger"` wählen.',
      'Mit `emit_event` reagieren andere Bausteine über den Event-Bus (z. B. Workflow-Trigger oder UI-Regeln).',
      '`resultMappings` greift nur bei Erfolg; die Ergebnis-Variable muss in der Aktion per `resultKey` gesetzt sein. Der Wert steht danach als `${page.elements.<ref>.value}` bereit. Eingabefelder (Text, Zahl, Auswahl, Datum) **zeigen** den übernommenen Wert an — so füllt ein Knopf „Daten laden“ eine Maske, die man prüft und dann mit einem zweiten Knopf speichert. Der Schlüssel darf ein Pfad sein: `{ "buch.body.items.0.volumeInfo.title": "titel" }`.',
      'Serienerfassung: `clearRefs` leert nach dem Speichern nur, was sich je Datensatz ändert (Felder, die gleich bleiben, nicht aufzählen), und `focusRef` setzt den Cursor zurück ins erste Feld — z. B. `"clearRefs": "isbn_scan,titel_scan", "focusRef": "isbn_scan"`. Beides nur nach Erfolg; der Fokus kommt nach dem Leeren. Beim Öffnen der Seite setzt eine UI-Regel `page_load` → `{ "type": "focus", "targetRef": "isbn_scan" }` den Cursor.',
    ],
    related: ['link – einfacher Verweis', 'form – Eingaben sammeln'],
  },

  datepicker: {
    label: 'Datumsauswahl',
    summary: 'Ein Datums-Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.',
    overview:
      'Publiziert das gewählte Datum unter dem **Referenznamen** des Elements — Datenquellen ' +
      'anderer Elemente konsumieren es als `${page.elements.<ref>.value}` und laden bei Änderung ' +
      'automatisch neu (Dependency-Graph). `defaultValue` kann ein Token wie `${sys.TODAY}` sein, auch mit Tagen davor oder danach: `${sys.TODAY-7}`.',
    constraints: [
      'Ohne gesetzten Referenznamen (Eigenschaften-Panel) ist der Wert für andere Elemente unerreichbar.',
      'Mit `autoApply` (Standard) lädt jede Änderung abhängige Elemente sofort neu; innerhalb eines `form`-Elements erst beim „Anwenden".',
      'Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.',
      'Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm. Ohne Standardwert warten sie, bis ein Datum gewählt ist.',
    ],
    examples: [
      {
        title: 'Stichtag (Referenzname `stichtag`)',
        body: '```json\n{ "type": "datepicker", "config": { "label": "Stichtag", "defaultValue": "${sys.TODAY}" } }\n```\n\nEine SQL-Datenquelle filtert dann mit `WHERE datum <= ${page.elements.stichtag.value}`.',
      },
    ],
    related: ['date-range – Von/Bis', 'form – Filtergruppe', 'dropdown – Auswahlfilter'],
  },

  dropdown: {
    label: 'Auswahl',
    summary: 'Eine Einfachauswahl, deren Wert andere Elemente über den Referenznamen filtert.',
    overview:
      'Die Optionen kommen statisch aus `staticData` oder dynamisch aus der Datenquelle (Reiter ' +
      '„Daten"). Der gewählte Wert wird unter dem **Referenznamen** publiziert — Konsum als ' +
      '`${page.elements.<ref>.value}` (das Options-Label als `${page.elements.<ref>.label}`); abhängige Elemente laden ' +
      'bei Änderung automatisch neu.',
    constraints: [
      'Ohne gesetzten Referenznamen ist der Wert für andere Elemente unerreichbar.',
      'Dynamische Optionen erwarten die Spalten `value` und `label` (Fallback: `id`/`name`).',
      '`staticData` hat Vorrang: ist es gesetzt, wird die Datenquelle für Optionen ignoriert.',
      'Ohne `required` gibt es eine Leer-Option (`placeholder`, Standard „— Alle —"); der Wert ist dann `""`.',
      'Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.',
      'Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm (die Beschriftung `.label` nur bei `staticData`). Ohne Standardwert warten sie, bis etwas gewählt ist.',
    ],
    examples: [
      {
        title: 'Statische Optionen',
        body: '```json\n{ "type": "dropdown", "config": { "label": "Status", "staticData": [ { "value": "open", "label": "Offen" }, { "value": "done", "label": "Erledigt" } ] } }\n```',
      },
      {
        title: 'Dynamische Optionen (Datenquelle im Reiter „Daten")',
        body: 'Die Datenquelle liefert `value`/`label`-Spalten:\n\n```json\n{ "type": "sql", "query": "SELECT id AS value, name AS label FROM kunden ORDER BY name" }\n```',
      },
    ],
    tips: ['Der Reiter „Daten" gehört zum Element selbst — nicht in `config` konfigurieren.'],
    related: ['multiselect – Mehrfachauswahl', 'datepicker – Datumsfilter', 'form – Filtergruppe'],
  },

  multiselect: {
    label: 'Mehrfachauswahl',
    summary: 'Eine Mehrfachauswahl; die gewählten Werte filtern Datenquellen (IN-Liste).',
    overview:
      'Wie `dropdown`, aber mehrere Werte: Die Auswahl-Liste wird unter dem **Referenznamen** ' +
      'publiziert (`${page.elements.<ref>.value}`) und eignet sich in SQL-Datenquellen für ' +
      '`IN (…)`-Filter (Werte werden als Parameter gebunden).',
    constraints: [
      'Ohne gesetzten Referenznamen ist die Auswahl für andere Elemente unerreichbar.',
      'Optionen wie beim `dropdown`: statisch (`value`/`label`-Paare) oder dynamisch aus der Datenquelle (Spalten `value`/`label`).',
    ],
    examples: [
      {
        title: 'Mehrere Regionen',
        body: '```json\n{ "type": "multiselect", "config": { "label": "Regionen" } }\n```\n\nKonsum in einer SQL-Datenquelle: `WHERE region IN (${page.elements.regionen.value})`.',
      },
    ],
    related: ['dropdown – Einfachauswahl', 'transfer-list – große Auswahlmengen'],
  },

  table: {
    label: 'Tabelle',
    summary:
      'Die zentrale Datentabelle mit Spalten-Formatierung, Sortierung, Filtern, Paging und Zeilen-Aktionen.',
    overview:
      'Das mächtigste Datenelement. Spalten werden einzeln definiert (Format, Breite, fixiert, sortierbar); je nach Konfiguration mit Suche, serverseitigem Paging, Virtualisierung, Inline-Edit und Zeilen-Aktionen (z. B. Bearbeiten/Löschen). Daten kommen aus dem Reiter „Daten".',
    constraints: [
      'Jede Spalte braucht `field` (Datenspalte) **und** `title` (Überschrift); Formatierung über ein `formatter`-Objekt (`{ "type": "money", "params": { … } }`), nicht über einen `format`-String.',
      'Der `badge`-Formatter nimmt je Wert einen Anzeigetext (`params.labels`, z. B. `{ "stale": "Überfällig" }`) — für Kennungen, die eine Gegenstelle liefert — und eine Farbe (`params.colors`) als Preset `red`, `green`, `yellow`, `blue` oder `gray` — oder als Ton `kritisch`, `warnung`, `gut`, `info`, `neutral`. In der aktuellen Optik (Optik-Generation 2) tragen die Farben die Töne der Kacheln (rot = kritisch, gelb = Warnung, grün = gut, blau = Info), hell und dunkel abgestimmt; eine Plakette ohne Farbe ist neutral. Ein Wert ohne Eintrag erscheint, wie er ist. Ein leerer Wert zeichnet keine Plakette, es sei denn, er hat eine Bezeichnung (`{ "": "offen" }`). Der Spalten-Editor bietet beides als „Bezeichnungen" und „Farben" an, eine Zeile je Wert (`stale = yellow`, für den leeren Wert `= offen`).',
      '`options.serverMode` für lokale SQL-, Tabellen- (`record`) und `api`-Datenquellen — **nicht** für externe Connector-Quellen; Basis-Query ohne eigenes LIMIT; Tokens lösen dort nur aus `params`/`app`/`user`/`sys`/`flow` auf. Bei einer `record`-Quelle ist er zugleich der einzige Weg, mehr als 1000 Zeilen vollständig zu sehen (ADR 0078).',
      '`options.virtualized` deaktiviert Paginierung, Gruppierung und Detail-Zeilen; `options.groupBy` deaktiviert die Paginierung.',
      'Die Zeilen-Auswahl steht anderen Aktionen als `${page.elements.<ref>.selectedRows}` zur Verfügung (bei `selectable: "multi"`).',
      'Filtert eine SQL-Quelle auf die Auswahl einer anderen Tabelle (`${page.elements.liste.value.record_key}`), **wartet** sie, solange nichts ausgewählt ist: Sie fragt die Datenbank nicht und zeigt den Leerzustand „wartet auf einen Wert“ bzw. `options.pendingParamsMessage` (ADR 0498). Dasselbe gilt für einen fehlenden Adress-Parameter (`${params.<name>}`). Mit Rückfallwert (`${page.elements.liste.value.record_key|}`) läuft sie dagegen sofort, mit leerem Wert. Ein unaufgelöster Token aus einem festen Bereich (`${app.…}`, `${user.…}`) bleibt ein sichtbarer Fehler — meist ein Tippfehler.',
      'Eine Standard-Aktion steht als `builtin: "<schlüssel>"` statt `actionId` in der Aktion (bei „Bearbeitung": `saveBuiltin` bzw. `addRow.builtin`); ist beides gesetzt, gewinnt `builtin`. Sie kennt weder `params` noch `resultMappings` — dafür braucht es eine eigene Aktion.',
      'Standard-Aktionen schreiben in die Tabelle der `record`-Quelle. Liest die Tabelle per SQL, wählt `options.editing.targetCollection` („Schreibt in Tabelle") das Ziel (ADR 0228); die Abfrage muss dazu `record_key` der Zieltabelle liefern, und nur Spalten mit einem Feld dort sind bearbeitbar. Bei einer `record`-Quelle gilt immer deren Tabelle.',
      'Eine bearbeitbare Spalte mit Eingabetyp „Auswahl" (`edit.inputType: "select"` bzw. `"autocomplete"`) ohne eigene Werte (`edit.options`) und ohne Wertequelle (`edit.optionsSource`) bietet die Auswahlwerte ihres Feldes im Datenmodell der Schreibtabelle an — dieselben, gegen die beim Speichern geprüft wird, und sie folgen ihm, wenn sie sich dort ändern (ADR 0265). Eigene Werte gehen vor.',
      'Bearbeitet wird immer nur **eine** Zelle: Ein Doppelklick in eine andere Zelle schließt die offene (ADR 0265).',
      'Rückfrage je Aktion: `confirm: true` fragt mit einem Standardtext nach; `confirm: { "title": …, "text": … }` setzt eigene Texte (`${row.<feld>}` erlaubt), leere Teile füllt der Standardtext. Ohne `confirm` läuft die Aktion sofort — außer bei löschenden Standard-Aktionen, die ihre Rückfrage mitbringen.',
      'Eine Beziehung bearbeitet der Eingabetyp „Verweis auf einen Datensatz" (`edit.inputType: "reference"`): Er bietet die Datensätze der Zieltabelle mit ihrer Bezeichnung an und speichert den Schlüssel. Er steht an der Spalte, die die Bezeichnung zeigt (`kunde_label`); welche Tabelle das Ziel ist, steht im Datenmodell, nicht an der Spalte (ADR 0641).',
    ],
    examples: [
      {
        title: 'Rechnungsliste: Formate, Plakette nach Bedeutung, Leertext',
        body: 'Betrag als Geld und rechtsbündig, Datum lesbar, der Status als Plakette mit Tönen nach Bedeutung, und ein Leertext, der sagt, was leer heißt (Abhakliste: `design.feinschliff`):\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr." }, { "field": "datum", "title": "Datum", "formatter": { "type": "datetime", "params": { "dateStyle": "medium" } } }, { "field": "betrag", "title": "Betrag", "align": "right", "formatter": { "type": "money", "params": { "currency": "EUR" } } }, { "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "Offen": "info", "Überfällig": "kritisch", "Bezahlt": "gut" } } } } ], "options": { "emptyText": "Keine offenen Rechnungen — alles bezahlt." } } }\n```',
      },
      {
        title: 'Record-Store-Liste mit Zeilen-Aktionen',
        body: 'Datenquelle (Reiter „Daten"):\n\n```json\n{ "type": "record", "collection": "rechnungen", "orderBy": "datum", "orderDir": "desc" }\n```\n\nZeilen-Aktionen in der Element-Konfiguration — `${row.<feld>}` wird je Zeile aufgelöst. „Löschen" ist hier eine **Standard-Aktion**: Sie muss nicht angelegt werden und bringt Beschriftung, Symbol, roten Stil und Rückfrage mit:\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr." } ], "options": { "rowActions": [ { "type": "navigate", "label": "Öffnen", "url": "/${app.APP_SLUG}/detail?key=${row.record_key}" }, { "type": "run_action", "builtin": "record_delete" } ] } } }\n```',
      },
      {
        title: 'Bearbeitbare Liste ohne eine einzige gebaute Aktion',
        body: 'Spalten als „Editierbar" markieren, unter „Bearbeitung" bei „Speichern" die Standard-Aktion „Änderung speichern" wählen und „Neue Zeile" auf „Datensatz anlegen" setzen:\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr.", "edit": { "editable": true } }, { "field": "betrag", "title": "Betrag", "edit": { "editable": true, "inputType": "number" } } ], "options": { "editing": { "saveBuiltin": "record_save_cell", "addRow": { "builtin": "record_create", "title": "Neue Rechnung" } } } } }\n```',
      },
      {
        title: 'SQL-Abfrage lesen, in eine Tabelle schreiben',
        body: 'Die Liste zeigt Rechnungen mit dem Namen des Kunden aus einem Join. Gelesen wird per SQL (Reiter „Daten"), geschrieben in die Tabelle `rechnungen` — unter „Bearbeitung" bei „Schreibt in Tabelle" gewählt. Die Abfrage liefert dafür `record_key`; die Spalte bleibt ausgeblendet, „Kunde" nur lesend:\n\n```sql\nSELECT r.record_key, r.nummer, r.betrag, k.name AS kunde_name\n  FROM rechnungen r JOIN kunden k ON k.record_key = r.kunde\n```\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "record_key", "title": "Schlüssel", "visible": false }, { "field": "nummer", "title": "Nr.", "edit": { "editable": true } }, { "field": "betrag", "title": "Betrag", "edit": { "editable": true, "inputType": "number" } }, { "field": "kunde_name", "title": "Kunde" } ], "options": { "editing": { "targetCollection": "rechnungen", "saveBuiltin": "record_save_cell" } } } }\n```\n\nSteht hinter dem ersten `FROM` eine Tabelle des Datenmodells, schlägt der Editor sie als Ziel vor; gesetzt wird sie erst auf Klick.',
      },
      {
        title: 'Erfassen in Folge: Entwurfszeile statt Fenster',
        body: 'Mit `mode: "inline"` erscheint die neue Zeile **in** der Tabelle; Enter übernimmt, Esc verwirft. Das Datum ist vorbelegt, die Belegnummer lässt sich nur beim Anlegen setzen (`scope: "create"`), der Vermerk nur später (`scope: "update"`):\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr.", "edit": { "editable": true, "scope": "create", "required": true } }, { "field": "datum", "title": "Datum", "edit": { "editable": true, "inputType": "date", "defaultValue": "${sys.TODAY}" } }, { "field": "vermerk", "title": "Vermerk", "edit": { "editable": true, "scope": "update" } } ], "options": { "editing": { "saveBuiltin": "record_save_cell", "addRow": { "mode": "inline", "builtin": "record_create", "position": "top" } } } } }\n```',
      },
      {
        title: 'Erfassen auf einer eigenen Seite',
        body: 'Reicht Feld-je-Spalte nicht (Erklärtexte, Abschnitte, mehrere Sammlungen in einem Schritt), führt `mode: "page"` auf eine Seite, die Sie selbst bauen. Sie erfasst mit Ihren Elementen und **schreibt selbst** — hier wird darum keine Aktion gebraucht, nur eine Adresse (${…}-Tokens erlaubt):\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "Nr." } ], "options": { "editing": { "addRow": { "mode": "page", "url": "/${app.APP_SLUG}/erfassen?kunde=${params.KUNDE}", "label": "Rechnung erfassen" } } } } }\n```\n\nAuf der Zielseite nennt das `record-form` im Feld `reloadRefs` den Referenznamen dieser Tabelle — dann ist die Liste nach dem Zurückgehen aktuell.',
      },
      {
        title: 'Theke und Tablet: Zeilen als Karten',
        body: 'Mit `options.cards` wird jede Zeile eine Karte: Titel groß oben, Plaketten oben rechts, darunter die Felder und am Fuß die Zeilen-Aktionen als große Knöpfe (mindestens 44 px — wie mit `options.touch`). Datenquelle, Formate, `visibleIf`/`disabledIf`, Rückfragen und Zeilen-Formatierung wirken wie in der Tabelle; in einer schmalen Spalte stehen die Karten untereinander. Die Spalten-Filter der Tabelle (`columns[].filter`) stehen als Leiste über den Karten, in Fingergröße (44 px), und filtern wie im Tabellenkopf; eigene Filter-Elemente braucht es dafür nicht.\n\n```json\n{ "type": "table", "config": { "columns": [ { "field": "kunde", "title": "Kunde" }, { "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "bereit": "gut", "offen": "warnung" } } } }, { "field": "abholung", "title": "Abholung", "formatter": { "type": "datetime", "params": { "dateStyle": "short", "timeStyle": "short" } } }, { "field": "artikel", "title": "Artikel" } ], "options": { "cards": true, "cardTitle": "kunde", "cardBadges": ["status"], "cardFields": ["abholung", "artikel"], "rowActions": [ { "type": "run_action", "label": "Abgeholt", "actionId": 12, "variant": "primary", "visibleIf": [ { "field": "status", "op": "==", "value": "bereit" } ] } ] } } }\n```',
      },
    ],
    tips: [
      'Bei großen Datenmengen serverseitiges Paging (`serverMode`) bzw. Virtualisierung aktivieren.',
      '**Vorgaben in der aktuellen Optik (Optik-Generation 2, neue Apps):** Ohne Angabe füllt die Tabelle die Breite ihres Elements (`layoutMode: "fill"`) — die Textspalten nehmen den zusätzlichen Platz, Beträge, Zahlen, Daten und Plaketten bleiben so breit wie ihr Inhalt, und eine leere Tabelle wird nicht breiter als ihr Element. Die Blätterleiste erscheint erst, wenn es mehr als eine Seite gibt (`options.pagerAlways: true` hält sie), und die Spalten-Filter stehen hinter dem Knopf „Filter“ über der Tabelle, der zeigt, wie viele Filter wirken (`options.filterRow: "open"` stellt sie als Zeile unter die Köpfe). Auf einer scrollenden Seite ohne füllendes Element wächst die Tabelle mit ihren Zeilen („Höhe: Nach Inhalt“); „Zeilen“ im Fach „Platzierung“ hält eine feste Höhe. Die Tabelle steht auf einer Abschnittskarte: Titel, „Filter“, Export und „Neue Zeile“ teilen sich deren Kopfzeile (der Export stand vorher in einer Leiste unter der Tabelle), die Optik `card` ist darin überflüssig, und der Tabellen-Stil der App wird auf der Karte sichtbar; „Als Karte zeigen“ (`sectionCard: false`) wählt sie ab, als Karten-Liste (`options.cards`) hat die Tabelle keine. Apps der bisherigen Optik behalten ihr Verhalten, bis sie in „Erscheinungsbild“ umgestellt werden.',
      '„Spalten aus Tabelle lesen" (bei einer SQL-Quelle: „aus Abfrage lesen") ergänzt im Spalten-Editor die fehlenden Spalten — bei einer Tabelle des Datenmodells mit Filter, Format und den **Bearbeiten-Vorgaben**, die das Speichern braucht: Eingabetyp nach Feldtyp (Datum mit Uhrzeit als eigener Typ), Pflichtfeld, das Schlüsselfeld nur beim Anlegen, Auswahlwerte und die Vorgabe des Modells als Vorbelegung. Vorhandene Spalten bekommen fehlende Bearbeiten-Vorgaben nachgetragen; Gesetztes bleibt, und eine Spalte mit abgewähltem „Editierbar" bleibt aus — ein zweiter Klick kostet also keine Einstellung. Beziehungen zeigen ihre Bezeichnung und werden als Auswahl der Datensätze bearbeitet (Eingabetyp „Verweis auf einen Datensatz"). Ein Speicher-Ziel wählt „Spalten lesen" nicht: Das bleibt die Entscheidung unter „Bearbeitung".',
      '**Formate aus dem Datenmodell:** Bei einer Tabelle des Datenmodells (`record`-Quelle) zeigt der Knopf „Formate aus dem Datenmodell übernehmen“ im Spalten-Editor, welche Spalten **ohne** Format das Format ihres Feldes bekämen — Auswahl → Plakette (`badge`, mit kurzen Wertbedeutungen als Bezeichnungen), Zahl → Geldbetrag bzw. Prozent, wenn die Einheit des Feldes oder seine Beschriftung Euro bzw. `%` nennt („Netto (EUR)“), sonst Zahl in der Anzeigesprache (Jahre und Nummern bleiben roh), Datum und Zeitpunkt → `datetime`, Ja/Nein → ✓/✗ — und übernimmt es erst auf Klick. Ein gesetztes Format bleibt. Er meldet auch, was das Datenmodell nicht hergibt: Auswahlwerte, die wie Kennungen aussehen (`in_arbeit`), ohne Beschriftung — die Bezeichnungen setzt man dann an der Spalte. Der Bau-Assistent wendet dieselbe Regel an, wenn er eine Tabelle anlegt oder Spalten hinzufügt; bestehende Spalten fasst er nicht an. Bei einer SQL-Quelle kennt eine Spalte ihr Feld nicht — dort bleibt das Format Handarbeit.',
      'Der Feldname wird aus den Feldern der Datenquelle gewählt. Freie Eingabe braucht nur, was dort nicht steht: berechnete Spalten und SQL-Aliase.',
      'Die Reihenfolge der Spalten ist die Spaltenfolge der laufenden Tabelle: am Griff (⠿) ziehen oder mit den Pfeilen um eine Position schieben.',
      'Das Aussehen wählt „Optik" (Fach „Darstellung"): zehn fertige Gestaltungen (`options.look`: `standard`, `minimal`, `zebra`, `grid`, `dense`, `airy`, `contrast`, `accent`, `card`, `ledger`), als Kacheln mit der echten Tabelle in der Vorschau — zugeklappt, bis „Ändern" sie öffnet; eine Wahl klappt sie wieder zu. Sie folgen Hell/Dunkel und dem Erscheinungsbild der App; „Gestreift" und „Kompakt" gelten zusätzlich und gewinnen.',
      'Header-Filter stehen in einer eigenen Zeile unter den Überschriften — alle Überschriften auf einer Linie, alle Filter auf der nächsten, darüber gegebenenfalls die Spaltengruppen. Die „Mehrfachauswahl" ist ein Aufklappfeld mit einem Häkchen je Wert („Alle", der gewählte Wert oder „3 ausgewählt"); ab neun Werten hat es ein Suchfeld.',
      '„Filter voneinander abhängig" (Fach „Ordnung", `options.dependentFilters: true`): Auswahl und Mehrfachauswahl bieten nur Werte an, die es unter den **übrigen** gesetzten Filtern noch gibt — ist „Kategorie = Musik" gewählt, zeigt „Disk" nur noch die Träger mit Musik. Der eigene Filter zählt nicht mit, Gewähltes bleibt in der Liste. Im serverseitigen Betrieb rechnet der Server die Werte; dort wirken nur die Text- und Auswahl-Filter, die er auch beim Blättern anwendet.',
      'Breite Tabellen aufräumen: „Spaltengruppen" (Fach „Ordnung", Schublade „Spalten") fasst Spalten unter einer Überschrift zusammen, die sich per ▾/▸ zu- und aufklappen lässt (`options.columnGroups: [{ "title": "Anschrift", "columns": ["strasse", "ort"], "keep": ["ort"], "collapsed": true }]`). Zugeklappt bleiben die `keep`-Spalten stehen (ohne Angabe die erste); mit „Layout merken" gilt der Zustand je Nutzer.',
      'Knöpfe über **und unter** der Tabelle: Unter „Kopf- und Fuß-Aktionen" wählt jede Aktion ihre Lage (`placement`: `top-right` als Vorgabe, `top-left`, `bottom-left`, `bottom-right`). Die Export-Knöpfe stehen unten rechts; im Fuß teilen sich die Knöpfe die Zeile mit der Paginierung.',
      'Inline-Edit und „Neue Zeile" laufen immer über Aktionen (`options.editing`) — die Tabelle schreibt nie selbst. Das Häkchen „Editierbar" an einer Spalte genügt also nicht: Ohne gewähltes Speicher-Ziel bleibt die Spalte in der laufenden Seite schreibgeschützt. Für den Normalfall genügt dafür die Standard-Aktion „Änderung speichern" — eine eigene Aktion braucht erst, wer mehr tun will als das Feld zu schreiben.',
      'Jedes „Aktion wählen"-Feld bietet oben **Standard-Aktionen** an: fertige Schreibvorgänge auf der Tabelle des Datenmodells, die niemand anlegen muss (löschen, ausgewählte löschen, duplizieren, Änderung speichern, Datensatz anlegen). Sie brauchen eine Tabelle als Ziel: die der `record`-Datenquelle oder — bei einer SQL-Quelle — die unter „Bearbeitung" bei „Schreibt in Tabelle" gewählte. Ohne Ziel erscheint der Knopf in der laufenden Seite nicht.',
      'Bei einer SQL-Quelle mit Zieltabelle bringt „Spalten aus Abfrage lesen" die Bearbeiten-Vorgaben des Datenmodells für jede Spalte mit, die in der Zieltabelle ein gleichnamiges Feld hat; Spalten aus einem Join oder berechnete Werte bleiben ohne Bearbeiten. Ist eine solche Spalte trotzdem als „Editierbar" markiert, nennt der Editor sie — Speichern würde dort scheitern.',
      'Wie eine neue Zeile **erfasst** wird, ist eine eigene Wahl unter „Bearbeitung" → „Erfassung": Fenster (Vorgabe), Entwurfszeile in der Tabelle oder eigene Seite. Alle drei schreiben über dasselbe Ziel — außer der Seiten-Variante, die selbst schreibt.',
      'Soll die Erfassung als Overlay über der Liste erscheinen statt als eigene Seite: ein `dialog`-Element mit eigenen Kind-Elementen anlegen und über eine Kopf-Aktion `emit_event` mit dessen `openEvent` öffnen. Dafür braucht es keinen eigenen Erfassungs-Modus.',
      '**Erfassung von außen öffnen:** `options.editing.addRow.openEvent` nennt ein Ereignis; sendet ein Knopf, eine Regel oder die Hauptaktion des Seitenkopfs es (`emit_event`), öffnet die Tabelle ihre Erfassung wie mit dem eigenen Knopf — Felder der mitgeschickten Nutzlast belegen gleichnamige Anlege-Felder vor. `showButton: false` nimmt den Knopf „Neue Zeile“ dann aus der Leiste der Tabelle: `{ "editing": { "addRow": { "builtin": "record_create", "openEvent": "neuer-auftrag", "showButton": false } } }` und im Seitenkopf `{ "primaryAction": { "label": "Neuer Auftrag", "type": "emit_event", "eventName": "neuer-auftrag" } }`.',
      '**Auswahl ohne Angabe:** Liest ein anderes Element der Seite die gewählte Zeile (`${page.elements.<ref>.value.<feld>}` in einem Formular, einer zweiten Liste oder einer Regel), wählt ein Klick eine Zeile auch ohne `options.selectable` — das Formular daneben zeigt sie. `selectable: ""` (Nein) schaltet das ab; ein eigener Zeilenklick (`onRowClick`) gewinnt.',
      '**Gruppieren nach einer ausgeblendeten Spalte** (`groupBy` auf eine Spalte mit `visible: false`) wirkt: Der Name der Gruppe steht dann in der ersten Spalte.',
      '**Schmale Bildschirme (aktuelle Optik):** Passt die Tabelle nicht in ihren Platz, weichen Spalten in eine aufklappbare Detailzeile, statt dass die Tabelle quer scrollt (`options.responsive` ist Vorgabe, `false` schaltet ab). Trägt keine Spalte eine eigene Einklapp-Priorität (`responsivePriority`), kommt sie aus dem Format: Die erste Spalte bleibt, dann Status-Plaketten, Beträge und Zahlen, Text; Datum, Verweise und Kennungen weichen zuerst. Wer eine Priorität setzt, entscheidet für alle Spalten — dann gilt nur, was gesetzt ist.',
      'Anlegen und Ändern sind je Spalte trennbar („Eingabe erlaubt"): Eine Belegnummer wird beim Anlegen gesetzt und danach nie wieder (`scope: "create"`), ein Bearbeitungsvermerk erst später (`scope: "update"`). Dazu die Vorbelegung beim Anlegen (`defaultValue`, token-fähig — z. B. `${sys.TODAY}`). „Nie – beim Anlegen vorbelegen" (`scope: "preset"`) setzt die Vorbelegung still, ohne Eingabefeld und ohne Änderbarkeit in der Zelle — etwa `${user.USERNAME}` für den Erfasser.',
      'Sobald „Neue Zeile" aktiv ist, **prüft der Editor**, ob damit überhaupt ein Eintrag entstehen kann. Mit der Standard-Aktion „Datensatz anlegen" fragt das Fenster nach jedem Pflichtfeld des Datenmodells, das keine Spalte erfasst, **von selbst**; der Editor nennt diese Felder, damit Sie über Reihenfolge, Beschriftung und Vorbelegung bestimmen können. Eine eigene Aktion bekommt nur, was die Spalten erfassen: Dort sind fehlende Pflichtfelder rot (jedes Anlegen scheitert). Dazu kommen nicht erfasste Schlüssel- und Eindeutigkeits-Felder und feste Vorbelegungen eindeutiger Felder (gelb — der Eintrag entsteht, taugt aber nichts). Die Meldung blockiert nicht; sie steht direkt unter der Einstellung, die sie verursacht, und nennt je Feld die Wege hinaus: „Beim Anlegen erfassen" (legt die Spalte notfalls an), „Vorbelegung setzen" (springt ins Feld der Spalte) und „Im Datenmodell klären" (öffnet den Datenmodell-Editor in einem neuen Fenster, mit den nächsten Schritten zum Befund). „Warum?" erklärt, wo was einzustellen ist.',
      'Ein Pflichtfeld muss **nicht** als Spalte in der Liste stehen: Eine ausgeblendete Spalte mit „Nur beim Anlegen" ist ein reines Erfassungsfeld und erscheint nur im Fenster. In der **Entwurfszeile** geht das nicht — sie hat nur die Zellen der sichtbaren Spalten; fehlt ihr ein Pflichtfeld, öffnet die laufende Tabelle mit der Standard-Aktion stattdessen das Fenster, und der Editor weist darauf hin. Alternativ bekommt das Feld eine Vorbelegung; sie zählt als erfasst, solange die Spalte beim Anlegen erfasst oder still vorbelegt wird — eine Vorbelegung an einer nicht bearbeitbaren Spalte reist nicht mit.',
      'Soll eine Nummer **hochzählen** (Rechnungs-, Auftragsnummer — auch formatiert wie `R-2026-0042`), gehört das ins Datenmodell: „Automatisch vergeben" am Feld. Dann braucht die Tabelle dafür weder Spalte noch Vorbelegung, und die Anlege-Prüfung zählt das Feld als erfasst. Aus dem Befund führt „Im Datenmodell klären" mit diesem Schritt dorthin.',
    ],
    details: [
      {
        title: 'Rezept: Bearbeiten-Flow (Tabelle → Formular)',
        body:
          'Der Standard-Flow „Liste → Datensatz bearbeiten" kombiniert drei Bausteine:\n\n' +
          '1. Zeilen-Aktion `navigate` mit `url: "/${app.APP_SLUG}/bearbeiten?record_key=${row.record_key}"` (Beispiel oben). App-Seiten liegen unter `/<App-Kürzel>/<Seite>` — `${app.APP_SLUG}` setzt das Kürzel ein und bleibt beim Umbenennen der App richtig; `/bearbeiten` allein wäre eine Adresse außerhalb der App. Bleibt es bei derselben Seite, genügt `?record_key=…`.\n' +
          '2. Auf der Zielseite ein `record-form` derselben Tabelle mit `prefillFromParams: true` — es liest `${params.record_key}` und lädt den Datensatz.\n' +
          '3. `reloadRefs` des Formulars nennt den Referenznamen der Tabelle, damit die Liste nach dem Speichern aktualisiert.',
      },
      {
        title: 'Alle Formatter (`columns[].formatter`)',
        body:
          'Jede Spalte formatiert über `{ "type": "<art>", "params": { … } }`. Ohne Formatter zeigt die Zelle den Rohwert — eine Zahl dann mit Punkt statt Komma. **`money` nur für Geld:** Er setzt immer ein Währungszeichen; Stunden, Mengen und Prozente gehören zu `number` bzw. `percent`. Unbekannte Parameter wirken nicht.\n\n' +
          '| Art | Parameter | Beispiel |\n|---|---|---|\n' +
          '| `money` | `currency` (Vorgabe `EUR`), `precision` | `1.240,00 €` |\n' +
          '| `number` | `precision` (Nachkommastellen), `suffix` (Einheit, z. B. `" h"`), `suffixField` (Spalte der Zeile mit der Einheit — „250 m“ neben „120 Stk“; leer: `suffix`) | `{ "precision": 2, "suffix": " h" }` → `6,50 h` |\n' +
          '| `percent` | `precision` (Vorgabe 1), `factor` (`true`: 0,42 → 42 %; `false`: 42 → 42 %) | `{ "factor": false }` → `3,8 %` |\n' +
          '| `datetime` | `dateStyle`, `timeStyle` (`short`/`medium`/`long`), `invalidPlaceholder` | `{ "dateStyle": "medium" }` → `04.11.2026` |\n' +
          '| `relativeTime` | — | `vor 5 Minuten` |\n' +
          '| `duration` | `unit` (`ms` Vorgabe, `s`) | `12394` → `12,4 s` |\n' +
          '| `bytes` | `precision` | `1536` → `1,5 kB` |\n' +
          '| `badge` | `labels` (Wert → Text), `colors` (Wert → `red`/`green`/`yellow`/`blue`/`gray` oder Ton `kritisch`/`warnung`/`gut`/`info`/`neutral`) | Status-Plakette |\n' +
          '| `traffic` | `green`, `yellow`, `red` (je eine Liste von Werten) | Ampelpunkt vor dem Wert |\n' +
          '| `progress` | `min`, `max` (Vorgabe 0/100), `color`, `legend` (`percent`/`value`) | Balken |\n' +
          '| `tickCross` | `allowEmpty` | ✓ / ✗ |\n' +
          '| `link` | `url` oder `urlField`, `labelField`, `target` | Verweis |\n' +
          '| `highlight` | `terms` oder `termsField` | Suchbegriffe markiert |\n' +
          '| `shortId` | `length` (Vorgabe 8) | gekürzte Kennung |\n' +
          '| `star` | `stars` (1–10, Vorgabe 5) | Sterne-Bewertung |\n' +
          '| `image` | `urlPrefix`, `width`, `height` (Vorgabe 40), `alt` | Vorschaubild |\n' +
          '| `color` | — | Farbfeld zum Wert |\n' +
          '| `downloadLink` | `urlTemplate`, `labelTemplate`, `icon`, `target` | Download-Verweis |\n' +
          '| `rownum` | — | laufende Nummer |',
      },
      {
        title: 'Anti-Beispiel: veraltete Spalten-Form',
        body: 'So **nicht** — `header` und `format` existieren nicht (richtig: `title` + `formatter`-Objekt):\n\n```jsonc\n{ "field": "betrag", "header": "Betrag", "format": "currency" }\n```',
      },
    ],
    related: [
      'pivot-table – Kreuztabelle',
      'detail-card – Einzeldatensatz',
      'record-form – Bearbeiten',
      'spreadsheet – frei editierbares Raster',
    ],
  },

  spreadsheet: {
    label: 'Tabellenblatt',
    summary:
      'Ein editierbares Tabellenkalkulations-Raster mit Bereichsauswahl, Excel-Copy/Paste, Fill-Handle, Tastatur-Navigation und mehreren Blättern.',
    overview:
      'Wie ein Mini-Excel im Page-Builder: jede Zelle ist editierbar (Doppelklick oder Tippen), Bereiche werden per Klick+Ziehen oder Umschalt+Pfeil markiert, kopiert/eingefügt wird Excel-kompatibel über die Zwischenablage (TSV), und der Eck-Griff einer Auswahl füllt Werte fort (Fill-Handle). Zellen mit führendem `=` rechnen (`=SUM(A1:B5)`, siehe unten). Zeilen/Spalten lassen sich hinzufügen/löschen, mehrere benannte Tabellenblätter über die Tab-Leiste unten verwalten. Die Startdaten kommen aus der Datenquelle (Reiter „Daten") oder — ohne Quelle — als leeres Raster (`rows` × `cols`). Der aktuelle Stand des aktiven Blatts steht anderen Elementen/Aktionen als Element-Wert zur Verfügung (`${page.elements.<ref>.value}`); optional speichert eine konfigurierte Aktion die Daten serverseitig.',
    examples: [
      {
        title: 'Leeres Erfassungsraster',
        body: '```json\n{ "type": "spreadsheet", "config": { "rows": 30, "cols": 6, "columnHeaders": "letters" } }\n```',
      },
      {
        title: 'Aus Datenquelle befüllt + speichern',
        body: '```json\n{ "type": "spreadsheet", "config": { "saveActionId": 42, "saveDataParam": "spreadsheet_data" } }\n```',
      },
      {
        title: 'Kalkulationsblatt mit Formeln',
        body:
          '```json\n{\n  "type": "spreadsheet",\n  "config": {\n    "columnHeaders": "letters",\n    "sheets": [\n      {\n        "name": "Kalkulation",\n        "rows": [\n' +
          '          { "col1": "Netto", "col2": 100, "col3": "=B1*0.19", "col4": "=B1+C1" },\n' +
          '          { "col1": "Summe", "col2": "=SUM(B1:B1)", "col3": "=SUM(C1:C1)", "col4": "=SUM(D1:D1)" }\n' +
          '        ]\n      }\n    ]\n  }\n}\n```',
      },
    ],
    constraints: [
      'Ohne Datenquelle entsteht ein leeres Raster nach `rows` × `cols`; mit Datenquelle werden die Spalten aus den Daten (oder `columns`) abgeleitet.',
      '**Formeln:** Zellen mit führendem `=` werden ausgewertet (abschaltbar über `enableFormulas`) — Arithmetik, Vergleiche, `&`-Verkettung, Zellbezüge (`B7`) und Bereiche (`A1:B5`); Funktionen: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `ROUND`, `ABS`, `CONCAT`, `IF` (Argument-Trenner `,` oder `;`). Die Zelle zeigt das Ergebnis, die Formel steht im Tooltip; F2/Doppelklick bearbeitet die Formel. Fehlerwerte wie in Excel: `#REF!`, `#DIV/0!`, `#NAME?`, `#VALUE!`, `#CYCLE!`. Blattübergreifende Bezüge gibt es nicht.',
      'Berechnete Zellen stehen anderen Elementen als Token zur Verfügung: `${page.elements.<ref>.cells.B7}` (z. B. für ein KPI-Element, das die Blattsumme zeigt). Element-Wert und Speicher-Aktion liefern immer **berechnete Werte**, nie `=…`-Formeltexte.',
      '**Formate & Stile:** Spaltenformate (Zahl, Währung €, Prozent, Datum — sprachbewusst über die UI-Sprache) und Zell-Stile (fett/kursiv, Ausrichtung, Zellfarbe aus vier Tönen) über die Format-Toolbar (`showFormatToolbar`); Formatierung ist reine Anzeige, gespeichert werden Rohwerte. **Bedingte Formatierung** über `conditionalFormats`-Regeln (erste zutreffende Regel färbt). **Validierung:** `columns[].type` (`number`/`date`/`select`+`options`) markiert unpassende Werte mit roter Wellenlinie — blockiert die Eingabe nie.',
      '**Komfort:** Strg+Z / Strg+Y nimmt Änderungen zurück bzw. wiederholt sie (je Blatt, bis 50 Schritte); Strg+F öffnet Suchen & Ersetzen (case-insensitiv, „Alle ersetzen“ zählt die Treffer); Spaltenbreite am Kopfzeilen-Rand ziehen; `freezeFirstColumn` hält die erste Spalte beim Scrollen sichtbar. Praktische Blattgröße: ein paar tausend Zellen (keine Virtualisierung).',
      '**Import/Export** (`allowImportExport`): „Importieren…" liest CSV, JSON oder Excel (XLSX; erstes Blatt, erste Zeile = Spaltennamen) und **ersetzt das aktive Blatt**; erfordert Bearbeiten-Rechte und das `fileUploads`-Modul. „CSV exportieren" lädt das aktive Blatt herunter (Formelzellen als Ergebnis). Für **XLSX-Export** die Speicher-Aktion mit einem `excel_export`-Step konfigurieren; für **Tabellen-Sync** eine Aktion mit `import_file`/`upsert_record` (CRUD-Rezepte: ADR 0030).',
      '**Kommentare & KI:** Der Kommentar-Knopf hängt eine Anmerkung an die aktuelle Zelle (amber Eck-Indikator, Inhalt im Tooltip; leerer Text entfernt). Mit `enableAiFill` (Standard aus) füllt „Spalte mit KI füllen…“ die aktuelle Spalte über EINEN KI-Aufruf (max. 200 Zeilen, undo-fähig; erfordert konfigurierte KI). Bewusst keine `=AI()`-Formel — Formeln bleiben deterministisch.',
      'Gespeichert wird nur über eine konfigurierte Aktion (`saveActionId`); sie bekommt die Blattdaten als JSON-Array unter `${params.<saveDataParam>}` (Standard `spreadsheet_data`).',
    ],
    tips: [
      'Copy/Paste ist Excel-kompatibel (TSV) — Bereiche lassen sich direkt nach/aus Tabellenkalkulationen übertragen.',
      '`IF` wertet nur den gewählten Zweig aus: `=IF(B1=0;"-";1/B1)` ist sicher gegen `#DIV/0!`.',
      'Ein Zirkelbezug (A1 verweist auf B1, B1 auf A1) ergibt `#CYCLE!` in allen beteiligten Zellen.',
    ],
    related: [
      'table – formatierte Datentabelle mit Inline-Edit',
      'pivot-table – Kreuztabelle',
      'record-form – einzelnen Datensatz bearbeiten',
    ],
  },

  chart: {
    label: 'Diagramm',
    summary: 'Visualisiert Datenreihen als Balken-, Linien-, Torten- oder Ring-Diagramm.',
    overview:
      'Liest je Datenzeile ein Label (`labelColumn`) und einen Wert je Datenreihe ' +
      '(`datasetColumns`, Array aus `{ field, label, color? }`) aus der Datenquelle. ' +
      'Diagrammtyp und Darstellung werden in der Konfiguration gewählt.',
    constraints: [
      'Die Datenquelle liefert **eine Zeile pro Label** (z. B. je Monat) — Aggregation gehört in die Abfrage, nicht ins Element.',
      'Jedes `datasetColumns[].field` muss eine Spalte der Datenquelle sein.',
      '`options.stacked` wirkt nur bei `chartType: "bar"`.',
      '**Farben nicht setzen:** Ohne Angabe nimmt das Diagramm ab Optik-Generation 2 die Akzentfarbe der App für die erste Reihe, einen neutralen Ton für die zweite (Plan neben Ist braucht also keine Farbe) und dazu passende Farben für weitere. Eine gesetzte Farbe (`color` je Reihe, `options.colors`) gewinnt immer, bleibt stehen, wenn sich der Akzent ändert, und der Oberflächen-Linter meldet sie (`design.feinschliff`).',
    ],
    examples: [
      {
        title: 'Umsatz je Monat',
        body: '```json\n{ "type": "chart", "config": { "chartType": "bar", "labelColumn": "monat", "datasetColumns": [ { "field": "umsatz", "label": "Umsatz" } ] } }\n```',
      },
      {
        title: 'Zwei Reihen als Linien — Ist im Akzent, Plan von selbst neutral',
        body: '```json\n{ "type": "chart", "config": { "chartType": "line", "labelColumn": "monat", "datasetColumns": [ { "field": "ist", "label": "Ist" }, { "field": "plan", "label": "Plan" } ] } }\n```',
      },
    ],
    details: [
      {
        title: 'Anti-Beispiel: valueColumn',
        body: 'So **nicht** — es gibt keine `valueColumn`; Reihen werden immer über `datasetColumns` definiert:\n\n```jsonc\n{ "type": "chart", "config": { "chartType": "bar", "labelColumn": "monat", "valueColumn": "umsatz" } }\n```',
      },
    ],
    related: ['sparkline – Mini-Verlauf', 'comparison – Soll/Ist', 'kpi – Einzelwert'],
  },

  computed: {
    label: 'Berechnetes Feld',
    summary: 'Berechnet einen Wert aus anderen Element-Werten der Seite (ohne eigene Abfrage).',
    overview:
      'Wertet `expression` im Browser aus, in der Formelsprache der Plattform (Schreibweise wie im ' +
      'deutschen Excel): Die **Referenznamen** anderer Elemente der Seite sind darin Variablen ' +
      '(z. B. `netto * 1,19`, wenn ein Element den Referenznamen `netto` trägt). Das Ergebnis wird ' +
      'nach `format` formatiert — ohne zusätzlichen DB-Roundtrip, bei jeder Wertänderung sofort ' +
      'aktualisiert. Ein unbekannter Name erscheint als `#NAME?`, ein unlesbarer Ausdruck mit Hinweis.',
    constraints: [
      'Variablen sind Referenznamen — **keine** `${…}`-Token-Syntax im Ausdruck.',
      'Funktionen deutsch oder englisch: `WENN`/`IF`, `UND`/`AND`, `ODER`/`OR`, `NICHT`/`NOT`, `ISTLEER`/`ISBLANK`, `RUNDEN`/`ROUND`, `SUMME`/`SUM`, `MITTELWERT`/`AVERAGE`, `MIN`, `MAX`, `ABS`, `VERKETTEN`/`CONCAT`; Text mit `&` verketten.',
      'Argumente mit `;` trennen; das Komma ist Dezimalzeichen (`1,19` und `1.19` gelten beide).',
      'Ein leeres Feld bleibt leer: `netto * 1,19` zeigt „—“, solange `netto` leer ist. Teilen durch 0 ergibt ebenfalls leer.',
      'Vergleiche mit `=`, `<>`, `<`, `>`, `<=`, `>=`; Text vergleicht ohne Groß/klein.',
    ],
    examples: [
      {
        title: 'Bruttobetrag (Element mit Referenzname `netto`)',
        body: '```json\n{ "type": "computed", "config": { "expression": "netto * 1,19", "format": "currency", "label": "Brutto" } }\n```',
      },
      {
        title: 'Zielerreichung in Prozent',
        body: '```json\n{ "type": "computed", "config": { "expression": "WENN(soll > 0; RUNDEN(ist / soll * 100; 1); 0)", "format": "number", "suffix": " %", "label": "Zielerreichung" } }\n```',
      },
    ],
    details: [
      {
        title: 'Anti-Beispiel: Token-Syntax im Ausdruck',
        body: 'So **nicht** — `${…}`-Tokens werden hier nicht aufgelöst; Referenznamen direkt als Variablen verwenden:\n\n```jsonc\n{ "type": "computed", "config": { "expression": "${row.netto} * 1.19" } }\n```',
      },
      {
        title: 'Anti-Beispiel: Schreibweise anderer Ausdruckssprachen',
        body: 'So **nicht** — `==`, `? :`, `and`/`or` und `,` als Argument-Trenner gibt es nicht; der Ausdruck wird als „nicht lesbar“ gemeldet:\n\n```jsonc\n{ "type": "computed", "config": { "expression": "menge == 0 ? 0 : round(preis * menge, 2)" } }\n```\n\nRichtig: `WENN(menge = 0; 0; RUNDEN(preis * menge; 2))`.',
      },
    ],
    related: ['kpi – Kennzahl aus Daten', 'text – freier Text'],
  },

  container: {
    label: 'Container',
    summary: 'Ein Layout-Element, das andere Elemente gruppiert und gemeinsam anordnet.',
    overview:
      'Bündelt die in `children` gelisteten Elemente (per Element-ID) zu einer optischen Einheit — ' +
      'Anordnung über `layout` (`row`/`column`/`grid` + `gridCols`), Abstand über `gap`, dazu ' +
      'Hintergrund/Rahmen/Innenabstand. Reines Layout, keine eigene Datenquelle.',
    constraints: [
      'Breite der Kinder: `slotSpan` (1–12, Zwölftel) **am Kind**. In `column` stehen Kinder, deren Zwölftel zusammen 12 ergeben, nebeneinander; in `grid` belegt ein Kind denselben Anteil der Spalten (6 von 12 = halb), in `row` dieselbe Grundbreite. Ohne `slotSpan` wie bisher (ADR 0370).',
      '`children` ist ein Array numerischer Element-IDs (im Editor ablesbar) — ohne `children` bleibt der Container leer.',
      'Kind-Elemente nicht zusätzlich im Seiten-Layout platzieren, sonst erscheinen sie doppelt (der Container rendert sie selbst).',
    ],
    examples: [
      {
        title: 'Zweispaltiger Kopfbereich',
        body: '```json\n{ "type": "container", "config": { "layout": "grid", "gridCols": 2, "gap": 16, "children": [12, 13] } }\n```',
      },
    ],
    related: ['tabs – Reiter', 'form – Eingabegruppe', 'detail-card – Datensatzkarte'],
  },

  form: {
    label: 'Formular / Filter',
    summary:
      'Gruppiert Eingabe-Elemente zu einem Filter- oder Eingabeformular mit gemeinsamem „Anwenden".',
    overview:
      'Bündelt Eingaben (Dropdowns, Datumsfelder …) über deren Element-IDs in `children` und wendet ' +
      'sie gemeinsam an: Innerhalb des Formulars lösen Änderungen **kein** sofortiges Neuladen aus ' +
      '(auch bei `autoApply`) — erst der „Anwenden"-Button (`applyLabel`) stößt abhängige Elemente an.',
    constraints: [
      'Breite der Kinder: `slotSpan` (1–12, Zwölftel) **am Kind**. In `column` stehen Kinder, deren Zwölftel zusammen 12 ergeben, nebeneinander; in `grid` belegt ein Kind denselben Anteil der Spalten (6 von 12 = halb), in `row` dieselbe Grundbreite. Ohne `slotSpan` wie bisher (ADR 0370).',
      '`children` ist ein Array numerischer Element-IDs — ohne `children` bleibt das Formular leer.',
      'Die Kind-Eingaben publizieren weiterhin unter ihren eigenen Referenznamen (`${page.elements.<ref>.value}`).',
    ],
    examples: [
      {
        title: 'Filterleiste (Eingaben mit den IDs 12 und 13)',
        body: '```json\n{ "type": "form", "config": { "children": [12, 13], "layout": "row", "applyLabel": "Anwenden", "showReset": true } }\n```',
      },
    ],
    details: [
      {
        title: 'Anti-Beispiel: submitLabel',
        body: 'So **nicht** — der Anwenden-Text heißt `applyLabel` (`submitLabel` gibt es nur beim `record-form`):\n\n```jsonc\n{ "type": "form", "config": { "submitLabel": "Anwenden" } }\n```',
      },
    ],
    related: ['datepicker / dropdown / multiselect – Eingaben', 'record-form – Datensatz-CRUD'],
  },

  gauge: {
    label: 'Tacho',
    summary: 'Zeigt einen Wert als Tacho/Skala zwischen `min` und `max`.',
    overview:
      'Stellt `valueColumn` (Standard `value`) der **ersten** Datenzeile als Zeiger auf einer Skala dar — gut für Auslastung/Zielerreichung. `thresholds` färbt nach Schwellen (höchste Schwelle mit `wert ≥ value` gewinnt).',
    constraints: [
      'Die Datenquelle sollte genau eine Zeile liefern — gelesen wird nur die erste.',
      'Die Skala wächst nicht mit — `min`/`max` passend zum Wertebereich wählen.',
    ],
    examples: [
      {
        title: 'Auslastung mit Ampelzonen',
        body: '```json\n{ "type": "gauge", "config": { "valueColumn": "auslastung", "min": 0, "max": 100, "unit": "%", "label": "Auslastung", "thresholds": [ { "value": 0, "color": "#22c55e" }, { "value": 80, "color": "#ef4444" } ] } }\n```',
      },
    ],
    related: ['progress – Balken', 'kpi – nackte Zahl', 'status – Ampel'],
  },

  progress: {
    label: 'Fortschritt',
    summary: 'Stellt einen Wert als Fortschrittsbalken relativ zu `max` dar.',
    overview:
      'Liest `valueColumn` (Standard `value`) der ersten Datenzeile und zeigt den Anteil an `max`; `showValue` blendet den Zahlenwert ein, `thresholds` färbt den Balken nach Schwellen. **In der aktuellen Optik (Optik-Generation 2):** Der Fortschritt steht auf einer Abschnittskarte („Als Karte zeigen“), der Balken ohne Angabe in der Akzentfarbe der App; `tone` (`neutral`, `gut`, `warnung`, `kritisch`, `info`) oder Schwellen mit `tone` (`[{ "value": 80, "tone": "warnung" }]`) färben ihn in der Farbe des Tons, ein bunter Ton trägt dazu ein Zeichen neben dem Wert. Schwellen mit `color` (Hexwert) sind die ältere Form und wirken weiter.',
    constraints: ['Die Datenquelle sollte genau eine Zeile liefern — gelesen wird nur die erste.'],
    examples: [
      {
        title: 'Projektfortschritt',
        body: '```json\n{ "type": "progress", "config": { "valueColumn": "fertig", "max": 100, "showValue": true, "unit": "%" } }\n```',
      },
      {
        title: 'Budget mit Ton ab 80 %',
        body: '```json\n{ "type": "progress", "config": { "label": "Budget verbraucht", "valueColumn": "verbraucht", "max": 25000, "unit": " €", "thresholds": [{ "value": 20000, "tone": "warnung" }, { "value": 25000, "tone": "kritisch" }] } }\n```',
      },
    ],
    related: ['gauge – Skala', 'kpi – Kennzahl'],
  },

  status: {
    label: 'Status',
    summary: 'Bildet einen Wert über `mappings` auf eine farbige Statusanzeige (Ampel/Badge) ab.',
    overview:
      'Übersetzt den Rohwert aus `valueColumn` (erste Datenzeile) per `mappings` (`[{ value, label, tone }]`) in einen Zustand mit Punkt; ohne Treffer greifen `defaultLabel` und `defaultTone` (bzw. `defaultColor`). **In der aktuellen Optik (Optik-Generation 2)** steht der Zustand auf einer Abschnittskarte („Als Karte zeigen“), und `tone` (`neutral`, `gut`, `warnung`, `kritisch`, `info`) gibt dem Punkt die Farbe des Tons — ein bunter Ton trägt dazu sein Zeichen und einen Vorlese-Text, die Bedeutung hängt nie allein an der Farbe. `color` (Hexwert) ist die ältere Form: Sie wirkt in jeder Optik und gewinnt, wenn kein Ton gesetzt ist.',
    constraints: [
      'Der Vergleich läuft über den exakten Rohwert — Groß-/Kleinschreibung zählt.',
      'Bevorzugt `tone` statt `color` — der Ton folgt hell und dunkel der App; eine Farbe nur als Hexwert (z. B. `#22c55e`).',
    ],
    examples: [
      {
        title: 'Zahlungsstatus',
        body: '```json\n{ "type": "status", "config": { "valueColumn": "status", "mappings": [ { "value": "offen", "label": "Offen", "tone": "warnung" }, { "value": "bezahlt", "label": "Bezahlt", "tone": "gut" } ], "defaultLabel": "Unbekannt" } }\n```',
      },
    ],
    related: ['gauge – Skala', 'table – Statusspalte (badge-Formatter)'],
  },

  link: {
    label: 'Link',
    summary: 'Ein Verweis auf eine interne oder externe Seite.',
    overview:
      'Reiner Verweis ohne Aktions-Logik. `url` ist token-fähig; `target: "_blank"` öffnet im neuen Tab; `variant: "button"` stellt den Link als Schaltfläche dar.',
    constraints: [
      'Nur Navigation — soll etwas ausgeführt werden (Aktion, Event, Neuladen), ist `button` das richtige Element.',
    ],
    examples: [
      {
        title: 'Externe Doku',
        body: '```json\n{ "type": "link", "config": { "label": "Handbuch", "url": "https://docs.example", "target": "_blank" } }\n```',
      },
      {
        title: 'Interne Detailseite als Button',
        body: '```json\n{ "type": "link", "config": { "label": "Zum Kunden", "url": "/${app.APP_SLUG}/kunde?id=${params.id}", "variant": "button" } }\n```',
      },
    ],
    related: ['button – Schaltfläche mit Aktion'],
  },

  'page-header': {
    label: 'Seitenkopf',
    summary:
      'Der Kopf einer Seite: Titel, ein Satz Zweck und bis zu zwei Knöpfe rechts — die Hauptaktion hervorgehoben, eine zweite zurückhaltend.',
    overview:
      'Steht oben auf der Seite und sagt, wo man ist und was hier zu tun ist. `title` ist die Überschrift (leer: der Name der Seite, wie im Menü), `description` ein Satz Zweck darunter. ' +
      '`primaryAction` ist der Knopf in der Akzentfarbe der App, `secondaryAction` ein zurückhaltender daneben; jede Aktion öffnet eine Seite (`navigate` mit `url`), sendet ein Ereignis (`emit_event` mit `eventName` — ein Dialog mit diesem Öffnen-Ereignis geht auf) oder führt einen Ablauf aus (`run_action` mit `actionId`, danach optional `reloadRefs`). ' +
      'Die Höhe kommt aus dem Inhalt, nicht aus Rasterzeilen: Das Raster misst die Zeile des Kopfs zur Laufzeit, es bleibt kein Leerraum darunter und nichts wird abgeschnitten. Titel und Lage sind dieselben wie beim Seitentitel, den die Plattform in der aktuellen Optik über eine Seite ohne Kopf setzt — steht ein Seitenkopf oben, setzt sie keinen.',
    constraints: [
      'Ein Seitenkopf gehört an den Anfang der Seite: `layout_page` setzt ihn immer in den Abschnitt `page-header` ganz oben, auch wenn er in einem anderen Abschnitt genannt oder vergessen wurde. Als Kopf zählt er nur, wenn er oben links steht und keine Sichtbarkeitsregel trägt — sonst setzt die Plattform zusätzlich den Seitentitel.',
      'Ein Knopf erscheint nur mit `label`. Fehlt sein Ziel (`url`, `eventName` bzw. `actionId`), steht er gesperrt da.',
      'Soll der Seitenkopf neue Einträge einer Tabelle derselben Seite anlegen, sendet er per `emit_event` deren Öffnen-Ereignis (`options.editing.addRow.openEvent` der Tabelle) — die Erfassung öffnet wie mit dem Knopf „Neue Zeile“, und der kann an der Tabelle weg (`showButton: false`). Sonst öffnet er per `emit_event` einen Dialog mit einem Formular (Öffnen-Ereignis des Dialogs) oder führt per `navigate` zu einer Erfassungsseite.',
      'Am Tablet brechen die Knöpfe unter den Titel um, statt ihn zu überdecken; sie sind dort mindestens 44 px hoch.',
    ],
    examples: [
      {
        title: 'Startseite mit Haupt- und Zweitaktion',
        body: '```json\n{ "type": "page-header", "config": { "title": "Wochenstart", "description": "Ihre Projekte, die Fristen der nächsten 14 Tage und was liegen geblieben ist.", "primaryAction": { "label": "Zeit erfassen", "type": "navigate", "url": "/${app.APP_SLUG}/zeiterfassung" }, "secondaryAction": { "label": "Termin anlegen", "type": "emit_event", "eventName": "termin_neu" } } }\n```',
      },
      {
        title: 'Nur Zweck — der Titel kommt aus dem Seitennamen',
        body: '```json\n{ "type": "page-header", "config": { "description": "Artikel mit Einkaufs- und Verkaufspreis und Lagerbestand." } }\n```',
      },
    ],
    tips: [
      'Eine benannte Hauptaktion je Seite genügt; die zweite Aktion ist für Seltenes (Import, Export, Bericht).',
      'Den Zweck als einen Satz schreiben, der sagt, wofür die Seite da ist — nicht, was man auf ihr sieht.',
      'Ein Text-Element mit Überschrift oben bleibt ebenfalls ein Kopf. Der Seitenkopf bringt dazu die Knöpfe rechts, das gemeinsame Maß mit dem Seitentitel und die Höhe aus dem Inhalt.',
    ],
    related: [
      'text – Text oder Markdown, mit Überschrift am Anfang ebenfalls ein Kopf',
      'button – einzelner Knopf mit Aktion',
      'dialog – öffnet sich auf ein Ereignis des Seitenkopfs',
    ],
  },

  html: {
    label: 'HTML',
    summary: 'Rendert einen HTML-Block — bereinigt mit DOMPurify (XSS-sicher).',
    overview:
      'Rendert token-aufgelöstes HTML, das vor der Anzeige mit **DOMPurify bereinigt** wird — Skripte/Event-Handler werden entfernt. Damit ist es auch für Inhalte mit Datenanteilen geeignet; anders als der `html`-Modus des `text`-Elements setzt es Token-Werte **als HTML** ein.',
    constraints: [
      'DOMPurify entfernt `<script>`, `on*`-Handler & Co. — interaktives Markup funktioniert hier bewusst nicht; dafür `iframe` (sandboxed) verwenden.',
    ],
    examples: [
      {
        title: 'Eigenes Markup',
        body: '```json\n{ "type": "html", "config": { "content": "<b>Hinweis:</b> ${vars.text}" } }\n```',
      },
    ],
    related: [
      'text – Text/Markdown (html-Modus dort unbereinigt)',
      'markdown – Markdown',
      'iframe – externe Einbettung',
    ],
  },

  iframe: {
    label: 'Einbettung',
    summary: 'Bettet eine externe Seite per sandboxed iframe ein.',
    overview:
      'Zeigt eine externe URL im Rahmen (Sandbox: standardmäßig ohne Skripte/Formulare/Popups; einzeln über `allowScripts`/`allowForms`/`allowPopups`/`allowSameOrigin` freischaltbar). `allowedDomains` begrenzt die erlaubten Ziele.',
    constraints: [
      'Die Ziel-Seite muss Einbettung erlauben (X-Frame-Options/CSP) — sonst bleibt der Rahmen leer.',
      '`allowScripts` + `allowSameOrigin` zusammen sind nicht möglich (Sandbox-Escape-Schutz): sind beide gesetzt, gewinnen Skripte und Same-Origin wird ignoriert.',
      'Leeres `allowedDomains` erlaubt alle http(s)-URLs — für produktive Apps eine Domain-Liste setzen.',
    ],
    examples: [
      {
        title: 'Externes Dashboard',
        body: '```json\n{ "type": "iframe", "config": { "url": "https://status.example", "heightPx": 600, "allowedDomains": ["status.example"] } }\n```',
      },
    ],
    related: ['html – eigenes Markup', 'pdf-preview – PDF einbetten'],
  },

  'sql-editor': {
    label: 'SQL-Editor',
    summary:
      'Eine read-only SQL-Konsole, die eine Abfrage ausführt und das Ergebnis als Tabelle zeigt.',
    overview:
      'Erlaubt Power-Usern, zur Laufzeit eine SELECT-Abfrage einzugeben und auszuführen — read-only, serverseitig erzwungen. `query` belegt das Start-SQL vor, `connectorId` wechselt auf eine externe Datenbank (leer = lokale DB), `dialect` steuert Highlighting/Generierung.',
    constraints: [
      'Nur SELECT/WITH — Schreib-Statements weist der Server ab; `resultLimit` kappt bei maximal 1000 Zeilen.',
      'Das Start-SQL-Feld heißt `query` (nicht `defaultQuery`).',
    ],
    examples: [
      {
        title: 'Ad-hoc-Auswertung',
        body: '```json\n{ "type": "sql-editor", "config": { "query": "SELECT * FROM rechnungen LIMIT 50", "autoRun": true } }\n```',
      },
    ],
    related: ['sql-builder – grafische Abfrage', 'table – feste Abfrage'],
  },

  'sql-builder': {
    label: 'SQL-Builder',
    summary: 'Stellt eine Abfrage grafisch zusammen (Tabellen/Spalten/Filter) statt per Hand-SQL.',
    overview:
      'Niedrigschwellige Alternative zum SQL-Editor: Tabellen, Joins, Spalten und Filter werden per Klick gewählt (`model` hält das visuelle Abfrage-Modell, entsteht üblicherweise zur Laufzeit); das generierte SQL läuft read-only wie beim SQL-Editor.',
    constraints: [
      '`model` von Hand zu schreiben ist nicht vorgesehen — das Element leer platzieren, die Nutzer bauen die Abfrage im UI.',
    ],
    examples: [
      { title: 'Grafische Abfrage', body: '```json\n{ "type": "sql-builder", "config": {} }\n```' },
    ],
    related: ['sql-editor – freies SQL', 'table – feste Abfrage'],
  },

  markdown: {
    label: 'Markdown',
    summary: 'Rendert Markdown-Text — aus der Konfiguration oder aus einer Datenspalte.',
    overview:
      'Dedizierter Markdown-Block. Der Inhalt kommt aus `content` (token-fähig) oder, wenn `sourceColumn` gesetzt ist, aus dieser Spalte der **ersten** Datenzeile — z. B. für in Records gespeicherte Texte.',
    constraints: [
      'Ist `sourceColumn` gesetzt, hat es Vorrang; ohne Treffer bleibt der Block leer.',
    ],
    examples: [
      {
        title: 'Hinweistext',
        body: '```json\n{ "type": "markdown", "config": { "content": "## Hinweis\\nBitte Felder vollständig ausfüllen." } }\n```',
      },
      {
        title: 'Text aus einem Record',
        body: 'Datenquelle liefert die Spalte `beschreibung`:\n\n```json\n{ "type": "markdown", "config": { "sourceColumn": "beschreibung" } }\n```',
      },
    ],
    related: ['text – Text mit Markdown-Modus', 'html – HTML-Block'],
  },

  image: {
    label: 'Bild',
    summary: 'Zeigt ein Bild aus einer URL oder Datenspalte.',
    overview:
      'Bettet ein Bild ein; die Quelle (`src`) ist token-fähig oder kommt via `sourceColumn` aus der ersten Datenzeile. `fit` steuert die Skalierung (`contain`/`cover`/`fill`/`none`), `link` macht das Bild klickbar.',
    examples: [
      {
        title: 'Logo',
        body: '```json\n{ "type": "image", "config": { "src": "${app.LOGO_URL}" } }\n```',
      },
      {
        title: 'Produktbild aus den Daten, verlinkt',
        body: '```json\n{ "type": "image", "config": { "sourceColumn": "bild_url", "fit": "cover", "rounded": true, "link": "/produkt?id=${params.id}" } }\n```',
      },
    ],
    related: ['pdf-preview – PDF', 'iframe – externe Seite'],
  },

  json: {
    label: 'JSON',
    summary: 'Zeigt Daten als formatierten, aufklappbaren JSON-Baum.',
    overview:
      'Diagnose-/Detail-Element: stellt die Datenquelle strukturiert dar — `source: "rows"` zeigt alle Zeilen als Array, `source: "first-row"` nur die erste Zeile als Objekt. Nützlich beim Bauen/Debuggen von Datenquellen.\n\n**Action-Ergebnis anzeigen (`valueRef`):** Statt der eigenen Datenquelle zeigt das Element den live registrierten Wert eines Element-Refs. So wird es zur **Ergebnis-Fläche für Row-Actions**: eine `run_action`-Row-Action mit `resultMappings: { "<resultKey>": "<ref>" }` routet das Ergebnis eines `http_request`-Steps (Envelope `{status, ok, body}`) hierher; das `json`-Element mit `valueRef: "<ref>"` zeigt es. Vor dem ersten Lauf erscheint „Noch kein Ergebnis.". Mit `valuePath` lässt sich vor der Anzeige in den Wert eintauchen (z. B. `body.security_findings`).',
    examples: [
      { title: 'Rohdaten ansehen', body: '```json\n{ "type": "json", "config": {} }\n```' },
      {
        title: 'Einzelner Datensatz, eingeklappt',
        body: '```json\n{ "type": "json", "config": { "source": "first-row", "collapsed": true } }\n```',
      },
      {
        title: 'Ergebnis einer Row-Action anzeigen',
        body: '```json\n{ "type": "json", "config": { "valueRef": "mcp_result_view" } }\n```',
      },
      {
        title: 'Teilstruktur eines Ergebnisses (valuePath)',
        body: '```json\n{ "type": "json", "config": { "valueRef": "plugin_scan_result", "valuePath": "body.security_findings" } }\n```',
      },
    ],
    related: ['detail-card – formatierte Einzelansicht', 'table – tabellarisch'],
  },

  diff: {
    label: 'Diff',
    summary:
      'Zeigt einen Zeilen-Diff (unified) zweier Werte — hinzugefügte/entfernte Zeilen farbig.',
    overview:
      'Vergleicht zwei Werte und zeigt sie als unified Diff (grün = hinzugefügt, rot = entfernt) mit `+N −M`-Badge. Jede Seite kommt entweder aus einem **Element-Ref** (`beforeRef`/`afterRef`, reaktiv wie beim `json`-`valueRef` — z. B. ein Action-Ergebnis über `resultMappings`) oder aus einem **Token-Text** (`before`/`after`). Objekte werden als pretty-JSON verglichen. Read-only, kein externes Diff-Paket (pure LCS).',
    constraints: [
      'Pro Seite gilt entweder `…Field` (Spalte der **eigenen** Datenquelle, erste Zeile), `…Ref` (Wert eines Elements) **oder** der direkte Text — in dieser Rangfolge.',
      'Mit `beforeField`/`afterField` vergleicht das Element zwei Felder einer Antwort, etwa eine frühere Fassung einer Notiz (`body_md`) mit der aktuellen (`current_body_md`).',
      'Mit `beforePath`/`afterPath` lässt sich vor dem Vergleich in den Ref-Wert eintauchen (z. B. `body.snapshot`, um einen http_request-Envelope zu strippen).',
      'Der Diff ist zeilenbasiert; sehr große Werte (viele tausend Zeilen) sind bewusst nicht virtualisiert.',
    ],
    examples: [
      {
        title: 'Zwei Eingaben vergleichen',
        body: '```json\n{ "type": "diff", "config": { "title": "A ↔ B", "beforeRef": "cfg_a", "afterRef": "cfg_b" } }\n```',
      },
      {
        title: 'Fester Text gegen ein Action-Ergebnis',
        body: '```json\n{ "type": "diff", "config": { "before": "${app.baseline}", "afterRef": "run_result" } }\n```',
      },
      {
        title: 'Diff vor Restore (zwei Versions-Snapshots)',
        body: '```json\n{ "type": "diff", "config": { "title": "Aktuell ↔ Version", "beforeRef": "snap_current", "beforePath": "body.snapshot", "afterRef": "snap_version", "afterPath": "body.snapshot" } }\n```',
      },
    ],
    related: ['json – Wert/Datenquelle als JSON', 'json-field – editierbares JSON-Feld'],
  },

  'property-grid': {
    label: 'Property-Grid',
    summary: 'Typisierter Key/Wert-Editor — je Zeile das zum value_type passende Feld.',
    overview:
      'Rendert die Zeilen der Datenquelle als Editor: pro Zeile das zum Typ passende Feld — `bool`→Checkbox, `int`/`float`→Zahl, `json`→JSON-Editor (mit Validierung), sonst Text. „Speichern" fährt je Zeile die `saveActionId` mit `{ key, value }` — der Wert als **String** (die string-basierte Settings-API parst nach `value_type`). Feldnamen (`keyField`/`valueField`/`typeField`/`labelField`/`descField`) sind konfigurierbar.',
    constraints: [
      'Die `saveActionId` läuft je Zeile mit `${params.key}` + `${params.value}` (z. B. `PUT /settings/{key}` mit `{value}`).',
      'Der Wert wird immer als String gesendet; das Ziel parst nach Typ. `json`-Zeilen werden vor dem Speichern validiert.',
    ],
    examples: [
      {
        title: 'Einstellungen typisiert bearbeiten',
        body: '```json\n{ "type": "property-grid", "config": { "title": "Einstellungen", "saveActionId": 42, "reloadRefs": "settings_grid" } }\n```',
      },
    ],
    related: ['table – tabellarisch (Inline-Edit)', 'json-field – editierbares JSON-Feld'],
  },

  wizard: {
    label: 'Wizard',
    summary:
      'Geführtes Mehrschritt-Layout (Stepper) — Schritte aus Kind-Elementen mit Weiter/Zurück.',
    overview:
      'Ein Stepper-Container: jeder Schritt hält eine Liste von Kind-Element-IDs (wie `tabs`/`container`); gezeigt wird nur der aktive Schritt, oben ein nummerierter Fortschritt. Reiner **Navigations**-Container — die Eingabe-Elemente publizieren wie üblich nach `page.elements`, der letzte Schritt enthält das Submit-Element (Button/`record-form`), das sie liest. Für geführtes Anlegen komplexer Ressourcen (z. B. Setup-Rezepte).',
    constraints: [
      'Nebeneinander: `slotSpan` (1–12, Zwölftel der Fachbreite) **am Kind** setzen, z. B. ISBN 8 + Knopf 4, Autor 6 + Verlag 4 + Jahr 2. Ohne `slotSpan` steht jedes Kind voll breit in seiner Zeile; in einem schmalen Fach rücken die Kinder von selbst untereinander (ADR 0370).',
      'Kein eigener Submit — das Absende-Element (Button/record-form) liegt im letzten Schritt.',
      '`children` sind Element-IDs (wie beim `tabs`/`container`); nur der aktive Schritt mountet.',
    ],
    examples: [
      {
        title: 'Zwei-Schritt-Wizard',
        body: '```json\n{ "type": "wizard", "config": { "title": "Anlegen", "steps": [ { "label": "Identität", "children": [3, 4] }, { "label": "Abschluss", "children": [5] } ] } }\n```',
      },
    ],
    related: ['tabs – Reiter-Layout', 'container – Element-Gruppe', 'record-form – Formular'],
  },

  graph: {
    label: 'Graph',
    summary: 'Zeichnet einen Knoten-/Kanten-Graphen (Force-Directed) als SVG.',
    overview:
      'Visualisiert ein Netz aus Knoten und Kanten mit einem puren Force-Directed-Layout (kein externes Paket). Die Daten kommen als **eine** Datenzeile `{ nodes, edges }` aus der Datenquelle — z. B. Cores `/notes/graph` (Notizen = Knoten, aufgelöste `[[Wikilinks]]` = Kanten). Feldnamen (`nodesField`/`edgesField`/`idField`/`labelField`/`fromField`/`toField`) sind konfigurierbar. Read-only.',
    constraints: [
      'Die Datenquelle liefert **ein** Objekt (erste Zeile) mit den Knoten-/Kanten-Arrays — kein Zeilen-Array.',
      'Kanten auf unbekannte Knoten werden verworfen; das Layout ist deterministisch (Kreis-Seed + Abkühlung).',
      'Große Netze: Ab 250 Knoten nähert das Layout die Abstoßung an (Barnes-Hut), ab 300 rechnet es in einem Web Worker — die Seite bleibt bedienbar, bis das Bild steht („Ordne … Punkte an“). Gemessen: 2 500 Knoten im Netz in rund 3,5 s.',
      'Beschriftet wird, was Platz hat — bevorzugt die Knoten mit den meisten Verbindungen; hineinzoomen zeigt mehr Namen, Überfahren zeigt die Nachbarn mit Namen, Suchtreffer tragen ihren Namen immer.',
      'Ordnen: `groupField` färbt nach einem Feld des Knotens (bei Pfaden zählt nur die oberste Ebene, mehr über `groupDepth`); die Knöpfe über dem Netz blenden eine Gruppe aus. `tagsField` gibt eine Schlagwort-Auswahl, die Suche hebt passende Titel hervor. `missingField` zeichnet Knoten hohl, die es noch nicht gibt (sie öffnen nichts), `directed` zeichnet Pfeile. Im Kopf steht, welcher Anteil der Knoten verbunden ist.',
    ],
    examples: [
      {
        title: 'Notiz-Graph (Standardfelder)',
        body: '```json\n{ "type": "graph", "config": { "title": "Notiz-Graph" } }\n```',
      },
      {
        title: 'Eigene Feldnamen',
        body: '```json\n{ "type": "graph", "config": { "nodesField": "items", "labelField": "name", "fromField": "src", "toField": "dst" } }\n```',
      },
      {
        title: 'Wissensnetz zum Ordnen (Abschnitte, Schlagworte, fehlende Seiten, Pfeile)',
        body: 'Mit der Quelle `/api/v1/notes/graph?collection=${app.COLLECTION}&unresolved=true`:\n\n```json\n{ "type": "graph", "config": { "title": "Wissensnetz", "groupField": "folder", "tagsField": "tags", "missingField": "missing", "directed": true, "itemUrl": "/${app.APP_SLUG}/notizen?note_id=${row.id}" } }\n```',
      },
    ],
    related: ['table – tabellarisch', 'json – Rohdaten ansehen'],
  },

  tabs: {
    label: 'Reiter',
    summary: 'Ein Layout mit mehreren Reitern, die je eine Gruppe von Elementen enthalten.',
    overview:
      'Organisiert viel Inhalt platzsparend in umschaltbaren Reitern. Reines Layout: je Reiter `{ label, children }` mit den Element-IDs der zugeordneten Inhalte. Je Reiter optional `key` (Kennung in der Adresse) und `count` (Zähler neben der Beschriftung). Mit `urlKey` ist der gewählte Reiter **von außen wählbar**: Er steht im Anker der Adresse (`#reiter=maengel`) — ein Verweis oder Knopf mit diesem Ziel wählt ihn auf derselben Seite, ein Verweis `/app/seite#reiter=maengel` öffnet die Seite mit ihm, Neuladen behält ihn. In der aktuellen Optik (Optik-Generation 2) wird der Reiter auf einer scrollenden Seite so hoch wie sein gezeigter Inhalt, die Leiste scrollt am Tablet quer statt umzubrechen und ist per Pfeiltasten bedienbar.',
    constraints: [
      'Nebeneinander: `slotSpan` (1–12, Zwölftel der Fachbreite) **am Kind** setzen, z. B. ISBN 8 + Knopf 4, Autor 6 + Verlag 4 + Jahr 2. Ohne `slotSpan` steht jedes Kind voll breit in seiner Zeile; in einem schmalen Fach rücken die Kinder von selbst untereinander (ADR 0370).',
      '`children` je Reiter ist ein Array numerischer Element-IDs — wie beim `container` die Kinder nicht zusätzlich im Seiten-Layout platzieren.',
      '`count: true` zählt die Zeilen des **ersten** Kindes mit Datenquelle — dieselben Zeilen, die es zeigt, bevor jemand darin filtert; ein Text wie `${page.elements.kennzahlen.value.offen}` zeigt einen Wert aus der Seite. Der Zähler zeigt auch 0 und erscheint nur in der aktuellen Optik (Optik-Generation 2). Ein nicht geöffneter Reiter lädt für ihn nichts nach: Die Seite bringt die Daten aller Reiter schon beim Laden mit. `countTone` (`kritisch`, `warnung`, `gut`, `info`) färbt den Zähler in den Tönen der Kacheln, solange er mehr als 0 zeigt — „0“ bleibt neutral.',
      'Von außen wählen: `urlKey` am Reiter-Element setzen (Buchstaben, Ziffern, `-`, `_`), dann zeigt ein `link` mit `url: "#reiter=maengel"`, ein `button` mit `action: { type: "navigate", url: "#reiter=maengel" }` oder eine UI-Regel `navigate` mit `params.url: "#reiter=maengel"` auf den Reiter mit `key: "maengel"`. Ohne `key` gilt die Position ab 1 (`#reiter=2`). Ein unbekannter Wert lässt den Reiter stehen. Wirkt in jeder Optik-Generation.',
    ],
    examples: [
      {
        title: 'Übersicht/Detail',
        body: '```json\n{ "type": "tabs", "config": { "tabs": [ { "label": "Übersicht", "children": [12, 13] }, { "label": "Detail", "children": [14] } ] } }\n```',
      },
      {
        title: 'Liegengebliebenes mit Zählern, von außen wählbar',
        body: 'Ein Verweis `{ "type": "link", "config": { "label": "Mängel ansehen", "url": "#reiter=maengel" } }` auf derselben Seite öffnet den zweiten Reiter.\n\n```json\n{ "type": "tabs", "config": { "urlKey": "reiter", "tabs": [ { "label": "Fristen", "key": "fristen", "count": true, "children": [21] }, { "label": "Überfällige Mängel", "key": "maengel", "count": true, "countTone": "kritisch", "children": [22] }, { "label": "Offene Rechnungen", "key": "rechnungen", "count": "${page.elements.kennzahlen.value.rechnungen_anzahl}", "countTone": "warnung", "children": [23] } ] } }\n```',
      },
    ],
    related: ['container – Gruppierung', 'detail-card – Datensatzkarte', 'link – Verweis'],
  },

  'detail-card': {
    label: 'Detail-Karte',
    summary: 'Stellt einen einzelnen Datensatz als beschriftete Feldliste dar.',
    overview:
      'Zeigt eine Datenzeile (`rowIndex`, Standard 0) als Feld-Wert-Karte. `fields` wählt und beschriftet die Felder (`[{ column, label }]`); leer = alle Spalten der Zeile.',
    constraints: [
      'Der Feld-Schlüssel je Eintrag heißt `column` (nicht `field`).',
      'Typischer Detail-Flow: Datenquelle filtert über `${params.…}` auf genau einen Datensatz.',
    ],
    examples: [
      {
        title: 'Kundendetails',
        body: '```json\n{ "type": "detail-card", "config": { "title": "Kunde", "fields": [ { "column": "name", "label": "Name" }, { "column": "email", "label": "E-Mail" } ] } }\n```',
      },
    ],
    related: ['table – Liste', 'record-form – Bearbeiten', 'json – Rohansicht'],
  },

  'date-range': {
    label: 'Datumsbereich',
    summary: 'Ein Von/Bis-Datumsfilter, der beide Grenzen über den Referenznamen publiziert.',
    overview:
      'Wählt einen Zeitraum und publiziert ihn unter dem **Referenznamen** — Konsum als ' +
      '`${page.elements.<ref>.from}` und `${page.elements.<ref>.to}`. `defaultFrom`/`defaultTo` sind token-fähig (`${sys.TODAY}`); mit `autoApply` (Standard) wirken Änderungen sofort.',
    constraints: [
      'Konsumiert wird über `.from`/`.to` (nicht `.value`); ohne Referenznamen ist der Zeitraum unerreichbar.',
      '`defaultFrom`/`defaultTo` wirken schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihnen. Sind beide leer, warten sie, bis ein Zeitraum gewählt ist.',
    ],
    examples: [
      {
        title: 'Zeitraumfilter (Referenzname `zeitraum`)',
        body: '```json\n{ "type": "date-range", "config": { "label": "Zeitraum", "defaultFrom": "${sys.TODAY}", "defaultTo": "${sys.TODAY}" } }\n```\n\nSQL-Datenquelle: `WHERE datum BETWEEN ${page.elements.zeitraum.from} AND ${page.elements.zeitraum.to}`.',
      },
    ],
    related: ['datepicker – Einzeldatum', 'form – Filtergruppe'],
  },

  'file-upload': {
    label: 'Datei-Upload',
    summary: 'Lädt eine Datei hoch und stellt sie als Ressource/Wert für Aktionen bereit.',
    overview:
      'Nimmt eine Datei entgegen (Größenlimit via `maxSizeMb`, Typen via `accept`). `storage` entscheidet den publizierten Wert: `"server"` legt die Datei dauerhaft als App-Ressource ab (`${page.elements.<ref>.value}` = Ressourcen-URL, `…meta.id` = Ressourcen-ID); `"inline"` (Standard) hält sie nur im Browser (`value` = Dateiname, Base64 unter `…meta.dataUrl`).',
    constraints: [
      'Für dauerhafte Anhänge und die OCR-/Vision-Kette `storage: "server"` verwenden — nur dann existiert eine Ressource.',
      'Die Weiterverarbeitung übernimmt eine Aktion (`import_file`/`load_resource`/`ocr_extract`) — das Element verarbeitet selbst nichts.',
    ],
    examples: [
      {
        title: 'Beleg hochladen (dauerhaft)',
        body: '```json\n{ "type": "file-upload", "config": { "label": "Beleg", "storage": "server", "accept": ".pdf,image/*", "maxSizeMb": 10 } }\n```',
      },
    ],
    related: ['record-form – Formular mit Datei', 'image – Bildanzeige'],
  },

  'transfer-list': {
    label: 'Übertragungsliste',
    summary: 'Zwei Listen zum Hin- und Herschieben von Elementen (Auswahl großer Mengen).',
    overview:
      'Für umfangreiche Mehrfachauswahlen: links die verfügbaren, rechts die gewählten Einträge. Die gewählten Werte werden als Liste unter dem **Referenznamen** publiziert (`${page.elements.<ref>.value}`). Optionen statisch (`staticData`) oder aus der Datenquelle (Spalten `value`/`label`).',
    constraints: [
      '`defaultSelected` ist ein Array von Werten und muss zu den Options-`value`s passen.',
      'Eine nicht leere Vorauswahl wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihr.',
    ],
    examples: [
      {
        title: 'Empfänger wählen',
        body: '```json\n{ "type": "transfer-list", "config": { "label": "Empfänger", "staticData": [ { "value": "a@b.c", "label": "Anna" }, { "value": "b@b.c", "label": "Ben" } ], "defaultSelected": ["a@b.c"] } }\n```',
      },
    ],
    related: ['multiselect – kompakte Mehrfachauswahl'],
  },

  'record-form': {
    label: 'Datensatz-Formular',
    summary: 'Legt App-Datensätze an oder bearbeitet sie (Record-Store-CRUD).',
    overview:
      'Das CRUD-Formular für den App-Record-Store. Die Felder kommen aus dem Datenmodell der Tabelle ' +
      '(oder dem `fields`-Override). **Bearbeiten statt Anlegen:** Liefert die `record`-Datenquelle ' +
      'des Elements einen Datensatz (erste Zeile mit `record_key`), wird er vorbefüllt und beim ' +
      'Absenden aktualisiert — sonst legt das Formular neu an.',
    constraints: [
      '`collection` ist der Normalfall; alternativ läuft das Absenden ohne Tabelle über `submitActionId` (Feldwerte + Seiten-Params als Aktions-Params).',
      'Der Bearbeiten-Modus hängt an der Datenquelle (Reiter „Daten"), nicht an einem Config-Feld — z. B. `{ "type": "record", "collection": "kontakte", "filters": { "record_key": "${params.record_key}" } }`.',
      '`prefillFromParams` befüllt nur die Feld-**Werte** aus dem URL-Query — ohne Datenquelle bleibt es beim Anlegen.',
      'Im **Dialog** gilt dasselbe: Die Datenquelle wird schon beim Seiten-Load aufgelöst (ein Dialog mit `openIfParam: "record_key"` öffnet mit dem Datensatz), und mit `prefillFromDialog` bearbeitet das Formular die angeklickte Zeile — ihr `record_key` reist mit (ADR 0272).',
      'Felder mit **automatischem Wert** (Datenmodell: „Automatisch vergeben", z. B. eine fortlaufende Rechnungsnummer) erscheinen beim Anlegen nicht — die Datenbank vergibt den Wert; beim Bearbeiten stehen sie wie jedes Feld da.',
      'Vorgaben beim Anlegen (`fields[].defaultValue`) rechnen mit Datum und kennen die angemeldete Person: `"${sys.TODAY+14}"` = in 14 Tagen, `"${user.RECORD}"` = der eigene Datensatz in der Personen-Tabelle der App (App-Einstellung „Personen der App“ bzw. `set_app_persons`). Nie ein unsichtbares Element als Wertehalter bauen. Ein Element mit Datenquelle meldet **Zeilen**: `${page.elements.x.value}` ist die ganze erste Zeile, eine Spalte ist `${page.elements.x.value.<spalte>}` (ADR 0393, 0395).',
      '**Aufbau (ADR 0485):** Ohne `layout` stehen in der aktuellen Optik (Optik-Generation 2) kurze Felder von selbst zu zweit, sobald das Formular breit genug ist — gemessen am Formular, nicht am Bildschirm; Textbereich, JSON, Mehrfachauswahl, Notiz/Adresse/Bezeichnung und Beschriftungen über 28 Zeichen nehmen die ganze Zeile (`fields[].fullWidth` entscheidet ausdrücklich). `layout: "auto"` schaltet das in jeder Optik ein, `"column"` hält eine Spalte, `"grid"` mit `gridCols` ein festes Raster, das bleibt, wie es gebaut ist (dort gilt nur `fullWidth`). Die Tab-Taste folgt der Lesereihenfolge.',
      '**Zwischenüberschriften:** `groups: [{ "field": "strasse", "title": "Anschrift" }]` setzt die Überschrift vor das genannte Feld — auch bei Feldern aus dem Datenmodell. Ab etwa acht Feldern gliedern zwei oder drei Gruppen das Formular.',
      '**Einheit im Feld:** Ein Zahlenfeld zeigt seine Einheit rechts im Feld, nicht in der Beschriftung — aus `unit` im Datenmodell oder aus € bzw. % in der Beschriftung („Netto (EUR)“ → Feld „Netto“ mit „€“), in der aktuellen Optik. `fields[].suffix` setzt sie ausdrücklich (in jeder Optik). Andere Klammern („Stunden (Soll)“) bleiben Beschriftung — eine Einheit wie m² oder °C gehört als `unit` ins Datenmodell.',
      '**Speichern-Leiste:** In der aktuellen Optik steht „Speichern“ in einer Leiste am unteren Rand des Formulars: Auf einer scrollenden Seite haftet sie am unteren Bildschirmrand, solange das Formular im Bild ist; im Dialog am unteren Rand des Dialogs. Fehlermeldungen stehen in der Leiste, fehlende Pflichtfelder sind rot gerahmt.',
      '**Feldliste verkürzt:** Ein Eintrag in `fields` nennt nur, was vom Datenmodell abweichen soll — `["kunde", "datum"]` genügt, ebenso `{ "name": "datum", "label": "Liefertag" }`. Typ, Beschriftung, Auswahlwerte und das Ziel einer Beziehung kommen aus dem Datenmodell. Beim Anlegen ergänzt das Formular Pflichtfelder, die in der Liste fehlen, am Ende: Ohne sie lehnte der Server jedes Speichern ab (ADR 0641). Formulare mit eigener Aktion (`submitActionId`) oder mit Datenquelle ergänzt es nicht.',
    ],
    examples: [
      {
        title: 'Kontakt anlegen',
        body: '```json\n{ "type": "record-form", "config": { "collection": "kontakte", "successMessage": "Gespeichert.", "reloadRefs": "kontaktliste" } }\n```',
      },
      {
        title: 'Kundenstamm mit Zwischenüberschriften',
        body: '```json\n{ "type": "record-form", "config": { "collection": "kunden", "title": "Kunde", "groups": [ { "field": "strasse", "title": "Anschrift" }, { "field": "telefon", "title": "Kontakt" } ], "reloadRefs": "kundenliste" } }\n```\n\nDie Felder kommen aus dem Datenmodell; kurze stehen zu zweit, die Anschrift über die volle Breite.',
      },
      {
        title: 'Kontakt bearbeiten (Datenquelle im Reiter „Daten")',
        body: '```json\n{ "type": "record", "collection": "kontakte", "filters": { "record_key": "${params.record_key}" } }\n```\n\nDas Element schaltet dann automatisch auf „Aktualisieren" (und bietet mit `allowDelete` das Löschen an).',
      },
    ],
    tips: [
      '`reloadRefs` (kommagetrennte Referenznamen) lädt nach dem Speichern z. B. die Übersichts-Tabelle neu.',
      '`successEvent` sendet nach erfolgreichem Speichern oder Löschen ein Ereignis — steht dort das `closeEvent` des umgebenden `dialog`, schließt er sich (ADR 0304).',
      'Feldtyp `password` ist write-only — der Wert wird nie vorbefüllt, und ein leeres Feld wird **nicht gesendet** (leer lassen = unverändert). In der Submit-Aktion darum `"api_key": {"$ifSet": "${params.api_key}"}` schreiben, nicht `"${params.api_key}"`: Als gewöhnlicher Text bliebe der Platzhalter stehen und reiste als Wert ans Ziel.',
    ],
    related: [
      'table – Liste/Übersicht',
      'record-history – Änderungsverlauf',
      'search – Datensätze finden',
    ],
  },

  'record-history': {
    label: 'Datensatz-Verlauf',
    summary: 'Zeigt den Änderungsverlauf eines App-Datensatzes (Record-Store).',
    overview:
      'Listet die Änderungen eines Records (wer/wann/was) aus `collection`. Der Datensatz kommt aus `recordKey` (token-fähig, z. B. `${params.record_key}`) — oder, wenn leer, aus der ersten Zeile der Datenquelle. `showData` blendet zusätzlich den Daten-Snapshot je Änderung ein.',
    constraints: [
      'Funktioniert nur für Record-Store-Datensätze — externe Quellen haben keinen Verlauf.',
    ],
    examples: [
      {
        title: 'Verlauf auf der Detailseite',
        body: '```json\n{ "type": "record-history", "config": { "collection": "kontakte", "recordKey": "${params.record_key}", "maxEntries": 20 } }\n```',
      },
    ],
    related: ['record-form – Bearbeiten', 'timeline – Zeitachse'],
  },

  'knowledge-context': {
    label: 'Wissen zum Kontext',
    summary:
      'Zeigt die Notizen aus Morfira Core, die an dieser Tabelle, einem ihrer Felder oder dem gerade bearbeiteten Datensatz hängen — und legt neue mit diesem Anker an.',
    overview:
      'Das Wissen kommt dorthin, wo gearbeitet wird: Neben dem Auftrag steht, was zu diesem Auftrag, zur Dachart oder zur Tabelle notiert ist. Eine Notiz hängt über ihre Eigenschaft `data_ref` an Daten — jede Ebene ausgeschrieben, z. B. `app:dach`, `app:dach/auftraege`, `app:dach/auftraege/dachart` oder `app:dach/auftraege#A-1042`. Das Element zeigt zuerst die Notizen zum Datensatz (`recordKey`, token-fähig; leer = erste Zeile der Datenquelle), dann die zum Feld (`field`), dann die zur Tabelle (`collection`). Ein Klick klappt den Text auf, „In Wissen öffnen“ springt in die Wissen-App (`notePage`). „Notiz anlegen“ hängt die neue Notiz an den genauesten Kontext und öffnet sie dort zum Schreiben. Umbenennen von App, Tabelle oder Feld zieht die Anker mit.',
    constraints: [
      'Braucht die App-Variablen `WISSEN_CONNECTOR` (HTTP-Connector zu Morfira Core, z. B. ein freigegebener globaler) und `WISSEN_COLLECTION` (Wissensbereich) — dieselben wie der Anwender-Assistent. Ohne sie sagt das Element, dass kein Wissen eingerichtet ist.',
      'Was jemand sieht und anlegen darf, entscheidet Morfira Core mit seiner Identität: Eine private Notiz eines Kollegen erscheint nicht.',
      'Gefragt werden darf nur nach Tabellen, die ein solches Element auf einer sichtbaren Seite zeigt — die Maske ist die Berechtigung.',
    ],
    examples: [
      {
        title: 'Wissen zum Auftrag auf der Detailseite',
        body: '```json\n{ "type": "knowledge-context", "config": { "collection": "auftraege", "recordKey": "${params.nr}", "field": "dachart" } }\n```',
      },
    ],
    related: ['knowledge – Fragen an das Wissen', 'record-history – Verlauf eines Datensatzes'],
  },

  notebook: {
    label: 'Notizbuch',
    summary:
      'Das Wissen aus Morfira Core als Notizbuch: links Abschnitte und Seiten, rechts die geöffnete Seite zum Schreiben, daneben Gliederung, Netz, Verweise, Kommentare, Versionen, Vorschläge und Verwandtes.',
    overview:
      'Ein Element für den ganzen Arbeitsplatz. Links die Abschnitte (Ordner der Seiten, auch leer). Über ihnen „+“ (neuer Abschnitt), alles auf- oder zuklappen und das Notizbuch-Menü „⋯“: anzeigen (alle, nur meine privaten oder nur gemeinsame Seiten), Favoriten und „Zuletzt geöffnet“ ein- oder ausblenden, importieren, Mail ablegen. Darunter die Suche (Strg+E) mit „☑“ (alle offenen `- [ ]` zum Abhaken) und „#“ (Schlagworte); beide zeigen ihre Liste anstelle der offenen Seite, in voller Breite — Abschnitte und Seiten bleiben daneben bedienbar, ein Klick auf eine Aufgabe öffnet ihre Seite genau an dieser Stelle, und das Öffnen einer Seite schließt die Liste wieder. Favoriten stehen ab Werk als eine zugeklappte Zeile über den Abschnitten, „Zuletzt geöffnet“ ist aus; ein Klick auf die Kopfzeile klappt auf, und das leere Suchfeld zeigt beide, sobald man hineinklickt — jeder Mensch stellt das für sich ein, auf allen Geräten gleich. Daneben die Seiten des Abschnitts, je Seite eine Zeile (wann sie gespeichert wurde, zeigt das Überfahren; 🔒 steht nur, wo private und gemeinsame Seiten gemischt sind), rechts die offene Seite. Beim nächsten Öffnen stehen der zuletzt gewählte Abschnitt und die zuletzt offene Seite wieder da; das Symbol links neben dem Titel blendet Abschnitte und Seiten aus, damit die Seite die ganze Breite hat — gemerkt je Mensch. „+ Seite“ legt sofort eine Seite an, „▾“ daneben die Tagesnotiz von heute oder eine Seite aus einer Vorlage; der Titel steht oben auf der Seite und wird dort geändert (Verweise ziehen mit). Seiten und Abschnitte werden **gezogen**: oben auf eine Zeile = davor, in die Mitte = hinein (als Unterseite bzw. Unterabschnitt), unten = danach; eine Seite auf einen Abschnitt wandert dorthin. Eine Seite nimmt dabei ihre **Unterseiten** mit — bis zu drei Ebenen; **Tab** und **Umschalt+Tab** in der Seitenliste (oder „⋯“) rücken sie samt Unterseiten ein und aus, der Pfeil an der Zeile (oder Pfeil links/rechts) klappt Unterseiten und Unterabschnitte zu. Unterabschnitt anlegen, umbenennen und entfernen (nur einen ganz leeren) stehen im Kontextmenü des Abschnitts; der Papierkorb einer Seite fragt, ob die Unterseiten mitgehen. Beim Ziehen zeigen eine Linie und ein kleines Schild, wo es landet („vor …“, „in …“, „unter …“); nach jedem Verschieben steht unten „Rückgängig“ — ein Klick, und es liegt wieder, wo es lag. Ein **Rechtsklick** (lange drücken auf dem Telefon, Menütaste auf der Tastatur) auf eine Seite oder einen Abschnitt öffnet ein Menü mit den üblichen Befehlen: öffnen, in neuem Tab öffnen, Unterseite, umbenennen, nach oben/unten, ein- und ausrücken, verschieben nach, Favorit, Icon, Link kopieren, teilen, Papierkorb; bei Abschnitten dazu Farbe, Icon, Mail ablegen und alles auf- oder zuklappen. Farbe und Icon eines Abschnitts sehen alle; das Icon einer Seite steht als `icon:` in ihrem Kopf und reist mit ihr. Mittelklick oder Strg+Klick öffnet eine Seite in einem neuen Tab. Eine Seite in den Text gezogen wird dort zum `[[Verweis]]`. **Mails** (`.eml` aus Thunderbird, `.msg` aus Outlook) werden Notizen: auf die Seitenspalte ziehen, „Mail ablegen …“ im Notizbuch-Menü oder am Abschnitt (Rechtsklick) wählen oder in den Text ziehen (dann steht dort der Verweis). Betreff wird Titel, Absender, Empfänger und Datum werden Eigenschaften, Anhänge werden Anhänge, das Original liegt daneben; der Verlauf einer Antwort ist zugeklappt. Vorgewählt ist „Privat“ — Mails enthalten Daten Dritter. Dieselbe Mail ein zweites Mal ergibt keine zweite Notiz; was nicht übernommen wird (z. B. Programmdateien), steht in der Notiz. Geschrieben wird mit **Live-Vorschau** — der Text bleibt Markdown, zeichengenau: Markdown-Zeichen erscheinen nur in der Zeile mit dem Cursor, Tabellen sind ein Raster zum Hineinschreiben (Tab und Enter gehen durch die Zellen), Bilder und Anhänge stehen im Text, der Eigenschaften-Kopf ist ein Formular, Codeblöcke und Hinweiskästen (`> [!hinweis]`; mit `-` dahinter zugeklappt, mit `+` aufklappbar) sehen aus wie solche, Häkchen sind anklickbar. Die Leiste über dem Text, ein `/` am Zeilenanfang (Einfügeliste) und die kleine Leiste an der Markierung schreiben dieselben Zeichen; Text aus Word, Outlook oder Excel wird beim Einfügen zu Markdown. `[[Verweise]]` öffnen die Seite (mit `#Abschnitt` an der Überschrift), ein Verweis ins Leere legt sie nach Rückfrage an, und steht der Titel einer anderen Seite unverlinkt im Text, bietet der Editor den Verweis an. **← und →** im Seitenkopf blättern durch die zuletzt geöffneten Seiten dieses Notizbuchs und bringen den Abschnitt mit — auch dort, wo die Browserleiste fehlt (installierte App); sie führen nie aus dem Notizbuch hinaus. Unter dem Titel steht der **Pfad** der Seite (Abschnitte und Elternseiten), jedes Glied führt dorthin. Links ins Netz tragen ↗ und öffnen ein neues Fenster. „Markdown“ zeigt den Quelltext, „Lesen“ dieselbe Darstellung ohne Eingabe. Aufgaben tragen Fälligkeit und Person in der Zeile (`📅 2026-12-01 @anna`); die Aufgaben-Übersicht filtert danach. Ein Codeblock `morfira-ansicht` zeigt die Zeilen einer für den Assistenten freigegebenen Ansicht einer App — mit den Rechten dessen, der liest. Gespeichert wird von selbst; speichert jemand anderes dazwischen, werden beide Fassungen zeilenweise vereint, und nur wo beide dieselbe Stelle geändert haben, entscheidet der Mensch. Ungespeicherter Text wird nach Absturz oder Netzausfall wieder angeboten, und die Seite zeigt, wer sie sonst noch offen hat. Die Seitenleiste (Gliederung, Netz, Verweise, Ausgehend, Kommentare, Versionen, Vorschläge, Verwandt, Erwähnt) öffnet das Symbol rechts neben dem Titel — anfangs ist sie zu, offene Kommentare stehen als Zahl am Symbol; sie lädt jeden Reiter erst beim Öffnen; Kommentare hängen an einer Textstelle und liegen neben dem Text. Das **Netz** zeigt die Umgebung der offenen Seite eine oder zwei Ebenen tief: Linien mit Pfeil sind Verweise, gestrichelte Linien Vorschläge aus „Verwandt“ und „Erwähnt“, hohle Punkte Seiten, die ein Verweis nennt, die es aber noch nicht gibt; die Farbe ist die des Abschnitts. Bei vielen Nachbarn tragen nur die Mitte, Vorschläge und fehlende Seiten einen Namen, die übrigen zeigen ihn beim Überfahren; „Groß anzeigen“ öffnet das Netz als große Fläche (Escape schließt). Ein Klick auf eine Seite öffnet sie im Notizbuch, ein Vorschlag oder eine fehlende Seite wird erst gewählt — „Verlinken“ bzw. „Seite anlegen“ entscheidet der Mensch. „Ausgehend“ listet, worauf die Seite verweist, fehlende Seiten zuletzt. Mit dem Diktat-Dienst des Bündels steht in der Leiste das Mikrofon: Der Ton geht an ein Sprachmodell im eigenen Haus, wird nicht gespeichert, und der Text steht an der Schreibmarke. Unter „⋯“: Link kopieren, als formatierten Text kopieren, drucken (auch als PDF), als Markdown-Datei laden; der Stern merkt eine Seite als Favorit. Mit `scope` gilt das Notizbuch nur für einen Ordner; mit `collection` und `recordKey` wird es das Notizbuch eines Datensatzes (Arbeitsort). Die offene Seite steht in der Adresse (`?note=`).',
    constraints: [
      'Braucht die App-Variablen `WISSEN_CONNECTOR` und `WISSEN_COLLECTION` — dieselben wie der Anwender-Assistent und „Wissen zum Kontext“. Ohne sie sagt das Element, dass kein Wissen eingerichtet ist.',
      'Was jemand sieht und ändern darf, entscheidet Morfira Core mit seiner Identität: Private Seiten anderer erscheinen nicht, teilen oder privat stellen darf nur, wer die Seite angelegt hat.',
      'Der Bereich (`scope`) gilt auch am Server: Seiten außerhalb sind über dieses Element weder zu lesen noch anzulegen. Auf einer Seite nur zum Lesen (Fachrollen) zeigt das Notizbuch alles, ändert aber nichts.',
      'Am Arbeitsort (`collection`, `recordKey`, `field`) zeigt das Notizbuch nur Seiten mit dem Anker dieses Datensatzes; neue Seiten bekommen ihn. Die Tabelle ist fest — gefragt werden darf nur nach ihr; Abschnitte anlegen, „Heute“ und Abschnitte ordnen gibt es dort nicht.',
      'Kommentieren darf, wer die Seite lesen darf — auch in einem Notizbuch, das nur zum Lesen ist. Ein Kommentar ändert den Text der Seite nicht; ändert jemand den kommentierten Wortlaut, bleibt der Kommentar an der Seite und sagt das.',
      'Live-Daten (`morfira-ansicht`) zeigen nur Ansichten, die ein Admin an der Datenquelle eines Elements für den Assistenten freigegeben hat; gelesen wird mit den Rechten des Lesers, höchstens 50 Zeilen. Die Notiz speichert nur den Verweis auf die Ansicht, nie die Daten.',
    ],
    examples: [
      {
        title: 'Das ganze Wissen als Notizbuch',
        body: '```json\n{ "type": "notebook", "config": {} }\n```',
      },
      {
        title: 'Notizbuch „Kunden“ in einer Fach-App, ohne Anlegen',
        body: '```json\n{ "type": "notebook", "config": { "scope": "Kunden", "allowCreate": false, "panels": "backlinks,revisions" } }\n```',
      },
      {
        title: 'Baustellen-Notizbuch je Auftrag (Arbeitsort)',
        body: '```json\n{ "type": "notebook", "config": { "collection": "auftraege", "recordKey": "${params.nr}", "scope": "Baustellen" } }\n```',
      },
    ],
    related: [
      'note-editor – einzelner Editor mit eigener Datenquelle',
      'knowledge-context – Wissen zu Tabelle und Datensatz',
      'knowledge – Fragen an das Wissen',
    ],
  },

  'knowledge-coverage': {
    label: 'Wissen in den Apps',
    summary:
      'Zeigt je Tabelle, wie viel Wissen aus Morfira Core an ihr, ihren Feldern und Datensätzen hängt — und welche Anker auf eine App, Tabelle oder ein Feld zeigen, die es nicht mehr gibt.',
    overview:
      'Die Übersicht für die Pflege des Wissens: Oben steht, wie viele Tabellen überhaupt Wissen haben („7 von 12 Tabellen haben Wissen“), darunter je App jede Tabelle mit der Zahl ihrer Notizen, den Feldern mit Wissen und den Datensätzen mit Wissen. „Nur Tabellen ohne Wissen“ zeigt, wo eine Notiz fehlt. Darunter die **Anker ohne Ziel**: Eine Notiz hängt über ihre Eigenschaft `data_ref` an einer App, Tabelle oder einem Feld (`app:dach/auftraege/dachart`), die es nicht mehr gibt — meist, weil umbenannt wurde, als Morfira Core nicht erreichbar war. Jeder Befund nennt die Notizen; ein Administrator kann den Anker an eine vorhandene Stelle derselben Ebene hängen. Ein Datensatz-Anker gilt nie als tot: Ein gelöschter Auftrag macht das Wissen über den Kunden nicht falsch.',
    constraints: [
      'Braucht die App-Variablen `WISSEN_CONNECTOR` und `WISSEN_COLLECTION` — dieselben wie der Anwender-Assistent; die App „Wissen“ bringt sie mit.',
      'Gezählt wird, was die Person in Morfira Core sehen darf, und gezeigt werden nur Tabellen aus Apps, in denen sie eine Rolle hat, und dort nur die, die eine ihrer sichtbaren Seiten zeigt.',
      'Umhängen ist dem Administrator vorbehalten: Es schreibt in jede Notiz mit diesem Anker, auch in private und solche im Papierkorb — wie das Umbenennen selbst.',
    ],
    examples: [
      {
        title: 'Auf der Pflege-Seite der Wissen-App',
        body: '```json\n{ "type": "knowledge-coverage", "config": { "notePage": "/wissen/notizen" } }\n```',
      },
    ],
    related: ['knowledge-context – Wissen zum Kontext'],
  },

  'knowledge-interview': {
    label: 'Interview',
    summary:
      'Die KI fragt, der Mensch antwortet: Ein Programm sucht in den Daten einer Tabelle, was sich nur mit Erfahrung erklären lässt, die KI stellt je Befund eine Frage, und jede Antwort wird eine Notiz an Feld oder Tabelle.',
    overview:
      'Firmenwissen bleibt ungeschrieben, weil Dokumentieren eine eigene Tätigkeit ist. Das Interview dreht die Initiative um. **Befunde ohne KI:** Ein Profiler liest eine Stichprobe der Tabelle (bis 5 000 Zeilen) mit der Leserolle ihrer App und meldet: Werte in anderer Form („21.10.18“ neben „21.10.2018“), Lücken in der Nummerierung, ein Datum, das sich häuft, Kürzel ohne erklärte Bedeutung, vereinzelte negative Zahlen, fast einmalige Werte mit Doppelten und Felder, die meist leer bleiben — höchstens zwölf je Durchgang. **Je Befund eine Frage:** Die KI formuliert in einem Aufruf zu jedem Befund genau eine Frage, mit Zahl oder Beispiel und nie eine, die man ohne Blick in die Daten stellen könnte. **Die Antwort ist die Notiz:** „Festhalten“ legt sie in den Worten der Person an, verankert am Feld (`data_ref`, wie „Wissen zum Kontext“), mit der Herkunft darunter. Eine beantwortete Frage erscheint beim nächsten Mal als „bereits beantwortet“.',
    constraints: [
      'Braucht die App-Variablen `WISSEN_CONNECTOR` und `WISSEN_COLLECTION` und eine konfigurierte KI; die App „Wissen“ bringt das Element unter Notizen → Interview mit.',
      'Gefragt wird nur über Tabellen, die die Person sehen darf (Rolle in der App, Tabelle auf einer ihrer Seiten); auf einer Seite, die sie nur lesen darf, gibt es kein Interview. Eine feste Tabelle am Element lässt nur Fragen zu ihr zu.',
      'Werte vertraulicher Felder (Datenmodell: personenbezogen oder vertraulich) liest der Profiler nicht — dort zählt er nur, wie oft das Feld gefüllt ist. Jeder Durchgang ist ein KI-Aufruf (Verbrauchsart „Interview“); der Datenschutz für externe Modelle gilt wie überall.',
    ],
    examples: [
      {
        title: 'In der Wissen-App, Tabelle aus der Adresse',
        body: '```json\n{ "type": "knowledge-interview", "config": { "app": "${params.app}", "collection": "${params.table}", "notePage": "/${app.APP_SLUG}/notizen" } }\n```',
      },
      {
        title: 'In einer Fach-App, feste Tabelle',
        body: '```json\n{ "type": "knowledge-interview", "config": { "collection": "auftraege" } }\n```',
      },
    ],
    related: ['knowledge-coverage – Wissen in den Apps', 'knowledge-context – Wissen zum Kontext'],
  },

  search: {
    label: 'Suche',
    summary: 'Ein Suchfeld über die App-Datensätze (Record-Store) mit Trefferliste.',
    overview:
      'Durchsucht die in `collections` (kommagetrennt; leer = alle) genannten Tabellen der App und zeigt Treffer mit `displayField` als Titel. Mit `linkTemplate` navigiert ein Klick auf den Treffer — Tokens: `${record_key}`, `${collection}` und die Datenfelder.',
    constraints: [
      'Sucht ausschließlich im App-Record-Store — externe Quellen (SQL-Connector/API) werden nicht durchsucht.',
      'Das Element publiziert keinen Wert für andere Elemente — es zeigt Treffer und navigiert; für „Suchbegriff filtert eine Tabelle" stattdessen ein Eingabe-Element mit Referenznamen verwenden.',
    ],
    examples: [
      {
        title: 'Kontaktsuche mit Sprung zur Detailseite',
        body: '```json\n{ "type": "search", "config": { "collections": "kontakte", "displayField": "name", "linkTemplate": "/kontakt?record_key=${record_key}" } }\n```',
      },
    ],
    related: ['table – gefilterte Liste', 'saved-views – gespeicherte Filter'],
  },

  'saved-views': {
    label: 'Gespeicherte Ansichten',
    summary: 'Speichert die aktuellen Seiten-Parameter als benannte, wiederladbare Ansicht.',
    overview:
      'Sichert den aktuellen `params`-Zustand der Seite (URL-Query) unter einem Namen; Laden navigiert dieselbe Seite mit den gespeicherten Parametern an. `viewKey` gruppiert die Ansichten je Anwendungsfall; `allowShared` erlaubt das Teilen mit allen App-Nutzern.',
    constraints: [
      'Gespeichert werden **Seiten-Parameter** (`${params.…}`, URL-Query) — reine Element-Werte (Referenznamen) sind nicht Teil der Ansicht. Filter, die als Ansicht speicherbar sein sollen, müssen also über Params laufen (z. B. `navigate`-Buttons mit Query).',
      '`viewKey` ist Pflicht — ohne ihn lassen sich Ansichten nicht zuordnen.',
    ],
    examples: [
      {
        title: 'Ansichten-Leiste',
        body: '```json\n{ "type": "saved-views", "config": { "viewKey": "rechnungen", "title": "Meine Ansichten" } }\n```',
      },
    ],
    related: ['table – Daten', 'form – Filter'],
  },

  sparkline: {
    label: 'Sparkline',
    summary: 'Ein kompakter Mini-Verlauf (Linie) ohne Achsen — ideal in Karten/Tabellen.',
    overview:
      'Zeigt den Verlauf von `valueColumn` (Standard `value`) über **alle** Datenzeilen als kleine Linie oder Fläche (`variant`); `showLast` blendet den letzten Wert als Zahl ein.',
    constraints: [
      'Die Datenquelle liefert die Reihe bereits in der gewünschten Reihenfolge (z. B. `ORDER BY datum`) — das Element sortiert nicht.',
    ],
    examples: [
      {
        title: 'Umsatz-Trend (letzte 30 Tage)',
        body: 'Datenquelle: `SELECT datum, umsatz AS wert FROM umsaetze ORDER BY datum`\n\n```json\n{ "type": "sparkline", "config": { "valueColumn": "wert", "variant": "area", "label": "30-Tage-Trend" } }\n```',
      },
    ],
    related: ['chart – volles Diagramm', 'kpi – Einzelwert', 'metric-group – KPIs'],
  },

  'metric-group': {
    label: 'Metrik-Gruppe',
    summary: 'Mehrere Kennzahlen kompakt nebeneinander — aus einer Datenzeile.',
    overview:
      'Fasst mehrere KPIs in einer Reihe zusammen (typischer Dashboard-Kopf). Alle Metriken lesen aus **derselben** Datenzeile (`rowIndex`, Standard 0); je Metrik: `{ label, column, prefix?, suffix?, formatter?, thresholds? }` und — wie an der Kachel (`kpi`) — `icon`, `subtitle`, `subtitleColumn`, `tone` und `url`. In der aktuellen Optik (Optik-Generation 2) ist jede Metrik eine Kachel der zweiten Fassung, und die Reihe bricht nach der Breite **des Elements** um: alle nebeneinander, solange jede Kachel mindestens 200 px breit bleibt, sonst halb so viele je Reihe (4 → 2), sonst eine.',
    constraints: [
      'Eine Datenquelle für alle Kacheln — die Query liefert je Kennzahl eine Spalte (z. B. `SELECT sum(a) AS umsatz, count(*) AS anzahl …`).',
      'Der Spalten-Schlüssel je Metrik heißt `column` (nicht `valueColumn` wie bei `kpi`).',
      '`formatter` je Metrik ist das Zellformat der Tabelle (`{ "type": "money" }`, `{ "type": "percent" }` …) — für Geldbeträge besser als `suffix: " €"`: Ohne Format steht die Zahl wie an der Kachel (gruppiert, ab Tausend ohne Nachkommastellen), `money` schreibt sie Cent-genau mit Währung.',
      'In `layout_page` nimmt die Gruppe die volle Breite einer Zeile — im Abschnitt `full` wie in `kpi-row` (ADR 0491).',
      '`thresholds` je Metrik wie an der Kachel: `[{"value":1,"tone":"kritisch"}]` setzt den Ton, `color` (ältere Form) färbt nur die Ziffer. Es gewinnt die höchste Schwelle, die der Wert erreicht.',
      '`columns` ist die Zahl je Reihe auf breitem Platz; in der aktuellen Optik bricht die Reihe auf schmalem Platz von selbst um, und das Element wächst mit seinen Reihen.',
    ],
    examples: [
      {
        title: 'Dashboard-Kopf',
        body: '```json\n{ "type": "metric-group", "config": { "columns": 3, "metrics": [ { "label": "Umsatz", "column": "umsatz", "formatter": { "type": "money" }, "url": "/app/rechnungen" }, { "label": "Aufträge", "column": "anzahl", "url": "/app/auftraege" }, { "label": "Ø Warenkorb", "column": "avg_warenkorb", "formatter": { "type": "money" } } ] } }\n```',
      },
      {
        title: 'Mit Ton, Unterzeile und Klickziel je Metrik',
        body: '```json\n{ "type": "metric-group", "config": { "columns": 4, "metrics": [ { "label": "Überfällig", "column": "ueberfaellig", "icon": "boxicons:bx-error", "subtitle": "ältester seit ${row.tage} Tagen", "thresholds": [ { "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" } ], "url": "/app/rechnungen?status=ueberfaellig" }, { "label": "Offen", "column": "offen", "tone": "warnung" }, { "label": "Bezahlt", "column": "bezahlt", "tone": "gut" }, { "label": "Summe", "column": "summe", "formatter": { "type": "money" } } ] } }\n```',
      },
    ],
    related: ['kpi – einzelne Karte', 'comparison – Soll/Ist'],
  },

  comparison: {
    label: 'Vergleich',
    summary: 'Stellt zwei Werte gegenüber (z. B. Soll/Ist, Vorjahr/Aktuell) inkl. Differenz.',
    overview:
      'Liest `currentColumn` (Standard `current`) und `previousColumn` (Standard `previous`) aus der ersten Datenzeile und zeigt die Abweichung als Prozent oder Absolutwert (`deltaFormat`). `invert` dreht die Bewertung um, wenn niedriger besser ist (z. B. Kosten).',
    constraints: [
      'Die Vergleichs-Spalte heißt `previousColumn` — nicht `baselineColumn`.',
      'Die Datenquelle liefert beide Werte in **einer** Zeile.',
    ],
    examples: [
      {
        title: 'Umsatz vs. Vorjahr',
        body: '```json\n{ "type": "comparison", "config": { "label": "Umsatz", "currentColumn": "ist", "previousColumn": "vorjahr", "suffix": " €", "deltaFormat": "percent" } }\n```',
      },
      {
        title: 'Kosten (niedriger = besser)',
        body: '```json\n{ "type": "comparison", "config": { "label": "Kosten", "currentColumn": "ist", "previousColumn": "plan", "invert": true, "deltaFormat": "absolute" } }\n```',
      },
    ],
    related: ['kpi – Einzelwert', 'chart – Reihenvergleich'],
  },

  'pivot-table': {
    label: 'Pivot-Tabelle',
    summary: 'Eine Kreuztabelle, die Daten nach Zeilen-/Spaltenfeldern aggregiert.',
    overview:
      'Verdichtet Rohdaten clientseitig zu einer Matrix: `rowField` × `colField`, Werte aus `valueField` aggregiert per `agg` (`sum`/`count`/`avg`/`min`/`max`) — Auswertungen ohne SQL-GROUP-BY.',
    constraints: [
      'Bei `agg: "count"` bleibt `valueField` leer.',
      'Die Datenquelle liefert **Rohzeilen** (eine je Ereignis) — die Verdichtung macht das Element; sehr große Mengen besser vorab per SQL aggregieren.',
    ],
    examples: [
      {
        title: 'Umsatz Region × Monat',
        body: '```json\n{ "type": "pivot-table", "config": { "rowField": "region", "colField": "monat", "valueField": "umsatz", "agg": "sum", "showTotal": true } }\n```',
      },
    ],
    related: ['table – flache Liste', 'chart – grafisch', 'aggregate (Aktion) – vorab verdichten'],
  },

  timeline: {
    label: 'Zeitleiste',
    summary: 'Stellt Ereignisse chronologisch auf einer Zeitachse dar.',
    overview:
      'Zeigt datierte Einträge als Verlauf: `dateColumn` (Pflichtangabe für sinnvolle Anzeige), `titleColumn` (Standard `title`), optional `descriptionColumn` und `colorColumn` (je Eintrag ein Ton-Name wie `kritisch` oder eine CSS-Farbe) — gut für Historien/Aktivitäten. **In der aktuellen Optik (Optik-Generation 2)** steht der Verlauf auf einer Abschnittskarte („Als Karte zeigen“), Punkte ohne Farbe tragen die Akzentfarbe der App (in der bisherigen Optik blau), Ton-Namen die Farbe des Tons.',
    examples: [
      {
        title: 'Vorgangshistorie',
        body: '```json\n{ "type": "timeline", "config": { "dateColumn": "datum", "titleColumn": "ereignis", "descriptionColumn": "notiz" } }\n```',
      },
    ],
    related: ['record-history – Datensatz-Verlauf', 'calendar – Kalenderansicht'],
  },

  tree: {
    label: 'Baum',
    summary: 'Stellt hierarchische Daten als auf-/zuklappbaren Baum dar.',
    overview:
      'Visualisiert Hierarchien auf zwei Wegen:\n\n' +
      '- **Eltern-Bezüge** (Standard, z. B. Kategorien, Organigramm): `idField` identifiziert die Zeile, `parentField` (Standard `parent_id`) zeigt auf die Eltern-ID.\n' +
      '- **Pfade** (`pathField`, z. B. Notiz-Ordner, Dateilisten): Aus `"Projekte/2026"` entstehen die Ordnerknoten „Projekte" und „2026", die Zeile hängt als Blatt darunter. Ordner sind dabei **abgeleitet** — sie existieren, weil ein Pfad sie nennt, nicht als eigene Datensätze.\n\n' +
      '`labelField` liefert in beiden Fällen die Beschriftung.',
    constraints: [
      'Ohne `labelField` zeigt das Element einen Hinweis statt eines Baums; dazu braucht es **entweder** `idField` **oder** `pathField`.',
      '**Eltern-Modus:** Wurzel-Zeilen haben ein leeres/`NULL`-`parentField`; Zeilen mit unbekannter Eltern-ID erscheinen nicht als Wurzeln.',
      '**Pfad-Modus:** Zeilen ohne Pfad landen in der Wurzel. Mehrfache, führende und nachlaufende Trenner werden ignoriert (`/Projekte//2026/` = `Projekte/2026`). Ist `pathField` gesetzt, wird `idField`/`parentField` nicht ausgewertet.',
      'Mit `itemUrl` navigiert ein Klick auf einen Eintrag mit eigener Zeile — `${row.<feld>}` kommt aus der Zeile, z. B. `?note_id=${row.id}` (bleibt auf der Seite, setzt nur den Parameter). Ordner aus dem Pfad-Modus haben keine Zeile und bleiben Ordner. Ohne `itemUrl` ist der Baum eine reine Darstellung.',
      '`currentValue` hebt den geöffneten Eintrag hervor (Token, z. B. `${params.note_id}`); verglichen wird mit `idField`, im Pfad-Modus mit `id`.',
    ],
    examples: [
      {
        title: 'Kategorien',
        body: '```json\n{ "type": "tree", "config": { "idField": "id", "parentField": "parent_id", "labelField": "name", "defaultExpanded": true } }\n```',
      },
      {
        title: 'Notiz-Ordner (Pfad-Modus)',
        body:
          '```json\n{ "type": "tree", "config": { "pathField": "folder", "labelField": "title", "defaultExpanded": true } }\n```\n\n' +
          'Zeilen wie `{ "title": "Plan", "folder": "Projekte/2026" }` ergeben `Projekte › 2026 › Plan`; eine Zeile ohne `folder` steht direkt in der Wurzel.',
      },
    ],
    related: ['table – flach', 'kanban – Spaltenboard'],
  },

  kanban: {
    label: 'Kanban',
    summary:
      'Ein Spalten-Board, das Datensätze nach einem Status-Feld in Spalten gruppiert (Ansicht).',
    overview:
      'Stellt Zeilen als Karten in Status-Spalten dar: `groupColumn` (Standard `status`) bestimmt die Spalte, `titleColumn` den Kartentitel; `columns` fixiert die Spalten-Reihenfolge (leer = aus den Daten).',
    constraints: [
      '**Reine Ansicht:** Karten lassen sich nicht per Drag & Drop verschieben — Statuswechsel laufen über Aktionen (z. B. Buttons/Tabelle), das Board zeigt das Ergebnis.',
      'Das Gruppierungsfeld heißt `groupColumn` (nicht `groupField`).',
    ],
    examples: [
      {
        title: 'Aufgabenboard',
        body: '```json\n{ "type": "kanban", "config": { "groupColumn": "status", "titleColumn": "titel", "columns": ["Offen", "In Arbeit", "Fertig"] } }\n```',
      },
    ],
    related: ['swimlane – zusätzliche Zeilenachse', 'table – Liste', 'tree – Hierarchie'],
  },

  calendar: {
    label: 'Kalender',
    summary:
      'Zeigt datierte Datensätze als Monat, Woche oder Ressourcenplan — eintägig oder als Balken über einen Zeitraum.',
    overview:
      'Platziert jede Datenzeile anhand von `dateColumn` (Standard `date`) im Kalender; `titleColumn` beschriftet den Eintrag, `colorColumn` färbt ihn. Mit `endColumn` wird ein Termin zum **durchgehenden Balken** von Beginn bis Ende, je Kalenderwoche ein Stück; Balken einer Woche teilen sich Spuren, damit sie sich nicht überdecken. Samstag und Sonntag sind markiert. Mit `workdays` (z. B. Mo–Fr) spart ein Balken die freien Tage aus, statt über das Wochenende zu laufen — die Seiten-SQL braucht dafür kein `generate_series` je Tag mehr. Drei **Ansichten** (`view`, im Kalender umschaltbar): Monat, Woche und — mit `resourceColumn` — **Ressourcen**: je Kolonne, Mitarbeiter oder Gerät eine Zeile, die Tage der Woche als Spalten. Die Zeilen kommen aus den Auswahlwerten des Datenmodells (bei einer `record`-Quelle aus deren Tabelle, sonst aus `resourceCollection`), dazu Werte, die nur in den Terminen vorkommen, und eine Zeile „ohne Zuordnung“; eine Ressource ohne Termin steht trotzdem da. Ohne Farbspalte bekommt jede Ressource ihre Farbe (`resourceColors` oder eine feste Palette). **Klick:** Ein angeklickter Termin ist der **Wert** des Kalenders (`${page.elements.<name>.value.<spalte>}`), wie die Auswahl einer Tabelle; `onItemClick` löst zusätzlich etwas aus — zu einer Adresse gehen (`${row.<spalte>}`) oder ein Ereignis senden, meist das Öffnen-Ereignis eines `dialog` mit einem `record-form`, das den Termin über `record_key` lädt. Mit `onDayClick` sind die Tage anklickbar: Der Wert ist dann ein **neuer** Termin ohne Schlüssel mit dem Tag als Beginn und Ende und — in der Ressourcenansicht — der Ressource der Zeile; das Formular legt an, und seine Vorgaben (`fields[].defaultValue`) übernehmen Tag und Ressource. **Ziehen:** Mit `editable` lassen sich Termine auf einen anderen Tag ziehen, am rechten Rand das Ende ziehen und in der Ressourcenansicht in eine andere Zeile ziehen; gespeichert wird sofort in der Tabelle des Datenmodells (bei einer SQL-Quelle in `targetCollection`), die Spalten der Quelle ordnen `startField`/`endField`/`resourceField` den Feldern zu. Mit `workdays` behält ein verschobener Termin seine Zahl an Arbeitstagen — drei Arbeitstage bleiben drei, auch über ein Wochenende. **Feiertage:** `holidayRegion` (bundesweit `DE` oder ein Land wie `BY`, `NW`) markiert die gesetzlichen Feiertage und nennt ihren Namen — im Kopf der Woche, im Monat hinter der Tageszahl. Mit `workdays` sind sie frei wie das Wochenende: Ein Balken wird am Feiertag unterbrochen, und ein gezogener Termin zählt ihn nicht als Arbeitstag. Gerechnet wird im Browser, ohne Fremddienst. **Laden nach Zeitraum:** Mit `loadVisibleRange` liefert der Server nur die Termine, die in den sichtbaren Monat oder die Woche reichen (eine Woche Puffer zu beiden Seiten), und der Kalender lädt beim Blättern nach — für Pläne mit vielen Terminen, denn ohne die Einstellung holt er alle Zeilen der Quelle, von einer Tabelle höchstens 1000. Den sichtbaren Zeitraum meldet der Kalender als `${page.elements.<name>.from}` und `.to` (`JJJJ-MM-TT`); eine Liste daneben kann so „Aufträge dieser Woche“ zeigen. Schneidet eine Quelle an ihrer Grenze ab, steht unten am Element „Nur die ersten 1000 Einträge“.',
    constraints: [
      'Ein Formular, das den Termin bearbeiten soll, braucht eine eigene `record`-Quelle mit dem Filter `record_key = ${page.elements.<name>.value.record_key}` — die Spalten des Kalenders (oft aus SQL umbenannt) sind nicht die Felder der Tabelle. Die Kalenderquelle muss dafür `record_key` liefern.',
      'Der neue Termin aus `onDayClick` trägt die Spaltennamen des Kalenders (`dateColumn`, `endColumn`, `resourceColumn`), nicht die Feldnamen der Tabelle — die Vorgabe im Formular verweist darauf, etwa `termin_start` ← `${page.elements.plan.value.datum}`.',
      'Die Datumsspalte muss als Datum lesbar sein: `YYYY-MM-DD`, `TT.MM.JJJJ` oder ein Zeitpunkt. Ein Zeitpunkt zählt zum Kalendertag der Ortszeit (00:30 Uhr gehört zum neuen Tag).',
      'Sichtbare Spuren: im Monat drei je Woche, in der Woche acht, je Ressource vier; was darüber hinausgeht, steht als „+N“ am Tag.',
      'Die Ressourcenspalte muss so heißen wie das Feld der Tabelle, sonst findet der Kalender ihre Auswahlwerte nicht (dann zeigt er nur die vorkommenden Werte). Bei einem Verweis-Feld zeigt er die gespeicherten Schlüssel.',
      'Ein Ende vor dem Beginn gilt als eintägiger Termin am Beginn. Ein Termin, der nur auf freie Tage fällt, bleibt sichtbar.',
      'Feiertage gelten je Land, nicht je Gemeinde: Fronleichnam in Teilen Sachsens und Thüringens oder das Augsburger Friedensfest fehlen; Mariä Himmelfahrt steht für ganz Bayern. Betriebsurlaub oder Brückentage kennt der Kalender nicht. Ohne `workdays` sind Feiertage nur markiert.',
      'Ziehen schreibt nur Termine mit `record_key` in der Quelle, und nur mit Bearbeiten-Recht (Rolle `editor`) — sonst meldet der Kalender den Fehler und der Termin bleibt, wo er war.',
      'Ziehen geht mit Maus oder Finger (auf dem Tablet erst nach kurzem Halten, damit sich die Seite weiter wischen lässt). Per Tastatur ändert man Datum und Ressource im Formular, das `onItemClick` öffnet.',
      'Der Griff zum Ende sitzt am letzten Stück eines Balkens in der Woche, in der der Termin endet.',
      '`loadVisibleRange` filtert bei einer `record`-Quelle und bei SQL auf der eigenen Datenbank; die SQL-Abfrage wird dafür in `SELECT * FROM (…) WHERE …` gelegt, die Spalten sind die, die sie liefert. Über eine externe Verbindung (`connectionId`) lädt der Kalender weiter alles. Termine ohne Beginn fallen dabei heraus — der Kalender zeigt sie ohnehin nicht.',
      'Eine andere Quelle, die `${page.elements.<name>.from}` nennt, lädt beim Blättern nur mit `loadVisibleRange` nach; beim ersten Laden kennt sie den Wert noch nicht, ein Rückfallwert hilft (`${page.elements.plan.from|2026-01-01}`).',
    ],
    examples: [
      {
        title: 'Fälligkeiten',
        body: '```json\n{ "type": "calendar", "config": { "dateColumn": "faellig_am", "titleColumn": "titel" } }\n```',
      },
      {
        title: 'Einsatzplanung: Zeitraum je Auftrag, Montag bis Freitag',
        body: '```json\n{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "colorColumn": "farbe", "workdays": [1, 2, 3, 4, 5] } }\n```\n\nDie Quelle liefert **eine Zeile je Auftrag** (`SELECT record_key, termin_start, termin_ende, … FROM auftraege`), nicht eine je Tag.',
      },
      {
        title: 'Wochenplan je Kolonne',
        body: '```json\n{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "workdays": [1, 2, 3, 4, 5] } }\n```\n\nJe Kolonne eine Zeile, die Kolonnen aus den Auswahlwerten von `auftraege.kolonne` — eine Kolonne ohne Einsatz steht trotzdem da.',
      },
      {
        title: 'Termine ziehen (SQL-Quelle)',
        body: 'Die Quelle nennt die Spalten um (`SELECT record_key, termin_start AS datum, termin_ende AS ende, titel, kolonne FROM auftraege`); geschrieben wird in die Felder der Tabelle.\n\n```json\n{ "type": "calendar", "config": { "dateColumn": "datum", "endColumn": "ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "workdays": [1, 2, 3, 4, 5], "holidayRegion": "BY", "editable": true, "targetCollection": "auftraege", "startField": "termin_start", "endField": "termin_ende" } }\n```\n\nEin Balken von Montag bis Mittwoch, auf Donnerstag gezogen, endet am folgenden Montag — drei Arbeitstage. Fällt ein bayerischer Feiertag dazwischen, etwa Fronleichnam, endet er einen Arbeitstag später.',
      },
      {
        title: 'Termin im Dialog öffnen, am Tag anlegen',
        body: 'Kalender `plan` (SQL-Quelle mit `record_key, datum, ende, titel, kolonne`): Klick auf Termin oder Tag öffnet denselben Dialog.\n\n```json\n{ "type": "calendar", "config": { "dateColumn": "datum", "endColumn": "ende", "titleColumn": "titel", "view": "resources", "resourceColumn": "kolonne", "resourceCollection": "auftraege", "onItemClick": { "type": "emit_event", "eventName": "auftrag_oeffnen" }, "onDayClick": { "type": "emit_event", "eventName": "auftrag_oeffnen" } } }\n```\n\nDialog mit `openEvent: "auftrag_oeffnen"`, `closeEvent: "auftrag_gespeichert"`; darin das Formular:\n\n```json\n{ "type": "record-form", "config": { "collection": "auftraege", "successEvent": "auftrag_gespeichert", "reloadRefs": ["plan"], "fields": [ { "name": "termin_start", "type": "date", "defaultValue": "${page.elements.plan.value.datum}" }, { "name": "termin_ende", "type": "date", "defaultValue": "${page.elements.plan.value.ende}" }, { "name": "kolonne", "type": "select", "defaultValue": "${page.elements.plan.value.kolonne}" } ] }, "dataSource": { "type": "record", "collection": "auftraege", "where": [ { "field": "record_key", "op": "eq", "value": "${page.elements.plan.value.record_key}" } ] } }\n```\n\nTermin angeklickt → das Formular lädt ihn; Tag angeklickt → kein Schlüssel, das Formular legt an, vorbelegt mit Tag und Kolonne. Nach dem Speichern schließt der Dialog, und der Kalender lädt neu.',
      },
      {
        title: 'Viele Termine: nur den sichtbaren Zeitraum laden',
        body: '```json\n{ "type": "calendar", "config": { "dateColumn": "termin_start", "endColumn": "termin_ende", "titleColumn": "titel", "view": "week", "loadVisibleRange": true }, "dataSource": { "type": "record", "collection": "auftraege" } }\n```\n\nDer Server liefert die Aufträge, die in die angezeigte Woche reichen — auch einen, der vor drei Wochen begann und noch läuft. Eine Woche weiter blättern braucht keine Anfrage, zwei Wochen weiter lädt nach.',
      },
    ],
    related: [
      'timeline – lineare Achse',
      'table – Liste',
      'dialog – Fenster zum Termin',
      'record-form – Termin bearbeiten',
    ],
  },

  swimlane: {
    label: 'Swimlane',
    summary: 'Ein Kanban-Board mit zusätzlicher Zeilenachse (Lane je Kategorie).',
    overview:
      'Erweitert das Kanban um eine zweite Dimension: `stageColumn` (Standard `stage`) bildet die Spalten, `laneColumn` (Standard `lane`) die Zeilen — z. B. Status × Team. `stages` fixiert die Spalten-Reihenfolge.',
    constraints: [
      'Die Achsen heißen `laneColumn`/`stageColumn` (nicht `laneField`/`groupField`).',
      'Wie `kanban` eine reine Ansicht — kein Drag & Drop.',
    ],
    examples: [
      {
        title: 'Board je Team',
        body: '```json\n{ "type": "swimlane", "config": { "laneColumn": "team", "stageColumn": "status", "titleColumn": "titel", "stages": ["Offen", "In Arbeit", "Fertig"] } }\n```',
      },
    ],
    related: ['kanban – ohne Lanes', 'pivot-table – Matrix'],
  },

  sankey: {
    label: 'Sankey',
    summary: 'Ein Flussdiagramm, das Mengenflüsse zwischen Knoten als Bänder darstellt.',
    overview:
      'Visualisiert Quelle→Ziel-Flüsse mit Breite proportional zur Menge (z. B. Budget-/Materialflüsse). Jede Datenzeile ist ein Fluss: `sourceColumn` (Standard `source`) → `targetColumn` (Standard `target`) mit `valueColumn` als Menge.',
    constraints: [
      'Ohne `valueColumn` zählt jeder Fluss als 1 (reine Häufigkeit).',
      'Ohne gesetzte/vorhandene Quell- und Ziel-Spalte bleibt das Diagramm leer.',
    ],
    examples: [
      {
        title: 'Mittelfluss',
        body: '```json\n{ "type": "sankey", "config": { "sourceColumn": "von", "targetColumn": "nach", "valueColumn": "menge" } }\n```',
      },
    ],
    related: ['chart – klassisch', 'tree – Hierarchie'],
  },

  'pdf-preview': {
    label: 'PDF-Vorschau',
    summary: 'Rendert eine Berichtsvorlage live als PDF auf der Seite.',
    overview:
      'Erzeugt das PDF der Berichtsvorlage `reportId` serverseitig und zeigt es eingebettet; mit `autoLoad` (Standard) neu bei jedem Öffnen und bei Parameteränderung. `showDownload` bietet den Download an.',
    constraints: [
      '`reportId` ist Pflicht und muss auf eine **aktive** Berichtsvorlage der App zeigen (Admin → Berichte).',
      'Die Vorlage bekommt die aktuellen Seiten-Parameter — Berichte mit `${vars.…}`-Bezug brauchen entsprechende Werte.',
    ],
    examples: [
      {
        title: 'Berichtsvorschau mit Download',
        body: '```json\n{ "type": "pdf-preview", "config": { "reportId": 12, "downloadFilename": "rechnung-${params.nummer}.pdf" } }\n```',
      },
    ],
    related: ['image – Bild', 'iframe – externe Seite', 'render_report (Aktion) – PDF erzeugen'],
  },

  'workflow-status': {
    label: 'Workflow-Status',
    summary: 'Eine Run×Step-Matrix eines Workflows mit Absprung auf die Interaktionsseite.',
    overview:
      'Zeigt je Zeile einen Workflow-Lauf, je Spalte einen (gewählten) Step mit farbigem Status. `workflowSource` bündelt Workflow, Step-Auswahl und Interaktionsseite: `{ workflowId, steps?, interactionPageSlug? }`. Wartet ein Lauf an einem Step, der dem aktuellen Nutzer zugewiesen ist, wird die Zelle zum Absprung (`?runId=…`). Ein entschiedener Wartepunkt zeigt die **Entscheidung** statt „Erledigt“ — „Freigegeben“, „Zurückgegeben“ (Aufgabe), „Abgelehnt“ (Freigabe) oder „Frist abgelaufen“ —, und ein erfolgreich beendeter Lauf trägt seine jüngste Entscheidung als Ergebnis.',
    constraints: [
      'Konfiguration über `workflowSource` (ein Top-Level-`workflowId` wird nur noch als Alt-Fallback gelesen).',
      '`autoRefresh` lädt alle 15 s neu — nur für Seiten mit laufenden/wartenden Runs aktivieren.',
    ],
    examples: [
      {
        title: 'Laufübersicht mit Absprung',
        body: '```json\n{ "type": "workflow-status", "config": { "workflowSource": { "workflowId": 5, "steps": ["Prüfung", "Freigabe"], "interactionPageSlug": "freigabe" }, "autoRefresh": true } }\n```',
      },
    ],
    related: [
      'workflow-trigger – starten',
      'approval-inbox – Freigaben',
      'workflow-interaction – Interaktion',
    ],
  },

  'workflow-trigger': {
    label: 'Workflow starten',
    summary: 'Ein Button/Formular, das einen Workflow mit optionalen Start-Variablen auslöst.',
    overview:
      'Startet den Workflow `workflowId` manuell. `payloadFields` blendet Eingabefelder ein, deren Werte als Start-`vars` in den Lauf reisen; `pollStatus` verfolgt den Run-Status nach dem Start.',
    constraints: [
      '`payloadFields`-Einträge sind `{ key, label, placeholder?, defaultValue? }` — der `key` wird im Workflow zu `${vars.<key>}`. Ein `defaultValue` mit Token zeigt das Feld aufgelöst und folgt der Seite (etwa der gewählten Zeile); solange ein Token keinen Wert hat, bleibt das Feld leer.',
      'Nur der `defaultValue` eines Feldes darf `${…}`-Tokens tragen (z. B. `${page.elements.kunde.value}` oder `${flow.SCHRITT}`): Er wird **beim Start im Browser** gegen den Seiten-Kontext aufgelöst — der Workflow läuft danach mit den eingefrorenen Werten weiter. Eingetippte Werte und URL-Parameter reisen als Text: Ein getipptes `${…}` bleibt wörtlich stehen (ADR 0185).',
      '`defaultValue` belegt ein Feld vor, solange nichts eingetippt wurde; enthält es ein Token, wird es erst beim Start aufgelöst (im Eingabefeld bleibt das Token sichtbar). Wer das Feld bearbeitet, ersetzt die Vorlage durch seinen Text.',
    ],
    examples: [
      {
        title: 'Monatsabschluss mit Eingabe',
        body: '```json\n{ "type": "workflow-trigger", "config": { "workflowId": 5, "label": "Monatsabschluss", "buttonLabel": "Starten", "payloadFields": [ { "key": "MONAT", "label": "Monat", "placeholder": "2026-07" } ], "pollStatus": true } }\n```',
      },
      {
        title: 'Seitenwert als Start-Variable (Token-Vorbelegung)',
        body:
          'Der Workflow erhält `${vars.KUNDE}` mit dem aktuellen Wert des Auswahl-Elements `kunde` — aufgelöst beim Start:\n\n' +
          '```json\n{ "type": "workflow-trigger", "config": { "workflowId": 8, "label": "Angebot erstellen", "payloadFields": [ { "key": "KUNDE", "label": "Kunde", "defaultValue": "${page.elements.kunde.value}" } ] } }\n```',
      },
    ],
    related: ['workflow-status – Stand', 'button – generische Aktion'],
  },

  'approval-inbox': {
    label: 'Freigabe-Inbox',
    summary: 'Zeigt offene Genehmigungen (approval-Steps) und erlaubt Zustimmen/Ablehnen.',
    overview:
      'Die Inbox für den Workflow-`approval`-Step: Berechtigte sehen ihre offenen Entscheidungen und geben frei oder lehnen ab — der Lauf setzt entsprechend fort. `confirm` (Standard an) fragt vor der Entscheidung zurück.',
    constraints: [
      'Zeigt die wartenden Genehmigungen der App: sichtbar ab RBAC-Rolle `viewer`, die Entscheidung selbst erfordert `editor`.',
      'Nur `approval`-Wartepunkte, und davon nur die, über die der Betrachter entscheiden darf: ohne `assignTo` alle, sonst nur die ihm, einer seiner Gruppen oder einer Fachrolle der App zugewiesenen. Interaktionen (`user_interaction`) erscheinen hier nicht — sie brauchen ihre Seite mit dem Element `workflow-interaction`.',
      'Je Freigabe ein Feld für die Begründung; verlangt der Schritt sie (`requireComment`), erzwingt der Server sie.',
      'Ohne eigene Datenquelle/Konfiguration einsatzbereit — das Element zieht seine Einträge selbst.',
    ],
    examples: [
      {
        title: 'Meine Freigaben',
        body: '```json\n{ "type": "approval-inbox", "config": { "title": "Meine Freigaben", "maxEntries": 10 } }\n```',
      },
    ],
    related: ['workflow-status – Lauf-Stand', 'workflow-interaction – Datenerfassung'],
  },

  'task-list': {
    label: 'Meine Aufgaben',
    summary:
      'Die Freigaben und Aufgaben, die auf den Betrachter warten — über alle Workflows der App, mit Absprung auf die Seite des Schritts.',
    overview:
      'Listet wartende `approval`- und `user_interaction`-Schritte, die dem Betrachter zugewiesen sind: an ihn, an eine seiner Gruppen oder an eine Fachrolle der App gleichen Namens — dazu Schritte ohne Zuweisung. Ein Klick öffnet die Seite des Schritts (`pageSlug` am Schritt, sonst `pageSlug` bzw. `approvalPageSlug` des Elements) mit `?runId=`. Je Eintrag ist das Protokoll des Laufs aufklappbar: Protokollzeilen der Schritte, Entscheidungen mit Begründung, geänderte Datensätze.',
    constraints: [
      'Ohne `workflowIds` zeigt die Liste alle Workflows, die die App einbindet (über `workflow-trigger`, `workflow-status` oder diese Liste). Mit `workflowIds` bindet sie diese Workflows selbst ein — auch solche, die ein Ereignis oder ein Zeitplan startet.',
      'Sichtbar ab RBAC-Rolle `viewer`; bearbeitet wird auf der Zielseite.',
      'Das Protokoll zeigt nie Rohausgaben oder Variablen eines Laufs — die sieht nur der Admin im Monitoring.',
      'Je Eintrag: Datensatz des Laufs (wenn gebunden), Frist (rot, wenn überfällig) und wer eine Gruppenaufgabe gerade bearbeitet.',
    ],
    examples: [
      {
        title: 'Startseite eines Meisters',
        body: '```json\n{ "type": "task-list", "config": { "title": "Meine Aufgaben", "pageSlug": "aufgabe", "approvalPageSlug": "freigaben" } }\n```',
      },
    ],
    related: [
      'workflow-interaction – Seite einer Aufgabe',
      'approval-inbox – Freigaben entscheiden',
      'workflow-status – alle Läufe eines Workflows',
    ],
  },

  'workflow-interaction': {
    label: 'User-Interaktion',
    summary: 'Rendert die editierbare Interaktionsseite eines `user_interaction`-Workflow-Steps.',
    overview:
      'Die Seite einer Aufgabe (`user_interaction`-Schritt): zeigt die Felder, die der Schritt festlegt — sehen, ändern, ausfüllen, Dateien hochladen, Raster bearbeiten —, speichert Entwürfe zwischen und gibt frei oder gibt zurück. Das Ergebnis reist als `vars[outputKey]` zurück in den Lauf. Ein Schritt ohne Felder erscheint als Raster wie bisher. Daneben dürfen auf der Seite beliebige Elemente stehen: Sie lesen die Aufgabe über eine Datenquelle `workflow-task`, und Eingabe-Elemente liefern Feldwerte über `fieldRefs`.',
    constraints: [
      'Das Element erwartet den Lauf über den URL-Parameter `runId` — der Absprung kommt typischerweise aus `workflow-status` (dort `interactionPageSlug` auf diese Seite zeigen lassen).',
      'Die Zuweisung wird serverseitig erzwungen — Unbeteiligte sehen den Vorgang nicht.',
      'Auch die Eingaben prüft der Server: Nur-Lese-Spalten behalten die Werte aus dem Lauf, Zeilen kommen nur hinzu oder fallen weg, wenn der Schritt es erlaubt, und jede bearbeitbare Zelle muss ihre Regeln erfüllen (Pflicht, Zahl, Grenzen, Auswahlwerte, Muster). Was er beanstandet, markiert das Element an der Zelle.',
      'Ausgeliefert werden nur die Felder des Schritts, nie die übrigen Variablen des Laufs. Eine Datei steht nur zum Herunterladen bereit, solange die Aufgabe sie zeigt.',
      '`fieldRefs` nimmt den Wert aus dem genannten Element erst beim Absenden; das Feld erscheint dann nicht noch einmal im Formular. Geprüft wird er am Server wie jede Eingabe.',
      'Unter dem Formular ein Feld für die Begründung; verlangt der Schritt sie (`requireComment`), erzwingt der Server sie. Sie steht im Protokoll des Laufs und — mit `commentKey` — in einer Variable.',
      'Eine Gruppenaufgabe übernimmt, wer „Übernehmen“ klickt oder zuerst zwischenspeichert; danach bearbeitet nur er sie, die anderen sehen „in Bearbeitung durch …“. „Zurückgeben“ gibt sie wieder frei. Eine Frist (`dueHours` am Schritt) steht über dem Formular, rot, sobald sie verstrichen ist.',
    ],
    examples: [
      {
        title: 'Interaktionsseite',
        body: '```json\n{ "type": "workflow-interaction", "config": { "confirm": true } }\n```',
      },
      {
        title: 'Rabatt aus einem eigenen Eingabefeld',
        body: '```jsonc\n// Element „rabatt_eingabe“ (number-input) steht frei auf der Seite\n{ "type": "workflow-interaction", "config": { "fieldRefs": { "rabatt": "rabatt_eingabe" } } }\n```',
      },
      {
        title: 'Kunde der Aufgabe in einer Detailkarte',
        body: '```jsonc\n// Datenquelle der Karte: { "type": "workflow-task" } — eine Zeile mit allen Feldern\n// Text daneben: ${page.elements.aufgabe.value.kunde}\n```',
      },
    ],
    related: ['workflow-status – Absprung hierher', 'approval-inbox – reine Freigabe'],
  },

  'ai-chat': {
    label: 'KI-Chat',
    summary: 'Ein Chat-Fenster mit dem konfigurierten LLM — optional mit App-Daten als Kontext.',
    overview:
      'Eingebetteter Chat (tool-loser Streaming-Pfad). `systemPrompt` gibt Rolle/Anweisungen (token-fähig); `contextSources` reicht bis zu 10 read-only SQL-Ergebnisse als Gesprächskontext mit (`[{ type: "sql" | "external_sql", query, label?, connectorId? }]`); `model` wählt Modell/Setup aus Morfira Core (leer = Standardmodell).',
    constraints: [
      'Setzt eine konfigurierte KI der Instanz voraus (LLM-Provider/Modell bzw. Core-Setup).',
      '`contextSources`-Queries sind read-only und laufen bei jedem Gespräch — klein halten (Aggregatwerte statt Rohtabellen).',
    ],
    examples: [
      {
        title: 'Assistent mit Datenkontext',
        body: '```json\n{ "type": "ai-chat", "config": { "systemPrompt": "Du hilfst bei Rechnungsfragen.", "contextSources": [ { "type": "sql", "query": "SELECT status, count(*) AS anzahl FROM rechnungen GROUP BY status", "label": "Rechnungsstatus" } ] } }\n```',
      },
    ],
    related: ['ai-summary – Zusammenfassung', 'knowledge – Wissens-Frage'],
  },

  'solver-input': {
    label: 'Optimierung: Eingabe',
    summary:
      'Stellt die **Werte** eines Optimierungsmodells zusammen und stellt sie als ein Objekt für den `solve`-Schritt bereit.',
    overview:
      'Die Arbeitsteilung ist der Kern: **Zeilen** (Aufträge, Maschinen, Posten) kommen aus einer Datenquelle, ' +
      'die einmal verdrahtet wird (`rowBindings`); **skalare Werte** (Budget, Kapazität, Termin) gibt der ' +
      'Anwender bei jedem Lauf ein. Der zusammengesetzte Wert steht unter `${page.elements.<ref>.value}` und ' +
      'geht unverändert in den Schritt — derselbe Weg, den auch eine KI-Antwort nimmt.',
    constraints: [
      'Das Element zeigt **nur die Parameter** des Modells, nie seine Restriktionen. Der Endpunkt gibt nichts anderes her: Wer das Formular ausfüllt, soll Werte liefern, nicht erfahren, wie gerechnet wird.',
      'Das Modell muss aktiv sein. Ein inaktives meldet sich als Ladefehler — das ist gewollt, denn ein Formular zu einem gesperrten Modell führte nur in einen Schritt, der ohnehin scheitert.',
      'Zeilen, die sich nicht als JSON lesen lassen, werden weggelassen statt geraten. Der `solve`-Schritt meldet den fehlenden Pflichtparameter dann mit Fundstelle.',
    ],
    examples: [
      {
        title: 'Beispiel: Tabelle liefert die Zeilen, der Anwender das Budget',
        body: 'Eine Tabelle auf derselben Seite (`ref_name: posten`) liefert die Auswahl, das Budget kommt aus dem Formular:\n\n```jsonc\n{\n  "model": "auswahl",\n  "rowBindings": { "items": "${page.elements.posten.rows}" }\n}\n```\n\nEine Schaltfläche übergibt das Ergebnis an eine Aktion mit `solve`-Schritt: `{"$fromJson": "${page.elements.eingabe.value}"}`.',
      },
    ],
    tips: [
      'Die Beschriftungen der Felder kommen aus den Beschreibungen im Modell — wer sie dort pflegt, pflegt sie hier mit.',
      'Die Zeilenzahl unter dem Formular ist der Beleg, dass die Verdrahtung ankommt. Steht dort 0, stimmt das Token nicht.',
    ],
    related: ['solver-result – das Ergebnis zeigen', 'table – die Quelle der Zeilen'],
  },

  'solver-result': {
    label: 'Optimierung: Ergebnis',
    summary:
      'Zeigt das Ergebnis eines `solve`-Schritts: Status, Zielwert, die Lösung als Tabelle und die Engpässe.',
    overview:
      'Der **Status steht zuerst und im Klartext**, weil man einer Zahl nicht ansieht, wie belastbar sie ist: ' +
      '„beste mögliche Lösung" ist etwas anderes als „gültige Lösung gefunden". Bei den schlechten Ausgängen ' +
      'zeigt das Element mehr als beim guten — welche Bedingung sich nicht erfüllen lässt, oder welcher Wert ' +
      'nicht zum Modell passt. „Es gibt keine Lösung" allein ist für einen Anwender nutzlos.',
    constraints: [
      'Erwartet unter `source` ein Token, das ein Objekt `{ rows, metrics, explanation }` liefert — das Ergebnis eines `solve`-Schritts.',
      'Solange das Token unaufgelöst bleibt (noch kein Lauf), zeigt das Element „Noch kein Ergebnis" statt einer Fehlermeldung.',
    ],
    examples: [
      {
        title: 'Beispiel: Ergebnis einer Schaltflächen-Aktion',
        body: 'Die Schaltfläche schreibt das Ergebnis ihres Laufs über die Ergebnis-Zuordnung auf ein Element `lauf`:\n\n```jsonc\n{ "source": "${page.elements.lauf.value}", "maxRows": 50 }\n```',
      },
    ],
    tips: [
      '„Ausgelastete Grenzen" beantwortet die Frage, warum nicht mehr geht — oft die eigentliche Erkenntnis des Laufs.',
      'Bei `optimal` ist die Lösung beweisbar die beste; bei `feasible` nur eine gültige. Das Wort ist eine Zusage, keine Formulierung.',
    ],
    related: ['solver-input – die Werte zusammenstellen', 'table – freiere Darstellung der Zeilen'],
  },

  council: {
    label: 'KI-Gremium',
    summary:
      'Mehrere KI-Rollen beraten dieselbe Frage; die Seite zeigt Synthese, Einigkeit und jede Stimme einzeln.',
    overview:
      'Ruft ein **Council-Setup** aus Morfira Core auf (dort `mode: council`, Rollen und Verfahren ' +
      'werden dort konfiguriert) und stellt das Ergebnis dar: die zusammengeführte Antwort mit ' +
      'Einigkeits-Kennzahl, die Punkte mit Einigkeit und die strittigen, dann jede Rolle als eigene ' +
      'Karte mit ihrer Haltung. Ausgefallene Rollen bleiben sichtbar — ein Rat, dem eine Stimme ' +
      'fehlte, soll nicht vollständiger aussehen, als er war. Das Protokoll (jede Runde im Volltext) ' +
      'klappt darunter auf, standardmäßig nur für Administratoren.',
    constraints: [
      'Setzt ein Setup mit `mode: council` in Morfira Core voraus. Ein gewöhnliches Modell liefert nur eine Stimme; das Element meldet das als Fehler, statt eine Vergleichsansicht mit einer Spalte zu zeigen.',
      'Die Beratung läuft **auf Knopfdruck**, nicht beim Laden der Seite — jeder Lauf kostet n Rollen × m Runden LLM-Aufrufe.',
      'Es dauert. Ein Rat aus fünf Rollen über drei Runden braucht Minuten, nicht Sekunden; das Element zeigt währenddessen einen Wartezustand.',
      'Kein Streaming: Die Verbindung läuft über die OpenAI-Chat-Schnittstelle, und Cores Mitglieder-Ereignisse überleben sie nicht. Zwischenstände einzelner Rollen sind deshalb nicht sichtbar.',
      'Der Konsenswert misst Übereinstimmung, nicht Richtigkeit — fünf Stimmen können sich einig und gemeinsam falsch sein. Steht „nicht bestimmbar", konnte keine Haltung zugeordnet werden; das ist **nicht** dasselbe wie Uneinigkeit.',
    ],
    examples: [
      {
        title: 'Entscheidung von mehreren Seiten beleuchten',
        body: '```json\n{ "type": "council", "config": { "label": "Zweitmeinung", "question": "Sollen wir ${page.vorhaben} umsetzen?", "model": "@core/produktentscheidung" } }\n```',
      },
    ],
    related: [
      'ai-chat – eine Stimme im Dialog',
      'ai-summary – Verdichtung statt Beratung',
      'workflow_step council – dieselbe Beratung im Ablauf, mit Verzweigung',
    ],
  },

  agent: {
    label: 'Agent',
    summary:
      'Ein Agent des Core arbeitet auf der Seite: Die Person gibt ihm eine Aufgabe, sieht seine Schritte, kann ihn abbrechen und erfährt, wenn etwas auf eine Freigabe wartet.',
    overview:
      'Startet einen **Agenten aus Morfira Core** — angelegt unter *KI & Wissen › Agenten* oder im ' +
      'Agenten-Arbeitsplatz der App — mit Werkzeugen, Unteragenten, Wissen und Freigaben. Während er ' +
      'arbeitet, zeigt das Element, **welcher** Agent gerade dran ist und **welches** Werkzeug er nutzt ' +
      '(nie die Daten darin); ein Knopf bricht den Lauf sofort ab. Will der Agent etwas nach außen tun, ' +
      'wartet das als Freigabe in der *Aufsicht* bei der Person, die den Agenten verantwortet — das ' +
      'Element sagt es. Zwei Modi: **Chat** — die Person beschreibt die Aufgabe selbst; **Auftrag** — ein ' +
      'Knopf startet den festen Auftrag aus der Konfiguration, eine Eingabe der Person wird angehängt. ' +
      'Darunter klappen die letzten Läufe auf (die eigenen; App-Verwalter sehen alle). Nach einem ' +
      'Lauf fragt das Element „War das hilfreich?“: Daumen hoch oder runter gibt dem Ergebnis eine ' +
      'Rückmeldung, derselbe Daumen nimmt sie zurück. Sie zählt für den Agenten, nie für die Person.',
    constraints: [
      'Setzt Morfira Core mit der Agenten-Brücke voraus (Core ADR-086). Ohne Core meldet das Element das, statt still nichts zu tun.',
      '**Agent, Auftrag und Variablen** liest der Server ausschließlich aus der Konfiguration — aus dem Browser reist nur die Eingabe. Variablen setzt er nur, soweit der Agent sie freigibt.',
      'Der Lauf geschieht **im Auftrag** der angemeldeten Person: Er steht im Nachweis des Core als „gestartet von“ und zählt gegen ihr KI-Kontingent (Art „Agent des Core“). Schließt sie die Seite, endet der Lauf mit.',
      'Ein pausierter Agent und der Not-Aus sperren den Knopf; das Element sagt, warum.',
    ],
    examples: [
      {
        title: 'Wochenbericht auf Knopfdruck',
        body: '```json\n{ "type": "agent", "config": { "label": "Wochenbericht", "agent": "berichte", "mode": "auftrag", "instruction": "Erstelle den Wochenbericht für ${app.FIRMA} aus den Aufträgen dieser Woche.", "buttonLabel": "Bericht erstellen" } }\n```',
      },
    ],
    related: [
      'ai-chat – ein Modell ohne Werkzeuge im Gespräch',
      'council – mehrere Rollen beraten, ohne Werkzeuge',
      'agent-workspace – Agenten bauen und testen',
    ],
  },

  'agent-workspace': {
    label: 'Agenten-Arbeitsplatz',
    summary:
      'Agenten des Core bauen, testen und beobachten — links die Hierarchie, rechts der gewählte Agent mit Reitern statt JSON.',
    overview:
      'Zeigt die Agenten, die die angemeldete Person sehen darf, als Baum (Unteragenten eingerückt; ' +
      '⏸ pausiert, ⏱ läuft nach Zeitplan, 💡 ein Vorschlag für die Arbeitsanweisung wartet). Ein Agent ' +
      'öffnet sich mit den Reitern **Steckbrief**, **Anweisung**, **Werkzeuge** (aus dem Katalog des ' +
      'Core; rot = wirkt nach außen und wartet immer auf eine Freigabe, für andere lässt sich die ' +
      'Freigabe zusätzlich verlangen; ganze MCP-Server; *Werkzeuge dieser App anschließen*), **Wissen & ' +
      'Team**, **Zeitplan & Grenzen**, **Ausgabe** (Feld-Editor für das Ausgabe-Schema), **Parameter** ' +
      '(welche Variablen Schritte, Elemente und persönliche Ableitungen setzen dürfen: fest, Auswahl, ' +
      'frei), **Testlauf** (live, abbrechbar; als **Probelauf** denkt und liest der Agent wie sonst, ' +
      'und was er ändern würde, wird mit Werkzeug und Argumenten aufgelistet statt getan — keine ' +
      'Freigabe, keine Vorlage in einer App, kein Gedächtnis-Eintrag) und **Läufe** (mit ' +
      'Werkzeug-Kette und der Rückmeldung am Ergebnis; „Wiederholen …“ startet einen Lauf mit geänderter Aufgabe neu, und der neue ' +
      'Lauf verweist auf den alten — das darf auch, wer den Lauf nur verantwortet oder gestartet hat). ' +
      'Ein Team-Agent mit Verantwortlichem kann diesen **fragen**, statt zu raten: Sein Lauf endet mit ' +
      'der Frage, sie erscheint in der **Aufsicht** und in der Glocke, und die Antwort setzt die Arbeit ' +
      'in einem neuen Lauf fort. Der Steckbrief nennt, wie weit der Agent von selbst handelt, und ' +
      'welche Werkzeuge nach außen wirken. **Geführt einrichten** legt einen Agenten in vier Schritten an: Ziel aus einer ' +
      'Vorlage (Mahnlauf, Bestellvorschlag, Wochenbericht), Werkzeuge der App anschließen, Zeitplan ' +
      'wählen, Probelauf ansehen — erst danach schaltet die Person den Zeitplan ein. **Wer was darf, ' +
      'entscheidet der Server:** Administratoren alles; App-Verwalter die Agenten ihrer App; jede Person ' +
      'ihre persönlichen Agenten — und, wenn der Administrator es erlaubt, das Ableiten eines eigenen ' +
      'Agenten aus einer **Vorlage**. Denselben Arbeitsplatz gibt es ohne Element unter **/agenten**.',
    constraints: [
      'Setzt Morfira Core mit der Agenten-Brücke voraus (Core ADR-086).',
      'Einen Zeitplan schalten nur Menschen ein — ein Agent mit Zeitplan braucht einen Verantwortlichen.',
      'Die Kategorie eines Werkzeugs (Freigabe ja/nein) legt der Core fest; hier lässt sich Freigabe nur **zusätzlich** verlangen.',
      'Ein Probelauf arbeitet mit dem echten Modell und liest echte Daten — er kostet Kontingent, zählt aber nicht in die Kennzahlen des Agenten.',
      'Das Modell eines Agenten vergibt ein Administrator; ohne Modell lässt sich ein Agent anlegen und vorbereiten, aber nicht laufen lassen.',
    ],
    examples: [
      {
        title: 'Agenten einer App auf ihrer Verwaltungsseite',
        body: '```json\n{ "type": "agent-workspace", "config": { "app": "dach" } }\n```',
      },
    ],
    related: [
      'agent – einen Agenten auf einer Seite laufen lassen',
      'agent-overview – was die Agenten tun und was ansteht',
    ],
  },

  'agent-overview': {
    label: 'Agenten-Übersicht',
    summary:
      'Eine Kachel je Agent: Zustand, letzter und nächster Lauf, was wartet, Tageslimit — mit Pausieren und Abbrechen.',
    overview:
      'Zeigt die Agenten des Core, die die angemeldete Person **verantwortet oder verwaltet**, als ' +
      'Kacheln. Jede Kachel nennt den Zustand (aktiv, pausiert, aus), wie weit der Agent von selbst ' +
      'handelt (liest nur, schlägt vor, handelt mit Freigabe, handelt nach Regeln — abgeleitet aus ' +
      'seinen Werkzeugen und Regeln, nicht einstellbar), den letzten Lauf mit seinem ' +
      'Ausgang, den nächsten Lauf, der von selbst startet, die Läufe im Zeitraum mit dem Anteil der ' +
      'Eingriffe, offene Aufgaben und das Tageslimit. Der Punkt links oben fasst es zusammen: rot nach ' +
      'einem fehlgeschlagenen Lauf, gelb, wenn eine Freigabe oder eine Rückfrage wartet oder der Agent ' +
      'pausiert ist, sonst ' +
      'grün; Kacheln, die jemanden brauchen, stehen vorn.\n\n' +
      '**Was man von hier tut:** einen Agenten **pausieren** oder fortsetzen — auch wer ihn nur ' +
      'verantwortet, hält so seinen Zeitplan an —, einen **laufenden Lauf abbrechen** und in den ' +
      '**Arbeitsplatz** springen. Wartet eine Freigabe oder eine Rückfrage des Agenten, führt die ' +
      'Kachel in die **Aufsicht**: Entschieden und geantwortet wird dort — eine Freigabe auch mit ' +
      'korrigierten Werten —, gebaut im Arbeitsplatz. Dieses Element zeigt und hält an. Hat ein Mensch ' +
      'dasselbe Werkzeug oft freigegeben und nie abgelehnt, schlägt die Kachel eine Freigabe-Regel ' +
      'vor und führt zu den Regeln des Agenten; anlegen und die Bedingungen setzen muss man sie ' +
      'selbst. Die Rückmeldungen auf seine Ergebnisse (hilfreich oder nicht) stehen ebenfalls dort.\n\n' +
      '**Auswahl als Wert:** Ein Klick auf den Namen wählt den Agenten; er steht dann in ' +
      '`${page.elements.<ref>.value.agent}`. Eine Tabelle mit der Datenquelle `agent-runs` und diesem ' +
      'Token als `agent` zeigt daneben seine Läufe — ohne Auswahl die aller Agenten.\n\n' +
      'Die Seite **Seiten verwalten** legt mit „Agenten-Cockpit“ eine fertige Seite an: Kennzahlen, ' +
      'diese Übersicht, Läufe je Tag und die letzten Läufe.',
    constraints: [
      'Wer was sieht, entscheidet der Server bei jedem Aufruf: Agenten, die die Person verantwortet oder deren App sie verwaltet, und ihr eigener persönlicher Agent. Wer nichts davon ist, sieht keine Kachel.',
      'Abbrechen kann, wer den Lauf gestartet hat oder den Agenten verantwortet — der Verwalter der App sieht, dass etwas läuft, bricht es aber nicht ab.',
      'Der nächste Lauf steht nur da, wo wirklich einer startet: Zeitplan an, Agent aktiv und nicht pausiert, kein Not-Aus.',
      'Starten lässt sich ein Agent hier nicht — ein Lauf braucht einen Auftrag; dafür gibt es das Element `agent`.',
      'Setzt Morfira Core mit den Kennzahlen der Agenten voraus (Core ADR-113). Ohne Core bleibt das Element leer und sagt das.',
    ],
    examples: [
      {
        title: 'Die Agenten dieser App, daneben die Läufe des gewählten',
        body:
          '```jsonc\n' +
          '{ "element_type": "agent-overview", "ref_name": "agenten", "config": { "scope": "app", "days": 30 } }\n' +
          '{ "element_type": "table",\n' +
          '  "data_source": { "type": "agent-runs", "agent": "${page.elements.agenten.value.agent}", "days": 14 } }\n' +
          '```',
      },
    ],
    related: [
      'agent-workspace – Agenten bauen und testen',
      'agent – einen Agenten auf einer Seite laufen lassen',
    ],
  },

  knowledge: {
    label: 'Wissens-Frage',
    summary: 'Beantwortet Fragen auf Basis hinterlegten Wissens (RAG in Morfira Core).',
    overview:
      'Stellt Fragen gegen ein RAG-Setup aus Morfira Core (`knowledgeBase`; leer = instanzweites Standardmodell) und zeigt die Antwort. `uploadActionId` erlaubt optional das Einreichen neuer Dokumente in die Wissensbasis über eine Aktion.',
    constraints: [
      'Die Wissensbasis lebt in Morfira Core — befüllt über dessen Ingestion (bzw. die `uploadActionId`-Aktion), nicht über die Datenquelle des Elements.',
      'Die Antwort erscheint als Markdown. Zitiert sie eine Fundstelle als `[1]`, wird daraus ein Link — mit **Fundstelle verlinken auf** an die Notiz **und** den Abschnitt (`section=`), den der Notiz-Editor anspringt. Eine Datei-Quelle bleibt ohne Link; eine Nummer, die es nicht gibt, bleibt Text.',
      'Mit **Bewerten über Aktion** (`feedbackActionId`) stehen unter jeder Antwort 👍/👎. 👎 fragt „Was stimmt nicht?“ und, gibt es eine Belegnotiz, „Wie wäre es richtig?“ — nur mit dieser Angabe legt Core einen **Vorschlag an der Notiz** an, eingefügt am Ende des zitierten Abschnitts. Die Aktion ruft Cores `/api/v1/notes/answer-feedback` über einen Connector mit `forwardEndUser`.',
    ],
    examples: [
      {
        title: 'Handbuch-Frage',
        body: '```json\n{ "type": "knowledge", "config": { "title": "Frage zum Handbuch", "temperature": 0.2 } }\n```',
      },
    ],
    related: ['ai-chat – freier Chat', 'ai-summary – Zusammenfassung'],
  },

  'ai-summary': {
    label: 'KI-Zusammenfassung',
    summary: 'Fasst angebundene Daten automatisch als Text zusammen — der Dashboard-Kommentar.',
    overview:
      'Verdichtet die `contextSources` (read-only SQL, identisch zum KI-Chat) zu einer kurzen Zusammenfassung. `prompt` ist der konkrete Auftrag, `systemPrompt` die Rolle; `autoGenerate` (Standard) erzeugt beim Laden, `refreshOnDataChange` zusätzlich bei Filter-Änderungen.',
    constraints: [
      'Der Auftrag heißt `prompt` (nicht `promptTemplate`); die Daten kommen aus `contextSources`, nicht aus dem Reiter „Daten".',
      '`refreshOnDataChange` löst je Filter-Änderung einen LLM-Aufruf aus — mit Bedacht aktivieren (Kosten/Latenz).',
    ],
    examples: [
      {
        title: 'Datenkommentar',
        body: '```json\n{ "type": "ai-summary", "config": { "prompt": "Fasse die heutige Performance in 3 Sätzen zusammen.", "contextSources": [ { "type": "sql", "query": "SELECT region, sum(umsatz) AS umsatz FROM verkaeufe GROUP BY region", "label": "Umsatz je Region" } ] } }\n```',
      },
    ],
    related: ['ai-chat – Dialog', 'knowledge – Wissensbasis', 'kpi – nackte Zahlen'],
  },
  // ── Added 2026-08-20 (ADR 0082) ─────────────────────────────────────────────
  // These six types had an `.md` file but no spec — so the generator skipped them,
  // and their parameter table stayed at the state in which it was last made by hand.
  // That was noticed only when the slot switch invalidated their group names: 54 of
  // 60 files followed along, six kept claiming “(Gruppe: Allgemein)”. The guard checked only
  // *that* a file is there — not that it is generated.

  input: {
    label: 'Textfeld',
    summary:
      'Ein freies Text-Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.',
    overview:
      'Publiziert den eingegebenen Text unter dem **Referenznamen** des Elements — Datenquellen anderer Elemente konsumieren ihn als `${page.elements.<ref>.value}` und laden bei Änderung automatisch neu (Dependency-Graph). Die Eingabe ist **entprellt** (`debounceMs`), damit nicht jeder Tastenschlag eine Abfrage auslöst.',
    constraints: [
      'Ohne gesetzten Referenznamen (Eigenschaften-Panel) ist der Wert für andere Elemente unerreichbar.',
      'Mit `autoApply` (Standard) lädt jede Änderung abhängige Elemente nach der Verzögerung neu; innerhalb eines `form`-Elements erst beim „Anwenden".',
      'Der Wert reist als **Text** — für Zahlen-Vergleiche das `number-input` nutzen.',
      'Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.',
      'Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm. Ein leeres Feld lässt sie warten, bis etwas eingetragen ist.',
      "**Leeres Suchfeld zeigt alles:** In einer SQL-Quelle den Wert mit Rückfallwert schreiben — `${page.elements.suche.value|}` (nach dem `|` steht der Wert bei leerem Feld, hier ein Leerstring) — und die Bedingung so bauen: `WHERE (${page.elements.suche.value|} = '' OR name ILIKE '%' || ${page.elements.suche.value|} || '%')`. Ohne Rückfallwert bleibt der Platzhalter in der Abfrage stehen. **Kein** Leerzeichen als Standardwert setzen: Es verdeckt den Platzhaltertext.",
    ],
    examples: [
      {
        title: 'Namenssuche (Referenzname `suche`)',
        body: '```json\n{ "type": "input", "config": { "label": "Suche", "placeholder": "Name…", "debounceMs": 400 } }\n```\n\nEine Datenquelle filtert dann mit `WHERE name ILIKE ${page.elements.suche.value}` bzw. hängt den Wert an einen relativen API-Pfad (`?q=${page.elements.suche.value}`).',
      },
      {
        title: 'EAN per Kamera scannen (Wareneingang, Abschrift, Inventur)',
        body: '```json\n{ "type": "input", "config": { "label": "EAN", "placeholder": "Scannen oder eintippen", "scan": "barcode", "submitRef": "artikel_suchen" } }\n```\n\nNeben dem Feld steht ein Kamera-Knopf. Ein erkannter Code (EAN, UPC, Code 128/39, ITF, QR) steht danach im Feld und löst `submitRef` aus — wie ein Hand-Scanner, der nach dem Code Enter sendet. Geht in Chrome und Edge auf Android, ChromeOS und macOS; auf dem iPad, in Firefox und unter Windows erscheint kein Knopf, das Feld (und ein Hand-Scanner) bleibt, wie es war.',
      },
    ],
    related: ['number-input – Zahlenfilter', 'toggle – Ja/Nein-Filter', 'dropdown – Auswahlfilter'],
  },

  'number-input': {
    label: 'Zahlenfeld',
    summary:
      'Ein numerisches Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.',
    overview:
      'Wie das Textfeld, aber für Zahlen: publiziert den Wert unter dem **Referenznamen** (`${page.elements.<ref>.value}`), entprellt (`debounceMs`). `min`/`max`/`step` steuern das native Zahlenfeld.',
    constraints: [
      'Ohne gesetzten Referenznamen ist der Wert für andere Elemente unerreichbar.',
      'Der Wert reist als Text-Repräsentation der Zahl — in SQL/Filtern ggf. casten.',
      '`min`/`max` begrenzen die Eingabe im Feld, erzwingen aber keine serverseitige Validierung.',
      'Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.',
      'Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm. Ein leeres Feld lässt sie warten, bis etwas eingetragen ist.',
    ],
    examples: [
      {
        title: 'Mindestbetrag (Referenzname `min_betrag`)',
        body: '```json\n{ "type": "number-input", "config": { "label": "Mindestbetrag", "min": 0, "step": 100 } }\n```\n\nEine Datenquelle filtert dann mit `WHERE betrag >= ${page.elements.min_betrag.value}`.',
      },
    ],
    related: ['input – Textfilter', 'toggle – Ja/Nein-Filter', 'date-range – Von/Bis'],
  },

  toggle: {
    label: 'Umschalter',
    summary: 'Ein Ja/Nein-Schalter, dessen Wert andere Elemente über den Referenznamen filtert.',
    overview:
      'Publiziert je nach Zustand `onValue` bzw. `offValue` unter dem **Referenznamen** des Elements — Datenquellen anderer Elemente konsumieren den Wert als `${page.elements.<ref>.value}` und laden bei Änderung sofort neu (Dependency-Graph). Mit leerem `offValue` (Standard) bedeutet „aus" **kein Filter**.',
    constraints: [
      'Ohne gesetzten Referenznamen ist der Wert für andere Elemente unerreichbar.',
      '`onValue`/`offValue` reisen als Text — z. B. `"true"`/`""` oder `"active"`/`"all"`, passend zur Ziel-API/Query.',
      'Innerhalb eines `form`-Elements wirkt die Änderung erst beim „Anwenden".',
      'Der Anfangszustand wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit `onValue` bzw. `offValue` — außer der Wert ist leer, dann warten sie bis zum ersten Umschalten.',
    ],
    examples: [
      {
        title: '„Nur aktive" (Referenzname `nur_aktiv`)',
        body: '```json\n{ "type": "toggle", "config": { "label": "Nur aktive", "onValue": "true", "offValue": "" } }\n```\n\nEine API-Datenquelle hängt den Wert an: `?active=${page.elements.nur_aktiv.value}` — leer lässt den Filter weg.',
      },
    ],
    related: ['dropdown – Auswahlfilter', 'input – Textfilter', 'status – Zustandsanzeige'],
  },

  'json-field': {
    label: 'JSON-Feld',
    summary:
      'Ein editierbares JSON-/Code-Feld (CodeMirror) mit Syntax-Highlight und Fehleranzeige.',
    overview:
      'Ein CodeMirror-Editor für JSON: publiziert den eingegebenen **Text** unter dem Referenznamen des Elements — eine Aktion (z. B. ein Konfigurations-`PUT` gegen eine externe API) konsumiert ihn als `${page.elements.<ref>.value}`. Ungültiges JSON wird unter dem Editor angezeigt (der Rohtext wird dennoch publiziert — die Prüfung ist beratend). Für **Formulare** gibt es den passenden `record-form`-Feldtyp `json`, der den Wert beim Absenden in ein Objekt parst.',
    constraints: [
      'Ohne gesetzten Referenznamen ist der Wert für Aktionen/andere Elemente unerreichbar.',
      'Der publizierte Wert ist **Text** — die konsumierende Aktion sendet ihn als JSON-String (bzw. bettet ihn in einen `body` ein).',
      '`autoApply` ist standardmäßig **aus** (JSON-Editoren sind selten Live-Filter); eingeschaltet lädt nur **gültiges** JSON abhängige Elemente neu.',
      'Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm.',
    ],
    examples: [
      {
        title: 'Plugin-Konfiguration (Referenzname `plugin_config`)',
        body: '```json\n{ "type": "json-field", "config": { "label": "Konfiguration (JSON)", "height": "220px" } }\n```\n\nEine Aktion sendet den Wert dann im Body: `{"config": ${page.elements.plugin_config.value}}` an die Ziel-API.',
      },
    ],
    related: [
      'json – schreibgeschützte JSON-Baumansicht',
      'record-form – Feldtyp `json` zum Bearbeiten eines JSON-Felds im Formular',
      'sql-editor – Code-Editor für SQL',
    ],
  },

  dialog: {
    label: 'Dialog / Drawer',
    summary:
      'Ein Modal- oder Drawer-Fenster, das eingebettete Kind-Elemente über den Event-Bus ein- und ausblendet.',
    overview:
      'Rendert seine Kind-Elemente (Element-IDs in `config.children`, wie beim `container`) in einem Overlay — zentriert (`variant: modal`) oder als seitliches Panel (`variant: drawer`). Geöffnet und geschlossen wird über den **Event-Bus**: ein Button oder eine Tabellen-Row-Action feuert per `emit_event` den konfigurierten `openEvent`; ein optionaler `closeEvent` schließt ihn wieder. Backdrop-Klick, Escape und das ×-Symbol schließen ebenfalls. Solange geschlossen, rendert das Element nichts.',
    constraints: [
      'Nebeneinander: `slotSpan` (1–12, Zwölftel der Fachbreite) **am Kind** setzen, z. B. ISBN 8 + Knopf 4, Autor 6 + Verlag 4 + Jahr 2. Ohne `slotSpan` steht jedes Kind voll breit in seiner Zeile; in einem schmalen Fach rücken die Kinder von selbst untereinander (ADR 0370).',
      'Die Kind-Elemente müssen auf der Seite existieren, dürfen aber **nicht zusätzlich im Layout** platziert werden (sonst erscheinen sie doppelt) — genau wie Container-Kinder.',
      'Zum Öffnen braucht es einen Auslöser: ein `button`/Row-Action mit `emit_event` und `eventName = openEvent`.',
      '„Schließen bei Erfolg": die Submit-Aktion des inneren Formulars emittiert per `emit_event`-Step den `closeEvent`.',
    ],
    examples: [
      {
        title: 'Bearbeiten-Drawer (Referenzname `edit_dialog`)',
        body: '```json\n{ "type": "dialog", "config": { "title": "Bearbeiten", "variant": "drawer", "openEvent": "open-edit", "closeEvent": "saved", "children": [42] } }\n```\n\nEin Button mit `action.type = emit_event` und `eventName = open-edit` öffnet ihn; die Submit-Aktion des Formulars emittiert `saved` und schließt ihn. Ein Formular, das direkt in die Tabelle schreibt (ohne Aktion), schließt ihn mit `successEvent: "saved"` (ADR 0304).',
      },
    ],
    related: [
      'container – Layout-Gruppe (immer sichtbar)',
      'button – Auslöser über `emit_event`',
      'record-form – typischer Inhalt eines Bearbeiten-Dialogs',
    ],
  },

  'note-editor': {
    label: 'Notiz-Editor',
    summary:
      'Markdown schreiben mit Live-Vorschau, `[[`-Vervollständigung für Verweise und automatischem Speichern.',
    overview:
      'Ein Markdown-Arbeitsplatz für längere Texte: links der Editor (Syntax-Hervorhebung, weicher Zeilenumbruch), rechts optional die gerenderte Vorschau. Der Text kommt aus der **Datenquelle** des Elements und wird über eine konfigurierte **Aktion** zurückgeschrieben — nach einer Tipppause automatisch, per Knopf oder mit Strg/`Cmd`+`S` sofort. Das Element ist bewusst nicht auf eine bestimmte API verdrahtet: Es liest ein Textfeld und ruft eine Aktion auf.',
    constraints: [
      'Ohne **Speicher-Aktion** ist der Editor eine reine Ansicht — Änderungen bleiben im Browser.',
      'Die Datenquelle sollte **eine** Zeile liefern (den bearbeiteten Datensatz); gelesen wird die erste.',
      'Das Versionsfeld (falls gesetzt) reist als optimistische Sperre mit — die Aktion muss den Konflikt behandeln.',
      '**Titel-Spalte**, **Weitere Angaben** und **Sichtbarkeits-Spalte** bilden den Kopf über dem Editor: welche Notiz offen ist, wo sie liegt und ob nur ihr Autor sie sieht.',
      'Mit **Verweis öffnet** werden `[[Verweise]]` in der Vorschau zu Links (Zeilen aus **Titel aus Element**); einen Titel ohne Notiz zeigt die Vorschau gestrichelt. Ein YAML-Kopf (`---` … `---`) erscheint dort als Eigenschaften-Kasten statt als Überschrift.',
      'Meldet die Speicher-Aktion `index_error` (gespeichert, Suche noch nicht nachgezogen), steht „Gespeichert – Suche und Fragen werden gleich nachgezogen“ da, kein Fehler.',
      'Mit **Anhang-Connector** (`attachmentConnector`) hängt der Knopf **Anhang** Bilder, PDFs und Textdateien an die Notiz — ebenso Einfügen (Strg+V) und Hineinziehen. Der Verweis `![[name]]` steht danach an der Cursorposition; ein Bild aus der Zwischenablage bekommt einen datierten Namen, damit es kein früheres ersetzt.',
      'Auf dem Telefon wechseln **Schreiben** und **Vorschau** als Reiter; beim Öffnen einer Notiz springt die Seite zum Editor. `?focus=<Name des Elements>` in der Adresse setzt den Cursor ans Ende — etwa nach „Anlegen“.',
      'Die **Formatierungsleiste** schreibt per Klick dieselben Markdown-Zeichen, die man sonst tippt (Überschrift, Fett, Listen, Aufgaben, Zitat, Verweis, Tabelle, Trennlinie); ein zweiter Klick nimmt das Format wieder weg. Strg+B/Strg+I gehen auch. `[[Titel#` schlägt die Überschriften der Ziel-Notiz vor (Feld **Überschriften-Feld** der Zeilen aus **Titel aus Element**), `[[#` die der offenen Notiz; in der Vorschau führt `[[Titel#Abschnitt]]` zur Notiz „Titel“ an den Abschnitt.',
      'Mit **KI-Hilfe** (`aiAssist`) steht über dem Text der Knopf **KI**: glätten, gliedern, kürzen, in Schritte umwandeln, aus Stichpunkten Text, als Tabelle, übersetzen, weiterschreiben, ein freier Auftrag und **Was fehlt?** (die KI stellt Fragen, statt zu erfinden; die Fragen lassen sich als Abschnitt „Offene Fragen“ anhängen). Gearbeitet wird an der Markierung, ohne Markierung an der ganzen Notiz ohne YAML-Kopf. Das Ergebnis kommt **immer als Vergleich** und wird erst mit **Übernehmen** eingesetzt — wie getippt, also mit Rückgängig und automatischem Speichern; fehlen im Vorschlag Verweise oder Einbettungen, warnt der Vergleich. Prompt und Modell (`aiModel`) liegen am Server; es gelten Kontingent und Datenschutz wie bei jeder KI (Art „Schreibhilfe“ im KI-Verbrauch). Mit einer **Vorschlags-Aktion** (`proposeActionId`, ADR 0351) kommt **Vervollständigen …** dazu: Die KI stellt die Fragen, die die Notiz offenlässt, die Person beantwortet sie, und die Antworten gehen — angehängt unter „Nachgefragt (Datum)“, in ihren Worten — als **Änderungsvorschlag** an die Notiz; übernommen wird er von der Zuständigen. Ungespeicherter Text wird vorher gespeichert.',
      '`?section=<Überschrift>` in der Adresse springt an den Abschnitt: Der Cursor steht auf der Überschrift, die Vorschau scrollt dorthin und hebt sie kurz hervor. So kommen Fundstellen einer Wissens-Antwort und Abschnittsverweise `[[Titel#Abschnitt]]` an der zitierten Stelle an.',
    ],
    examples: [
      {
        title: 'Notiz bearbeiten, automatisch gespeichert',
        body: '```json\n{\n  "type": "note-editor",\n  "config": {\n    "valueField": "body_md",\n    "idField": "id",\n    "versionField": "version",\n    "saveActionId": 42,\n    "saveDebounceMs": 2000\n  }\n}\n```',
      },
    ],
    related: [
      'markdown – schreibgeschützte Markdown-Anzeige',
      'knowledge – Wissensansicht mit Suche',
      'record-form – Formular für kurze Felder',
    ],
  },
};
