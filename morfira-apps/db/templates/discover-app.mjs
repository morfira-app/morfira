/**
 * The learning app “Morfira entdecken” (discover Morfira) as a bundle literal — included by seed-templates.mjs.
 * Own file because, with six pages, it is larger than any domain template.
 */

const lay = (items, gridCols = 12) => ({
  default: { version: 3, gridCols, rowHeight: 60, gap: 8, items },
});
const it = (elementId, x, y, w, h) => ({ elementId, x, y, w, h });
const md = (...lines) => lines.join('\n');

/** Explanation box on the left, live building blocks on the right — the pattern of every page of this app. */
const erklaerung = (content, sortOrder = 0) => ({
  element_type: 'markdown',
  config: { content },
  sort_order: sortOrder,
});

const MONATE = [
  { monat: 'Feb', umsatz: 98200, plan: 100000, auftraege: 31 },
  { monat: 'Mär', umsatz: 112500, plan: 105000, auftraege: 38 },
  { monat: 'Apr', umsatz: 104800, plan: 105000, auftraege: 34 },
  { monat: 'Mai', umsatz: 121300, plan: 110000, auftraege: 41 },
  { monat: 'Jun', umsatz: 117900, plan: 115000, auftraege: 39 },
  { monat: 'Jul', umsatz: 131600, plan: 120000, auftraege: 45 },
  { monat: 'Aug', umsatz: 128400, plan: 125000, auftraege: 43 },
];

export const discover = {
  morfiraExport: 1,
  application: {
    slug: 'entdecken',
    name: 'Morfira entdecken',
    meta: { description: 'Die Bausteine der Plattform an lebenden Beispielen — mit Bauanleitung.' },
  },
  recordSchemas: [
    {
      collection: 'entdecken_aufgaben',
      fields: [
        { name: 'titel', label: 'Aufgabe', type: 'text', required: true },
        { name: 'zustaendig', label: 'Zuständig', type: 'text' },
        { name: 'status', label: 'Status', type: 'select', options: ['Offen', 'In Arbeit', 'Fertig'], default: 'Offen' },
        { name: 'faellig_am', label: 'Fällig am', type: 'date' },
        { name: 'aufwand', label: 'Aufwand (h)', type: 'number' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'entdecken_aufgaben',
      rows: [
        { titel: 'Angebot Meier GmbH erstellen', zustaendig: 'Vogt', status: 'In Arbeit', faellig_am: '2026-08-18', aufwand: 3 },
        { titel: 'Lieferantenbewertung Q3', zustaendig: 'Weber', status: 'Offen', faellig_am: '2026-09-01', aufwand: 6 },
        { titel: 'Wartung Kompressor K-3', zustaendig: 'Ruf', status: 'Fertig', faellig_am: '2026-08-03', aufwand: 2 },
        { titel: 'Backup-Wiederherstellung testen', zustaendig: 'Adam', status: 'Offen', faellig_am: '2026-08-31', aufwand: 4 },
        { titel: 'Preisliste 2027 kalkulieren', zustaendig: 'Kolb', status: 'In Arbeit', faellig_am: '2026-09-15', aufwand: 12 },
        { titel: 'Messestand buchen', zustaendig: 'Vogt', status: 'Offen', faellig_am: '2026-09-30', aufwand: 5 },
        { titel: 'Inventur vorbereiten', zustaendig: 'Ruf', status: 'Offen', faellig_am: '2026-11-02', aufwand: 8 },
        { titel: 'Schulung Vertragsrecht buchen', zustaendig: 'Weber', status: 'Fertig', faellig_am: '2026-08-08', aufwand: 1 },
      ],
    },
  ],
  pages: [
    // ── 1. Start ────────────────────────────────────────────────────────────
    {
      slug: 'start',
      sortOrder: 0,
      meta: {
        title: 'Start',
        pageType: 'standard',
        heading: 'Morfira entdecken',
        help: md(
          '## Wofür ist diese App?',
          '',
          'Sie ist ein **begehbares Beispiel**. Jede Seite zeigt eine Familie von Bausteinen',
          'mit echten Daten — und daneben steht, wie sie gebaut ist.',
          '',
          '## So lernen Sie am schnellsten',
          '',
          '1. Seite ansehen.',
          '2. Den Erklärkasten lesen.',
          '3. Auf **Seiten-Builder** wechseln und dieselbe Seite im Editor öffnen.',
          '4. Etwas ändern und speichern.',
          '',
          'Sie können hier nichts kaputt machen: Die App lässt sich über',
          '**Verwaltung → Werkszustand** jederzeit auf den Auslieferungsstand zurücksetzen.'
        ),
      },
      elements: [
        erklaerung(
          md(
            '## Willkommen',
            '',
            'Diese App ist ein **begehbares Beispiel**. Jede Seite zeigt Bausteine mit echten Daten —',
            'und erklärt daneben, wie sie gebaut sind.',
            '',
            '### Das mentale Modell',
            '',
            '| Begriff | Bedeutung |',
            '|---|---|',
            '| **App** | Ein abgegrenzter Anwendungsfall — was in der Seitenleiste steht. |',
            '| **Seite** | Eine Ansicht innerhalb der App. |',
            '| **Element** | Ein Baustein auf einer Seite: Tabelle, Diagramm, Formular … |',
            '| **Datenquelle** | Woher ein Element seine Werte holt: Datensätze, SQL, API, statisch. |',
            '| **Aktion** | Was auf Knopfdruck passiert — als Ablauf aus Schritten. |',
            '| **Workflow** | Dasselbe app-übergreifend, mit Zeitplan und Freigaben. |',
            '',
            '### Wo Sie was finden',
            '',
            '- **Bauen:** in der Seitenleiste unter *Seiten-Builder*.',
            '- **Nachschlagen:** Buch-Symbol oben rechts → **Hilfe-Center** (jeder Baustein erklärt).',
            '- **Bauen lassen:** Funken-Symbol oben rechts → der KI-Assistent baut auf Zuruf.',
            '',
            '> Nichts hier ist heilig. Ändern Sie etwas — der Werkszustand holt alles zurück.'
          )
        ),
        {
          element_type: 'markdown',
          config: {
            content: md(
              '### Der Rundgang',
              '',
              '1. **Listen & Tabellen** — das Arbeitspferd jeder App',
              '2. **Kennzahlen** — Zahlen auf einen Blick',
              '3. **Diagramme** — Verläufe und Anteile',
              '4. **Formulare** — Daten erfassen und ändern',
              '5. **Weitere Ansichten** — Kanban, Kalender, Zeitachse',
              '',
              'Nehmen Sie die Seiten der Reihe nach — sie bauen aufeinander auf.'
            ),
          },
          sort_order: 1,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 9), it(1, 8, 0, 4, 9)]),
    },

    // ── 2. Listen & Tabellen ────────────────────────────────────────────────
    {
      slug: 'tabellen',
      sortOrder: 1,
      meta: {
        title: '1 · Listen & Tabellen',
        pageType: 'standard',
        heading: 'Listen & Tabellen',
        help: md(
          '## Was Sie hier sehen',
          '',
          'Eine `table` mit echten Datensätzen aus dem App-Datenspeicher.',
          '',
          '## Zum Ausprobieren',
          '',
          '- In der **Filterzeile** unter den Überschriften einen Zuständigen wählen.',
          '- Auf **Aufwand** klicken — die Summenzeile unten rechnet nur die gefilterten Zeilen.',
          '- Eine Spalte am Rand **breiter ziehen**; die Breite wird pro Nutzer gemerkt.',
          '- **CSV-Export** in der Werkzeugleiste.'
        ),
      },
      elements: [
        erklaerung(
          md(
            '## Die Tabelle',
            '',
            'Das meistgenutzte Element. Rechts sehen Sie sie in Aktion.',
            '',
            '### So ist sie gebaut',
            '',
            '**Datenquelle** (Reiter *Daten*) — die Datensätze der Tabelle `entdecken_aufgaben`:',
            '',
            '```json',
            '{ "type": "record", "collection": "entdecken_aufgaben", "orderBy": "faellig_am", "orderDir": "asc" }',
            '```',
            '',
            '**Spalten** — jede mit Feld und Überschrift, optional mit Filter, Formatierung und Summe:',
            '',
            '```json',
            '{ "field": "aufwand", "title": "Aufwand (h)", "align": "right", "footer": "sum" }',
            '```',
            '',
            '**Zeilenfarben** — eine Regel je Bedingung:',
            '',
            '```json',
            '{ "field": "status", "op": "==", "value": "Fertig", "style": "green" }',
            '```',
            '',
            '> Alle Optionen stehen im **Hilfe-Center** unter *Seiten-Elemente → Tabelle*.'
          )
        ),
        {
          element_type: 'table',
          ref_name: 'aufgabentabelle',
          config: {
            columns: [
              { field: 'titel', title: 'Aufgabe', filter: { type: 'text' } },
              { field: 'zustaendig', title: 'Zuständig', width: 130, filter: { type: 'select' } },
              { field: 'status', title: 'Status', width: 120, filter: { type: 'select' } },
              {
                field: 'faellig_am',
                title: 'Fällig am',
                width: 130,
                formatter: { type: 'datetime', params: { dateStyle: 'medium' } },
              },
              { field: 'aufwand', title: 'Aufwand (h)', width: 120, align: 'right', footer: 'sum' },
            ],
            options: {
              pagination: true,
              pageSize: 10,
              striped: true,
              exportCsv: true,
              resizableColumns: true,
              layoutPersist: true,
              rowFormat: [
                { field: 'status', op: '==', value: 'Fertig', style: 'green' },
                { field: 'status', op: '==', value: 'In Arbeit', style: 'yellow' },
              ],
            },
          },
          data_source: {
            type: 'record',
            collection: 'entdecken_aufgaben',
            orderBy: 'faellig_am',
            orderDir: 'asc',
          },
          sort_order: 1,
        },
      ],
      layouts: lay([it(0, 0, 0, 5, 10), it(1, 5, 0, 7, 10)]),
    },

    // ── 3. Kennzahlen ───────────────────────────────────────────────────────
    {
      slug: 'kennzahlen',
      sortOrder: 2,
      meta: {
        title: '2 · Kennzahlen',
        pageType: 'dashboard',
        heading: 'Kennzahlen',
        help: md(
          '## Was Sie hier sehen',
          '',
          'Vier Arten, eine Zahl zu zeigen — Kachel, Skala, Balken und Mini-Verlauf.',
          '',
          '## Die Regel dahinter',
          '',
          'Kennzahl-Elemente lesen **eine Zeile** aus ihrer Datenquelle und daraus **eine Spalte**',
          '(`valueColumn`). Liefert die Quelle mehrere Zeilen, zählt die erste.',
          '',
          '`sparkline` ist die Ausnahme: Sie braucht mehrere Zeilen — sie zeichnet ja einen Verlauf.'
        ),
      },
      elements: [
        erklaerung(
          md(
            '## Zahlen zeigen',
            '',
            'Vier Elemente, vier Zwecke:',
            '',
            '- **kpi** — die nackte Zahl mit Trend und Ampelfarbe',
            '- **gauge** — ein Wert auf einer Skala (Auslastung, Zielerreichung)',
            '- **progress** — Fortschritt in Prozent',
            '- **sparkline** — der Verlauf im Kleinformat',
            '',
            '### Gemeinsames Muster',
            '',
            'Die Quelle liefert eine Zeile, `valueColumn` benennt die Spalte:',
            '',
            '```json',
            '{ "label": "Umsatz laufender Monat", "valueColumn": "wert", "suffix": " €" }',
            '```',
            '',
            '### Ampelfarben',
            '',
            'Schwellen färben den Wert ab dem jeweiligen Betrag:',
            '',
            '```json',
            '[ { "value": 0, "color": "#ef4444" }, { "value": 95, "color": "#22c55e" } ]',
            '```',
            '',
            '> Die Zahlen rechts stehen fest in der Konfiguration (*statische* Datenquelle).',
            '> Für echte Werte im Reiter *Daten* auf **SQL** oder **Datensätze** umstellen.'
          )
        ),
        {
          element_type: 'kpi',
          config: {
            label: 'Umsatz laufender Monat',
            valueColumn: 'wert',
            suffix: ' €',
            trendColumn: 'delta',
          },
          data_source: { type: 'static', staticData: [{ wert: 128400, delta: 6.4 }] },
          sort_order: 1,
        },
        {
          element_type: 'gauge',
          config: {
            valueColumn: 'wert',
            min: 0,
            max: 100,
            unit: '%',
            label: 'Auslastung Produktion',
            thresholds: [
              { value: 0, color: '#22c55e' },
              { value: 85, color: '#ef4444' },
            ],
          },
          data_source: { type: 'static', staticData: [{ wert: 78 }] },
          sort_order: 2,
        },
        {
          element_type: 'progress',
          config: { valueColumn: 'wert', max: 100, showValue: true, unit: '%' },
          data_source: { type: 'static', staticData: [{ wert: 62 }] },
          sort_order: 3,
        },
        {
          element_type: 'sparkline',
          config: { valueColumn: 'umsatz', variant: 'area', label: 'Umsatz 7 Monate' },
          data_source: { type: 'static', staticData: MONATE },
          sort_order: 4,
        },
      ],
      layouts: lay([
        it(0, 0, 0, 5, 10),
        it(1, 5, 0, 4, 2),
        it(2, 9, 0, 3, 4),
        it(3, 5, 2, 4, 2),
        it(4, 5, 4, 7, 3),
      ]),
    },

    // ── 4. Diagramme ────────────────────────────────────────────────────────
    {
      slug: 'diagramme',
      sortOrder: 3,
      meta: {
        title: '3 · Diagramme',
        pageType: 'dashboard',
        heading: 'Diagramme',
        help: md(
          '## Was Sie hier sehen',
          '',
          'Dasselbe Zahlenmaterial als Balken, Linie und Kreis.',
          '',
          '## Die Regel dahinter',
          '',
          '`labelColumn` bestimmt die Beschriftung (die x-Achse), `datasetColumns` die Reihen.',
          'Es gibt **keine** `valueColumn` — auch eine einzelne Reihe steht in `datasetColumns`.',
          '',
          'Beim Kreisdiagramm wird nur die **erste** Reihe gezeichnet.'
        ),
      },
      elements: [
        erklaerung(
          md(
            '## Verläufe und Anteile',
            '',
            'Ein Element, vier Darstellungen — `chartType` entscheidet:',
            '`bar`, `line`, `pie`, `doughnut`.',
            '',
            '### So ist es gebaut',
            '',
            '```json',
            '{',
            '  "chartType": "bar",',
            '  "labelColumn": "monat",',
            '  "datasetColumns": [',
            '    { "field": "umsatz", "label": "Umsatz", "color": "#6366f1" },',
            '    { "field": "plan", "label": "Plan", "color": "#94a3b8" }',
            '  ]',
            '}',
            '```',
            '',
            '### Häufigster Fehlgriff',
            '',
            'Eine `valueColumn` gibt es hier nicht. Auch **eine** Reihe wird als Liste',
            'in `datasetColumns` angegeben — sonst bleibt das Diagramm leer.',
            '',
            '> Die drei Diagramme rechts teilen sich dieselben Beispielzahlen.'
          )
        ),
        {
          element_type: 'chart',
          config: {
            chartType: 'bar',
            labelColumn: 'monat',
            datasetColumns: [
              { field: 'umsatz', label: 'Umsatz', color: '#6366f1' },
              { field: 'plan', label: 'Plan', color: '#94a3b8' },
            ],
          },
          data_source: { type: 'static', staticData: MONATE },
          sort_order: 1,
        },
        {
          element_type: 'chart',
          config: {
            chartType: 'line',
            labelColumn: 'monat',
            datasetColumns: [{ field: 'auftraege', label: 'Aufträge', color: '#10b981' }],
          },
          data_source: { type: 'static', staticData: MONATE },
          sort_order: 2,
        },
        {
          element_type: 'chart',
          config: {
            chartType: 'doughnut',
            labelColumn: 'monat',
            datasetColumns: [{ field: 'umsatz', label: 'Umsatz' }],
          },
          data_source: { type: 'static', staticData: MONATE },
          sort_order: 3,
        },
      ],
      layouts: lay([it(0, 0, 0, 5, 11), it(1, 5, 0, 7, 4), it(2, 5, 4, 7, 4), it(3, 5, 8, 7, 3)]),
    },

    // ── 5. Formulare ────────────────────────────────────────────────────────
    {
      slug: 'formulare',
      sortOrder: 4,
      meta: {
        title: '4 · Formulare',
        pageType: 'form',
        heading: 'Daten erfassen',
        help: md(
          '## Was Sie hier sehen',
          '',
          'Ein `record-form`, das seine Felder **aus dem Datenmodell** erzeugt — nicht aus einer',
          'zweiten Feldliste in der Element-Konfiguration.',
          '',
          '## Zum Ausprobieren',
          '',
          'Legen Sie eine Aufgabe an. Sie erscheint sofort in der Tabelle darunter, weil das',
          'Formular per `reloadRefs` sagt, welches Element danach neu laden soll.',
          '',
          'Ihre Testdaten verschwinden beim Zurücksetzen auf den Werkszustand nicht — der',
          'setzt die **Konfiguration** zurück, nicht die Daten. Löschen Sie sie bei Bedarf',
          'unter *Verwaltung → Daten*.'
        ),
      },
      elements: [
        erklaerung(
          md(
            '## Vom Feld zum Datensatz',
            '',
            'Das Formular kennt seine Felder aus dem **Collection-Schema** — Typ, Pflicht,',
            'Auswahlwerte stehen einmal im Datenmodell und gelten überall.',
            '',
            '### So ist es gebaut',
            '',
            '```json',
            '{ "collection": "entdecken_aufgaben", "successMessage": "Gespeichert.", "reloadRefs": "aufgabenliste" }',
            '```',
            '',
            'Mehr braucht es nicht: `collection` bestimmt, wohin geschrieben wird,',
            '`reloadRefs` nennt die Elemente, die danach neu laden.',
            '',
            '> **Achtung:** `reloadRefs` wirkt nur **innerhalb derselben Seite**. Liegt die Liste auf',
            '> einer anderen Seite, läuft der Verweis ins Leere — dort lädt die Tabelle beim',
            '> Aufrufen ohnehin frisch.',
            '',
            '### Das Datenmodell dahinter',
            '',
            'Zu sehen unter **Verwaltung → Datenmodell**: `titel` (Text, Pflicht),',
            '`zustaendig` (Text), `status` (Auswahl), `faellig_am` (Datum), `aufwand` (Zahl).',
            'Ein neues Feld dort erscheint ohne weiteres Zutun im Formular.',
            '',
            '> Zum **Bearbeiten** statt Anlegen bekommt das Formular eine Datenquelle, die',
            '> genau einen Datensatz lädt — dann schaltet es selbst auf „Aktualisieren".'
          )
        ),
        {
          element_type: 'record-form',
          config: {
            collection: 'entdecken_aufgaben',
            successMessage: 'Aufgabe gespeichert.',
            reloadRefs: 'aufgabenliste',
          },
          sort_order: 1,
        },
        {
          element_type: 'table',
          ref_name: 'aufgabenliste',
          config: {
            columns: [
              { field: 'titel', title: 'Aufgabe' },
              { field: 'zustaendig', title: 'Zuständig', width: 130 },
              { field: 'status', title: 'Status', width: 120 },
            ],
            options: { pagination: true, pageSize: 5, compact: true, striped: true },
          },
          data_source: {
            type: 'record',
            collection: 'entdecken_aufgaben',
            orderBy: 'faellig_am',
            orderDir: 'asc',
          },
          sort_order: 2,
        },
      ],
      layouts: lay([it(0, 0, 0, 5, 11), it(1, 5, 0, 7, 6), it(2, 5, 6, 7, 5)]),
    },

    // ── 6. Weitere Ansichten ────────────────────────────────────────────────
    {
      slug: 'ansichten',
      sortOrder: 5,
      meta: {
        title: '5 · Weitere Ansichten',
        pageType: 'standard',
        heading: 'Dieselben Daten, drei Blickwinkel',
        help: md(
          '## Was Sie hier sehen',
          '',
          '**Dieselbe Tabelle** wie auf Seite 1 — als Kanban-Brett, Kalender und Zeitachse.',
          '',
          '## Der Punkt dieser Seite',
          '',
          'Die Ansicht ist eine Frage der Darstellung, nicht der Datenhaltung. Sie brauchen keine',
          'Kopie der Daten für eine zweite Sicht: Jedes Element bekommt dieselbe Datenquelle und',
          'sagt nur, welche Spalte welche Rolle spielt.'
        ),
      },
      elements: [
        erklaerung(
          md(
            '## Eine Datenquelle, drei Ansichten',
            '',
            'Alle drei Elemente rechts lesen dieselbe Tabelle wie die Tabelle auf Seite 1.',
            'Unterschiedlich ist nur, welche Spalte welche Rolle bekommt:',
            '',
            '**Kanban** — Spalten aus einem Statusfeld:',
            '',
            '```json',
            '{ "groupColumn": "status", "titleColumn": "titel", "columns": ["Offen", "In Arbeit", "Fertig"] }',
            '```',
            '',
            '**Kalender** — ein Datumsfeld bestimmt den Tag:',
            '',
            '```json',
            '{ "dateColumn": "faellig_am", "titleColumn": "titel" }',
            '```',
            '',
            '**Zeitachse** — chronologisch statt kalendarisch:',
            '',
            '```json',
            '{ "dateColumn": "faellig_am", "titleColumn": "titel", "descriptionColumn": "zustaendig" }',
            '```',
            '',
            '> Und weiter? Das **Hilfe-Center** listet alle Bausteine — darunter Pivot-Tabelle,',
            '> Tabellenkalkulation, Baum, Sankey-Diagramm und die KI-Elemente.'
          )
        ),
        {
          element_type: 'kanban',
          config: {
            groupColumn: 'status',
            titleColumn: 'titel',
            columns: ['Offen', 'In Arbeit', 'Fertig'],
          },
          data_source: { type: 'record', collection: 'entdecken_aufgaben' },
          sort_order: 1,
        },
        {
          element_type: 'calendar',
          config: { dateColumn: 'faellig_am', titleColumn: 'titel' },
          data_source: { type: 'record', collection: 'entdecken_aufgaben' },
          sort_order: 2,
        },
        {
          element_type: 'timeline',
          config: {
            dateColumn: 'faellig_am',
            titleColumn: 'titel',
            descriptionColumn: 'zustaendig',
          },
          data_source: {
            type: 'record',
            collection: 'entdecken_aufgaben',
            orderBy: 'faellig_am',
            orderDir: 'asc',
          },
          sort_order: 3,
        },
      ],
      layouts: lay([it(0, 0, 0, 5, 14), it(1, 5, 0, 7, 5), it(2, 5, 5, 7, 5), it(3, 5, 10, 7, 4)]),
    },
  ],
};
