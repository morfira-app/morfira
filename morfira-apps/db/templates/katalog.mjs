/**
 * The **factory templates** (ADR 0067) — the list the seed script writes into a migration, readable here
 * without side effects: the seed script (`seed-templates.mjs`), the translators' tool
 * (`vorlagen-texte.mjs`) and the guards import it.
 *
 * Each entry: `name` (German — the migrations find their row by it, the gallery translates it via
 * `templates.catalog.<slug>`), `slug` (the same key: name in lowercase, umlauts spelled out, other
 * characters as `-`; it also names the translation files `i18n/<slug>.json` and
 * `i18n/content/<slug>.json`), `description`, `bundle`.
 *
 * The bundles here are German. Their translation is not part of the source — some of them are
 * regenerated from live apps and would lose anything written into them. It lives in two files, and
 * `shipped.mjs` puts the three together:
 * - `i18n/<slug>.json` — the texts of pages, data model and sample rows, as
 *   `{ "<json pointer>": { "de": "…", "en": "…" } }`, laid over the bundle as `$i18n` nodes
 *   (Mehrsprachigkeit AP5d, ADR 0026). A text whose German changed is refused instead of shipped stale.
 * - `i18n/content/<slug>.json` — what the app compares, stores and says, as `{ "<German>": "<English>" }`
 *   (ADR 0640): the bundle carries it as a table, applied when an app is created.
 */
import { existsSync, readFileSync } from 'node:fs';
import { discover } from './discover-app.mjs';
import { architekturbuero } from './architekturbuero.mjs';
import { dorfladen } from './dorfladen.mjs';
import { dachdeckerei } from './dachdeckerei.mjs';
import { elektroHandwerk } from './elektro-handwerk.mjs';
import { galabau } from './galabau.mjs';
import { handwerkRechnungen } from './handwerk-rechnungen.mjs';

const lay = (items, gridCols = 12) => ({
  default: { version: 3, gridCols, rowHeight: 60, gap: 8, items },
});
const it = (elementId, x, y, w, h) => ({ elementId, x, y, w, h });

// ── 1. Kontaktverwaltung ─────────────────────────────────────────────────────
const kontakte = {
  morfiraExport: 1,
  application: {
    slug: 'kontakte',
    name: 'Kontaktverwaltung',
    meta: { description: 'Kunden- und Lieferantenkontakte an einer Stelle.' },
  },
  recordSchemas: [
    {
      collection: 'kontakte',
      keyField: 'nummer',
      fields: [
        { name: 'nummer', label: 'Nummer', type: 'text', required: true, unique: true },
        { name: 'firma', label: 'Firma', type: 'text', required: true },
        { name: 'ansprechpartner', label: 'Ansprechpartner', type: 'text' },
        { name: 'email', label: 'E-Mail', type: 'text' },
        { name: 'telefon', label: 'Telefon', type: 'text' },
        { name: 'ort', label: 'Ort', type: 'text' },
        {
          name: 'typ',
          label: 'Typ',
          type: 'select',
          options: ['Kunde', 'Lieferant', 'Partner'],
          default: 'Kunde',
        },
        { name: 'aktiv', label: 'Aktiv', type: 'boolean', default: true },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'kontakte',
      keyField: 'nummer',
      rows: [
        { nummer: 'K-1001', firma: 'Meier Maschinenbau GmbH', ansprechpartner: 'Sabine Vogt', email: 'vogt@meier-maschinenbau.example', telefon: '0221 445566', ort: 'Köln', typ: 'Kunde', aktiv: true },
        { nummer: 'K-1002', firma: 'Nordlicht Elektro AG', ansprechpartner: 'Jonas Brehm', email: 'brehm@nordlicht.example', telefon: '040 778899', ort: 'Hamburg', typ: 'Kunde', aktiv: true },
        { nummer: 'K-1003', firma: 'Steinmann Bau KG', ansprechpartner: 'Petra Kolb', email: 'kolb@steinmann-bau.example', telefon: '0911 223344', ort: 'Nürnberg', typ: 'Kunde', aktiv: false },
        { nummer: 'L-2001', firma: 'Rohstoff Direkt GmbH', ansprechpartner: 'Ali Yildirim', email: 'yildirim@rohstoff-direkt.example', telefon: '0231 998877', ort: 'Dortmund', typ: 'Lieferant', aktiv: true },
        { nummer: 'L-2002', firma: 'Präzisionsteile Weber', ansprechpartner: 'Marie Weber', email: 'info@weber-praezision.example', telefon: '07031 445511', ort: 'Böblingen', typ: 'Lieferant', aktiv: true },
        { nummer: 'L-2003', firma: 'Verpackung Süd e.K.', ansprechpartner: 'Thomas Ruf', email: 'ruf@verpackung-sued.example', telefon: '089 334455', ort: 'München', typ: 'Lieferant', aktiv: true },
        { nummer: 'P-3001', firma: 'Kanzlei Hoffmann & Partner', ansprechpartner: 'Dr. Lena Hoffmann', email: 'hoffmann@kanzlei-hp.example', telefon: '030 556677', ort: 'Berlin', typ: 'Partner', aktiv: true },
        { nummer: 'P-3002', firma: 'IT-Service Rheinland', ansprechpartner: 'Kevin Adam', email: 'adam@it-rheinland.example', telefon: '0228 112233', ort: 'Bonn', typ: 'Partner', aktiv: true },
        { nummer: 'K-1004', firma: 'Gartenwelt Krause', ansprechpartner: 'Uwe Krause', email: 'krause@gartenwelt.example', telefon: '0341 667788', ort: 'Leipzig', typ: 'Kunde', aktiv: true },
        { nummer: 'K-1005', firma: 'Feinkost Bertani', ansprechpartner: 'Giulia Bertani', email: 'bertani@feinkost.example', telefon: '0711 889900', ort: 'Stuttgart', typ: 'Kunde', aktiv: true },
      ],
    },
  ],
  pages: [
    {
      slug: 'kontakte',
      sortOrder: 0,
      meta: {
        title: 'Kontakte',
        pageType: 'standard',
        heading: 'Kontakte',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Die Liste aller Kontakte — Kunden, Lieferanten und Partner.',
          '',
          '## Bedienung',
          '',
          '- **Suchen** über das Feld oben rechts in der Tabelle.',
          '- **Filtern** je Spalte über die Filterzeile (z. B. nur Lieferanten).',
          '- **Sortieren** per Klick auf eine Spaltenüberschrift.',
          '- **Exportieren** als CSV über die Werkzeugleiste.',
          '',
          'Neue Kontakte legen Sie auf der Seite **Kontakt anlegen** an.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'kontaktliste',
          config: {
            columns: [
              { field: 'nummer', title: 'Nummer', width: 110 },
              { field: 'firma', title: 'Firma', filter: { type: 'text' } },
              { field: 'ansprechpartner', title: 'Ansprechpartner' },
              { field: 'ort', title: 'Ort', filter: { type: 'text' } },
              { field: 'typ', title: 'Typ', width: 120, filter: { type: 'select' } },
              { field: 'email', title: 'E-Mail' },
              { field: 'telefon', title: 'Telefon', width: 150 },
            ],
            options: {
              pagination: true,
              pageSize: 25,
              striped: true,
              exportCsv: true,
              layoutPersist: true,
              resizableColumns: true,
            },
          },
          data_source: { type: 'record', collection: 'kontakte', orderBy: 'firma', orderDir: 'asc' },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 8)]),
    },
    {
      slug: 'neu',
      sortOrder: 1,
      meta: {
        title: 'Kontakt anlegen',
        pageType: 'form',
        heading: 'Kontakt anlegen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Hier legen Sie einen neuen Kontakt an.',
          '',
          '## Hinweise',
          '',
          '- **Nummer** und **Firma** sind Pflichtfelder.',
          '- Die Nummer ist der Schlüssel des Datensatzes und muss eindeutig sein',
          '  (Konvention im Beispiel: `K-` Kunde, `L-` Lieferant, `P-` Partner).',
          '- Nach dem Speichern erscheint der Kontakt in der Liste **Kontakte**.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'kontaktformular',
          config: { collection: 'kontakte', successMessage: 'Kontakt gespeichert.' },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 8)]),
    },
  ],
};

// ── 2. Urlaubsantrag ─────────────────────────────────────────────────────────
const urlaub = {
  morfiraExport: 1,
  application: {
    slug: 'urlaubsantrag',
    name: 'Urlaubsantrag',
    meta: { description: 'Urlaub beantragen und den Bearbeitungsstand verfolgen.' },
  },
  recordSchemas: [
    {
      collection: 'urlaubsantraege',
      fields: [
        { name: 'mitarbeiter', label: 'Mitarbeiter', type: 'text', required: true },
        { name: 'abteilung', label: 'Abteilung', type: 'text' },
        { name: 'von', label: 'Von', type: 'date', required: true },
        { name: 'bis', label: 'Bis', type: 'date', required: true },
        { name: 'tage', label: 'Arbeitstage', type: 'number' },
        {
          name: 'art',
          label: 'Art',
          type: 'select',
          options: ['Erholungsurlaub', 'Sonderurlaub', 'Unbezahlt'],
          default: 'Erholungsurlaub',
        },
        {
          name: 'status',
          label: 'Status',
          type: 'select',
          options: ['Eingereicht', 'Genehmigt', 'Abgelehnt'],
          default: 'Eingereicht',
        },
        { name: 'bemerkung', label: 'Bemerkung', type: 'text' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'urlaubsantraege',
      rows: [
        { mitarbeiter: 'Sabine Vogt', abteilung: 'Vertrieb', von: '2026-08-24', bis: '2026-09-04', tage: 10, art: 'Erholungsurlaub', status: 'Genehmigt', bemerkung: '' },
        { mitarbeiter: 'Jonas Brehm', abteilung: 'Produktion', von: '2026-09-07', bis: '2026-09-11', tage: 5, art: 'Erholungsurlaub', status: 'Eingereicht', bemerkung: 'Vertretung geklärt' },
        { mitarbeiter: 'Petra Kolb', abteilung: 'Buchhaltung', von: '2026-08-18', bis: '2026-08-19', tage: 2, art: 'Sonderurlaub', status: 'Genehmigt', bemerkung: 'Umzug' },
        { mitarbeiter: 'Kevin Adam', abteilung: 'IT', von: '2026-10-05', bis: '2026-10-16', tage: 10, art: 'Erholungsurlaub', status: 'Eingereicht', bemerkung: '' },
        { mitarbeiter: 'Marie Weber', abteilung: 'Einkauf', von: '2026-07-20', bis: '2026-07-31', tage: 10, art: 'Erholungsurlaub', status: 'Abgelehnt', bemerkung: 'Kollision mit Inventur' },
        { mitarbeiter: 'Thomas Ruf', abteilung: 'Lager', von: '2026-12-22', bis: '2026-12-31', tage: 6, art: 'Erholungsurlaub', status: 'Eingereicht', bemerkung: 'Weihnachten' },
      ],
    },
  ],
  pages: [
    {
      slug: 'uebersicht',
      sortOrder: 0,
      meta: {
        title: 'Übersicht',
        pageType: 'standard',
        heading: 'Urlaubsanträge',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Alle Urlaubsanträge mit ihrem Bearbeitungsstand.',
          '',
          '## Farben',
          '',
          '- **Grün** — genehmigt',
          '- **Rot** — abgelehnt',
          '- ohne Farbe — noch nicht entschieden',
          '',
          '## Und die Genehmigung?',
          '',
          'Diese Vorlage bildet den Antrag und die Übersicht ab. Für eine echte Freigabe-Strecke',
          'ergänzen Sie einen **Workflow** mit einem `approval`-Schritt und tragen die Entscheidung',
          'in das Feld *Status* zurück — siehe Hilfe-Center, Eintrag „Genehmigung".',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'antragsliste',
          config: {
            columns: [
              { field: 'mitarbeiter', title: 'Mitarbeiter', filter: { type: 'text' } },
              { field: 'abteilung', title: 'Abteilung', filter: { type: 'select' } },
              { field: 'von', title: 'Von', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'bis', title: 'Bis', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'tage', title: 'Tage', width: 90, align: 'right', footer: 'sum' },
              { field: 'art', title: 'Art', filter: { type: 'select' } },
              { field: 'status', title: 'Status', width: 130, filter: { type: 'select' } },
            ],
            options: {
              pagination: true,
              pageSize: 25,
              striped: true,
              exportCsv: true,
              rowFormat: [
                { field: 'status', op: '==', value: 'Genehmigt', style: 'green' },
                { field: 'status', op: '==', value: 'Abgelehnt', style: 'red' },
              ],
            },
          },
          data_source: {
            type: 'record',
            collection: 'urlaubsantraege',
            orderBy: 'von',
            orderDir: 'desc',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 8)]),
    },
    {
      slug: 'antrag',
      sortOrder: 1,
      meta: {
        title: 'Antrag stellen',
        pageType: 'form',
        heading: 'Urlaub beantragen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Hier stellen Sie einen Urlaubsantrag.',
          '',
          '## Hinweise',
          '',
          '- **Von**, **Bis** und **Mitarbeiter** sind Pflichtfelder.',
          '- **Arbeitstage** bitte ohne Wochenenden und Feiertage zählen.',
          '- Der Status steht nach dem Absenden auf *Eingereicht*.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'antragsformular',
          config: {
            collection: 'urlaubsantraege',
            successMessage: 'Antrag eingereicht.',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 8)]),
    },
  ],
};

// ── 3. Wartungs-Checkliste ───────────────────────────────────────────────────
const wartung = {
  morfiraExport: 1,
  application: {
    slug: 'wartung',
    name: 'Wartungs-Checkliste',
    meta: { description: 'Wiederkehrende Wartungen je Anlage dokumentieren.' },
  },
  recordSchemas: [
    {
      collection: 'wartungen',
      fields: [
        { name: 'anlage', label: 'Anlage', type: 'text', required: true },
        { name: 'standort', label: 'Standort', type: 'text' },
        { name: 'taetigkeit', label: 'Tätigkeit', type: 'text', required: true },
        { name: 'intervall', label: 'Intervall', type: 'select', options: ['monatlich', 'quartalsweise', 'halbjährlich', 'jährlich'] },
        { name: 'faellig_am', label: 'Fällig am', type: 'date' },
        { name: 'erledigt_am', label: 'Erledigt am', type: 'date' },
        { name: 'geprueft_von', label: 'Geprüft von', type: 'text' },
        { name: 'befund', label: 'Befund', type: 'select', options: ['in Ordnung', 'Mangel', 'offen'], default: 'offen' },
        { name: 'bemerkung', label: 'Bemerkung', type: 'text' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'wartungen',
      rows: [
        { anlage: 'Drehmaschine DM-01', standort: 'Halle 1', taetigkeit: 'Schmierung Spindel', intervall: 'monatlich', faellig_am: '2026-08-15', erledigt_am: '2026-08-14', geprueft_von: 'Ruf', befund: 'in Ordnung', bemerkung: '' },
        { anlage: 'Drehmaschine DM-01', standort: 'Halle 1', taetigkeit: 'Sichtprüfung Verkleidung', intervall: 'quartalsweise', faellig_am: '2026-09-30', erledigt_am: '', geprueft_von: '', befund: 'offen', bemerkung: '' },
        { anlage: 'Kompressor K-3', standort: 'Halle 2', taetigkeit: 'Filterwechsel', intervall: 'halbjährlich', faellig_am: '2026-08-01', erledigt_am: '2026-08-03', geprueft_von: 'Adam', befund: 'Mangel', bemerkung: 'Dichtung porös, Ersatz bestellt' },
        { anlage: 'Kompressor K-3', standort: 'Halle 2', taetigkeit: 'Druckprüfung', intervall: 'jährlich', faellig_am: '2026-11-15', erledigt_am: '', geprueft_von: '', befund: 'offen', bemerkung: '' },
        { anlage: 'Gabelstapler GS-2', standort: 'Lager', taetigkeit: 'UVV-Prüfung', intervall: 'jährlich', faellig_am: '2026-09-01', erledigt_am: '', geprueft_von: '', befund: 'offen', bemerkung: 'Termin mit Prüfdienst offen' },
        { anlage: 'Gabelstapler GS-2', standort: 'Lager', taetigkeit: 'Batteriewasser prüfen', intervall: 'monatlich', faellig_am: '2026-08-20', erledigt_am: '2026-08-19', geprueft_von: 'Ruf', befund: 'in Ordnung', bemerkung: '' },
        { anlage: 'Lüftung Büro', standort: 'Verwaltung', taetigkeit: 'Filterwechsel', intervall: 'halbjährlich', faellig_am: '2026-10-01', erledigt_am: '', geprueft_von: '', befund: 'offen', bemerkung: '' },
      ],
    },
  ],
  pages: [
    {
      slug: 'plan',
      sortOrder: 0,
      meta: {
        title: 'Wartungsplan',
        pageType: 'standard',
        heading: 'Wartungsplan',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Alle Wartungsaufgaben, gruppiert nach Anlage.',
          '',
          '## Bedienung',
          '',
          '- Gruppen lassen sich zu- und aufklappen.',
          '- **Rot** markiert sind Aufgaben mit Befund *Mangel*.',
          '- Erledigte Wartungen tragen Sie über **Wartung erfassen** ein.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'wartungsliste',
          config: {
            columns: [
              { field: 'taetigkeit', title: 'Tätigkeit' },
              { field: 'standort', title: 'Standort', width: 130, filter: { type: 'select' } },
              { field: 'intervall', title: 'Intervall', width: 140, filter: { type: 'select' } },
              { field: 'faellig_am', title: 'Fällig am', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'erledigt_am', title: 'Erledigt am', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'geprueft_von', title: 'Geprüft von', width: 130 },
              { field: 'befund', title: 'Befund', width: 120, filter: { type: 'select' } },
            ],
            options: {
              groupBy: 'anlage',
              groupStartOpen: true,
              striped: true,
              exportCsv: true,
              rowFormat: [
                { field: 'befund', op: '==', value: 'Mangel', style: 'red' },
                { field: 'befund', op: '==', value: 'in Ordnung', style: 'green' },
              ],
            },
          },
          data_source: {
            type: 'record',
            collection: 'wartungen',
            orderBy: 'faellig_am',
            orderDir: 'asc',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 9)]),
    },
    {
      slug: 'erfassen',
      sortOrder: 1,
      meta: {
        title: 'Wartung erfassen',
        pageType: 'form',
        heading: 'Wartung erfassen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Eine durchgeführte oder geplante Wartung eintragen.',
          '',
          '## Hinweise',
          '',
          '- **Anlage** und **Tätigkeit** sind Pflichtfelder.',
          '- Solange *Erledigt am* leer ist, gilt die Aufgabe als offen.',
          '- Bei Befund *Mangel* bitte die Bemerkung ausfüllen — sie ist die Übergabe an die Instandhaltung.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'wartungsformular',
          config: {
            collection: 'wartungen',
            successMessage: 'Wartung gespeichert.',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 9)]),
    },
  ],
};

// ── 4. Inventar ──────────────────────────────────────────────────────────────
const inventar = {
  morfiraExport: 1,
  application: {
    slug: 'inventar',
    name: 'Inventar',
    meta: { description: 'Anlagen und Geräte mit Wert, Standort und Zustand.' },
  },
  recordSchemas: [
    {
      collection: 'inventar',
      keyField: 'inventarnummer',
      fields: [
        { name: 'inventarnummer', label: 'Inventarnummer', type: 'text', required: true, unique: true },
        { name: 'bezeichnung', label: 'Bezeichnung', type: 'text', required: true },
        { name: 'kategorie', label: 'Kategorie', type: 'select', options: ['IT', 'Maschine', 'Fahrzeug', 'Mobiliar'] },
        { name: 'standort', label: 'Standort', type: 'text' },
        { name: 'anschaffung', label: 'Anschaffung', type: 'date' },
        { name: 'wert', label: 'Wert', type: 'number' },
        { name: 'zustand', label: 'Zustand', type: 'select', options: ['neu', 'gut', 'gebraucht', 'defekt'], default: 'gut' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'inventar',
      keyField: 'inventarnummer',
      rows: [
        { inventarnummer: 'INV-0001', bezeichnung: 'Notebook Dell Latitude', kategorie: 'IT', standort: 'Verwaltung', anschaffung: '2025-03-12', wert: 1450, zustand: 'gut' },
        { inventarnummer: 'INV-0002', bezeichnung: 'Notebook Lenovo ThinkPad', kategorie: 'IT', standort: 'Vertrieb', anschaffung: '2024-11-05', wert: 1380, zustand: 'gut' },
        { inventarnummer: 'INV-0003', bezeichnung: 'Drehmaschine DM-01', kategorie: 'Maschine', standort: 'Halle 1', anschaffung: '2019-06-01', wert: 48000, zustand: 'gebraucht' },
        { inventarnummer: 'INV-0004', bezeichnung: 'Kompressor K-3', kategorie: 'Maschine', standort: 'Halle 2', anschaffung: '2021-02-18', wert: 12500, zustand: 'gut' },
        { inventarnummer: 'INV-0005', bezeichnung: 'Gabelstapler GS-2', kategorie: 'Fahrzeug', standort: 'Lager', anschaffung: '2022-09-30', wert: 26400, zustand: 'gut' },
        { inventarnummer: 'INV-0006', bezeichnung: 'Transporter VW Crafter', kategorie: 'Fahrzeug', standort: 'Hof', anschaffung: '2023-04-20', wert: 38900, zustand: 'gut' },
        { inventarnummer: 'INV-0007', bezeichnung: 'Besprechungstisch', kategorie: 'Mobiliar', standort: 'Verwaltung', anschaffung: '2020-01-15', wert: 890, zustand: 'gut' },
        { inventarnummer: 'INV-0008', bezeichnung: 'Etikettendrucker Zebra', kategorie: 'IT', standort: 'Lager', anschaffung: '2024-07-08', wert: 620, zustand: 'defekt' },
        { inventarnummer: 'INV-0009', bezeichnung: 'Werkbank mit Schraubstock', kategorie: 'Mobiliar', standort: 'Halle 1', anschaffung: '2018-05-22', wert: 740, zustand: 'gebraucht' },
        { inventarnummer: 'INV-0010', bezeichnung: 'Server Rack HPE', kategorie: 'IT', standort: 'Serverraum', anschaffung: '2025-01-09', wert: 7300, zustand: 'neu' },
      ],
    },
  ],
  pages: [
    {
      slug: 'bestand',
      sortOrder: 0,
      meta: {
        title: 'Bestand',
        pageType: 'standard',
        heading: 'Inventar',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Der vollständige Bestand mit Wert und Zustand.',
          '',
          '## Bedienung',
          '',
          '- Die **Summenzeile** unter der Spalte *Wert* zeigt den Gesamtwert der gefilterten Auswahl.',
          '  Filtern Sie also z. B. auf Kategorie *IT*, sehen Sie deren Gesamtwert.',
          '- **Rot** markiert sind defekte Gegenstände.',
          '- Über **CSV-Export** übernehmen Sie die Auswahl in die Tabellenkalkulation.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'bestandsliste',
          config: {
            columns: [
              { field: 'inventarnummer', title: 'Nummer', width: 130 },
              { field: 'bezeichnung', title: 'Bezeichnung', filter: { type: 'text' } },
              { field: 'kategorie', title: 'Kategorie', width: 130, filter: { type: 'select' } },
              { field: 'standort', title: 'Standort', width: 140, filter: { type: 'select' } },
              { field: 'anschaffung', title: 'Anschaffung', width: 130, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              {
                field: 'wert',
                title: 'Wert',
                width: 130,
                align: 'right',
                formatter: { type: 'money', params: { currency: 'EUR' } },
                footer: 'sum',
              },
              { field: 'zustand', title: 'Zustand', width: 120, filter: { type: 'select' } },
            ],
            options: {
              pagination: true,
              pageSize: 25,
              striped: true,
              exportCsv: true,
              exportFormatted: true,
              layoutPersist: true,
              rowFormat: [{ field: 'zustand', op: '==', value: 'defekt', style: 'red' }],
            },
          },
          data_source: {
            type: 'record',
            collection: 'inventar',
            orderBy: 'inventarnummer',
            orderDir: 'asc',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 9)]),
    },
    {
      slug: 'erfassen',
      sortOrder: 1,
      meta: {
        title: 'Gegenstand erfassen',
        pageType: 'form',
        heading: 'Gegenstand erfassen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Einen neuen Gegenstand in das Inventar aufnehmen.',
          '',
          '## Hinweise',
          '',
          '- Die **Inventarnummer** ist der Schlüssel und muss eindeutig sein.',
          '- **Wert** bitte als Zahl ohne Währungszeichen (die Anzeige formatiert selbst).',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'inventarformular',
          config: {
            collection: 'inventar',
            successMessage: 'Gegenstand aufgenommen.',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 9)]),
    },
  ],
};

// ── 5. Besprechungsprotokolle ────────────────────────────────────────────────
const protokolle = {
  morfiraExport: 1,
  application: {
    slug: 'protokolle',
    name: 'Besprechungsprotokolle',
    meta: { description: 'Besprechungen protokollieren und Aufgaben nachhalten.' },
  },
  recordSchemas: [
    {
      collection: 'protokolle',
      fields: [
        { name: 'datum', label: 'Datum', type: 'date', required: true },
        { name: 'thema', label: 'Thema', type: 'text', required: true },
        { name: 'teilnehmer', label: 'Teilnehmer', type: 'text' },
        { name: 'ergebnis', label: 'Ergebnis', type: 'text' },
        { name: 'aufgabe', label: 'Aufgabe', type: 'text' },
        { name: 'verantwortlich', label: 'Verantwortlich', type: 'text' },
        { name: 'faellig_am', label: 'Fällig am', type: 'date' },
        { name: 'status', label: 'Status', type: 'select', options: ['offen', 'in Arbeit', 'erledigt'], default: 'offen' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'protokolle',
      rows: [
        { datum: '2026-08-04', thema: 'Wochenstart Vertrieb', teilnehmer: 'Vogt, Brehm, Kolb', ergebnis: 'Angebotsvorlage wird vereinheitlicht', aufgabe: 'Neue Angebotsvorlage erstellen', verantwortlich: 'Vogt', faellig_am: '2026-08-18', status: 'in Arbeit' },
        { datum: '2026-08-04', thema: 'Wochenstart Vertrieb', teilnehmer: 'Vogt, Brehm, Kolb', ergebnis: 'Preisliste 2027 startet im September', aufgabe: 'Kalkulation vorbereiten', verantwortlich: 'Kolb', faellig_am: '2026-09-01', status: 'offen' },
        { datum: '2026-07-28', thema: 'Produktionsplanung', teilnehmer: 'Ruf, Adam', ergebnis: 'Engpass an DM-01 bis KW 36', aufgabe: 'Zweitschicht prüfen', verantwortlich: 'Ruf', faellig_am: '2026-08-08', status: 'erledigt' },
        { datum: '2026-07-21', thema: 'IT-Sicherheit', teilnehmer: 'Adam, Hoffmann', ergebnis: 'Backup-Konzept wird dokumentiert', aufgabe: 'Wiederherstellung testen', verantwortlich: 'Adam', faellig_am: '2026-08-31', status: 'offen' },
        { datum: '2026-07-14', thema: 'Lieferantengespräch Weber', teilnehmer: 'Weber, Yildirim', ergebnis: 'Rahmenvertrag verlängert', aufgabe: 'Vertrag ablegen', verantwortlich: 'Yildirim', faellig_am: '2026-07-31', status: 'erledigt' },
      ],
    },
  ],
  pages: [
    {
      slug: 'aufgaben',
      sortOrder: 0,
      meta: {
        title: 'Aufgaben',
        pageType: 'standard',
        heading: 'Aufgaben aus Besprechungen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Alles, was in Besprechungen beschlossen wurde — mit Verantwortlichem und Frist.',
          '',
          '## Bedienung',
          '',
          '- Gruppiert nach **Thema** der Besprechung.',
          '- **Grün** = erledigt, **Rot** = noch offen.',
          '- Über den Filter *Verantwortlich* sehen Sie, was bei einer Person liegt.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'aufgabenliste',
          config: {
            columns: [
              { field: 'datum', title: 'Datum', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'aufgabe', title: 'Aufgabe' },
              { field: 'verantwortlich', title: 'Verantwortlich', width: 150, filter: { type: 'select' } },
              { field: 'faellig_am', title: 'Fällig am', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'status', title: 'Status', width: 120, filter: { type: 'select' } },
            ],
            options: {
              groupBy: 'thema',
              groupStartOpen: true,
              striped: true,
              exportCsv: true,
              rowFormat: [
                { field: 'status', op: '==', value: 'erledigt', style: 'green' },
                { field: 'status', op: '==', value: 'offen', style: 'red' },
              ],
            },
          },
          data_source: {
            type: 'record',
            collection: 'protokolle',
            orderBy: 'datum',
            orderDir: 'desc',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 9)]),
    },
    {
      slug: 'erfassen',
      sortOrder: 1,
      meta: {
        title: 'Protokoll erfassen',
        pageType: 'form',
        heading: 'Protokolleintrag erfassen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Ein Ergebnis oder eine Aufgabe aus einer Besprechung festhalten.',
          '',
          '## Hinweise',
          '',
          '- **Ein Eintrag = eine Aufgabe.** Für mehrere Beschlüsse einer Besprechung legen Sie',
          '  mehrere Einträge mit demselben *Thema* und *Datum* an — die Übersicht gruppiert sie.',
          '- **Verantwortlich** und **Fällig am** sind der Unterschied zwischen einem Protokoll',
          '  und einer Aufgabenliste. Bitte ausfüllen.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'protokollformular',
          config: {
            collection: 'protokolle',
            successMessage: 'Eintrag gespeichert.',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 9)]),
    },
  ],
};

// ── 6. Rechnungseingang ──────────────────────────────────────────────────────
const rechnungen = {
  morfiraExport: 1,
  application: {
    slug: 'rechnungseingang',
    name: 'Rechnungseingang',
    meta: { description: 'Eingangsrechnungen erfassen, prüfen und zur Zahlung freigeben.' },
  },
  recordSchemas: [
    {
      collection: 'rechnungen',
      keyField: 'rechnungsnummer',
      fields: [
        { name: 'rechnungsnummer', label: 'Rechnungsnummer', type: 'text', required: true, unique: true },
        { name: 'lieferant', label: 'Lieferant', type: 'text', required: true },
        { name: 'datum', label: 'Rechnungsdatum', type: 'date' },
        { name: 'faellig_am', label: 'Fällig am', type: 'date' },
        { name: 'netto', label: 'Netto', type: 'number' },
        { name: 'brutto', label: 'Brutto', type: 'number' },
        { name: 'kostenstelle', label: 'Kostenstelle', type: 'text' },
        { name: 'status', label: 'Status', type: 'select', options: ['erfasst', 'geprüft', 'freigegeben', 'bezahlt'], default: 'erfasst' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'rechnungen',
      keyField: 'rechnungsnummer',
      rows: [
        { rechnungsnummer: 'RE-2026-0412', lieferant: 'Rohstoff Direkt GmbH', datum: '2026-07-30', faellig_am: '2026-08-29', netto: 4820.5, brutto: 5736.4, kostenstelle: 'Produktion', status: 'freigegeben' },
        { rechnungsnummer: 'RE-2026-0413', lieferant: 'Präzisionsteile Weber', datum: '2026-08-01', faellig_am: '2026-08-31', netto: 1290, brutto: 1535.1, kostenstelle: 'Produktion', status: 'geprüft' },
        { rechnungsnummer: 'RE-2026-0414', lieferant: 'IT-Service Rheinland', datum: '2026-08-03', faellig_am: '2026-08-17', netto: 890, brutto: 1059.1, kostenstelle: 'IT', status: 'erfasst' },
        { rechnungsnummer: 'RE-2026-0415', lieferant: 'Verpackung Süd e.K.', datum: '2026-08-05', faellig_am: '2026-09-04', netto: 2140.75, brutto: 2547.49, kostenstelle: 'Lager', status: 'erfasst' },
        { rechnungsnummer: 'RE-2026-0410', lieferant: 'Kanzlei Hoffmann & Partner', datum: '2026-07-15', faellig_am: '2026-07-29', netto: 3200, brutto: 3808, kostenstelle: 'Verwaltung', status: 'bezahlt' },
        { rechnungsnummer: 'RE-2026-0411', lieferant: 'Rohstoff Direkt GmbH', datum: '2026-07-22', faellig_am: '2026-08-21', netto: 5610.2, brutto: 6676.14, kostenstelle: 'Produktion', status: 'bezahlt' },
      ],
    },
  ],
  pages: [
    {
      slug: 'eingang',
      sortOrder: 0,
      meta: {
        title: 'Rechnungseingang',
        pageType: 'standard',
        heading: 'Eingangsrechnungen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Alle Eingangsrechnungen mit Betrag, Fälligkeit und Bearbeitungsstand.',
          '',
          '## Bedienung',
          '',
          '- Die **Summenzeile** unter *Brutto* zeigt das Volumen der gefilterten Auswahl.',
          '- **Grün** = bezahlt, **Gelb** = neu erfasst und noch ungeprüft.',
          '',
          '## Belege automatisch einlesen',
          '',
          'Diese Vorlage erfasst Rechnungen von Hand. Morfira kann Belege auch **automatisch**',
          'einlesen: ein Eingangskanal (E-Mail-Postfach, Ordner oder WebDAV) legt das PDF ab,',
          'und eine Aktion mit den Schritten `load_resource` und `ocr_extract` bzw.',
          '`ai_vision_extract` füllt die Felder vor. Die Einrichtung ist reine Konfiguration —',
          'die passenden Bausteine finden Sie im **Hilfe-Center** unter den Aktions-Schritten.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'rechnungsliste',
          config: {
            columns: [
              { field: 'rechnungsnummer', title: 'Nummer', width: 160 },
              { field: 'lieferant', title: 'Lieferant', filter: { type: 'select' } },
              { field: 'datum', title: 'Datum', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              { field: 'faellig_am', title: 'Fällig am', width: 120, formatter: { type: 'datetime', params: { dateStyle: 'medium' } } },
              {
                field: 'netto',
                title: 'Netto',
                width: 130,
                align: 'right',
                formatter: { type: 'money', params: { currency: 'EUR' } },
              },
              {
                field: 'brutto',
                title: 'Brutto',
                width: 130,
                align: 'right',
                formatter: { type: 'money', params: { currency: 'EUR' } },
                footer: 'sum',
              },
              { field: 'kostenstelle', title: 'Kostenstelle', width: 140, filter: { type: 'select' } },
              { field: 'status', title: 'Status', width: 130, filter: { type: 'select' } },
            ],
            options: {
              pagination: true,
              pageSize: 25,
              striped: true,
              exportCsv: true,
              exportFormatted: true,
              rowFormat: [
                { field: 'status', op: '==', value: 'bezahlt', style: 'green' },
                { field: 'status', op: '==', value: 'erfasst', style: 'yellow' },
              ],
            },
          },
          data_source: {
            type: 'record',
            collection: 'rechnungen',
            orderBy: 'faellig_am',
            orderDir: 'asc',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 9)]),
    },
    {
      slug: 'erfassen',
      sortOrder: 1,
      meta: {
        title: 'Rechnung erfassen',
        pageType: 'form',
        heading: 'Rechnung erfassen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Eine Eingangsrechnung von Hand erfassen.',
          '',
          '## Hinweise',
          '',
          '- Die **Rechnungsnummer** ist der Schlüssel und muss eindeutig sein.',
          '- **Netto** und **Brutto** bitte als Zahl ohne Währungszeichen.',
          '- Der Status startet auf *erfasst*; die Prüfung tragen Sie danach nach.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'rechnungsformular',
          config: {
            collection: 'rechnungen',
            successMessage: 'Rechnung erfasst.',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 9)]),
    },
  ],
};

// ── 7. KPI-Dashboard ─────────────────────────────────────────────────────────
// KPIs need aggregated numbers; the `record` source delivers flat rows and does not
// aggregate. This template therefore deliberately uses `static` data sources: it shows a complete
// dashboard from the first click, and the page help says explicitly at
// which place to insert your own data source.
const kpiDashboard = {
  morfiraExport: 1,
  application: {
    slug: 'kpi-dashboard',
    name: 'KPI-Dashboard',
    meta: { description: 'Kennzahlen und Verlauf auf einen Blick.' },
  },
  pages: [
    {
      slug: 'dashboard',
      sortOrder: 0,
      meta: {
        title: 'Dashboard',
        pageType: 'dashboard',
        heading: 'Kennzahlen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Ein fertiges Kennzahlen-Dashboard: drei Kacheln, ein Verlaufsdiagramm, eine Monatstabelle.',
          '',
          '## Wichtig: die Zahlen sind Beispieldaten',
          '',
          'Jedes Element bezieht seine Werte aus einer **statischen Datenquelle** — die Zahlen',
          'stehen fest in der Konfiguration. So sehen Sie das Dashboard sofort in Aktion,',
          'ohne vorher etwas anzubinden.',
          '',
          '## So schließen Sie Ihre Daten an',
          '',
          '1. Element auswählen und im Seiten-Builder den Reiter **Daten** öffnen.',
          '2. Quelltyp von *Statisch* auf **SQL**, **Datensätze** oder **API** umstellen.',
          '3. Darauf achten, dass die Abfrage dieselben Spaltennamen liefert',
          '   (`monat`, `umsatz`, `plan`, `wert`) — dann bleibt die Konfiguration unverändert.',
          '',
          'Eine Kachel erwartet **eine Zeile**; das Diagramm und die Tabelle erwarten mehrere.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'kpi',
          ref_name: 'umsatz_monat',
          config: {
            label: 'Umsatz laufender Monat',
            valueColumn: 'wert',
            suffix: ' €',
            trendColumn: 'delta',
            thresholds: [
              { value: 0, color: '#ef4444' },
              { value: 100000, color: '#22c55e' },
            ],
          },
          data_source: { type: 'static', staticData: [{ wert: 128400, delta: 6.4 }] },
          sort_order: 0,
        },
        {
          element_type: 'kpi',
          ref_name: 'offene_auftraege',
          config: { label: 'Offene Aufträge', valueColumn: 'wert' },
          data_source: { type: 'static', staticData: [{ wert: 37 }] },
          sort_order: 1,
        },
        {
          element_type: 'kpi',
          ref_name: 'lieferquote',
          config: {
            label: 'Liefertreue',
            valueColumn: 'wert',
            suffix: ' %',
            thresholds: [
              { value: 0, color: '#ef4444' },
              { value: 95, color: '#22c55e' },
            ],
          },
          data_source: { type: 'static', staticData: [{ wert: 96.2 }] },
          sort_order: 2,
        },
        {
          element_type: 'chart',
          ref_name: 'umsatzverlauf',
          config: {
            chartType: 'bar',
            labelColumn: 'monat',
            datasetColumns: [
              { field: 'umsatz', label: 'Umsatz', color: '#6366f1' },
              { field: 'plan', label: 'Plan', color: '#94a3b8' },
            ],
          },
          data_source: {
            type: 'static',
            staticData: [
              { monat: 'Feb', umsatz: 98200, plan: 100000 },
              { monat: 'Mär', umsatz: 112500, plan: 105000 },
              { monat: 'Apr', umsatz: 104800, plan: 105000 },
              { monat: 'Mai', umsatz: 121300, plan: 110000 },
              { monat: 'Jun', umsatz: 117900, plan: 115000 },
              { monat: 'Jul', umsatz: 131600, plan: 120000 },
              { monat: 'Aug', umsatz: 128400, plan: 125000 },
            ],
          },
          sort_order: 3,
        },
        {
          element_type: 'table',
          ref_name: 'monatstabelle',
          config: {
            columns: [
              { field: 'monat', title: 'Monat', width: 110 },
              {
                field: 'umsatz',
                title: 'Umsatz',
                align: 'right',
                formatter: { type: 'money', params: { currency: 'EUR' } },
                footer: 'sum',
              },
              {
                field: 'plan',
                title: 'Plan',
                align: 'right',
                formatter: { type: 'money', params: { currency: 'EUR' } },
                footer: 'sum',
              },
            ],
            options: { striped: true, compact: true, exportCsv: true },
          },
          data_source: {
            type: 'static',
            staticData: [
              { monat: 'Feb', umsatz: 98200, plan: 100000 },
              { monat: 'Mär', umsatz: 112500, plan: 105000 },
              { monat: 'Apr', umsatz: 104800, plan: 105000 },
              { monat: 'Mai', umsatz: 121300, plan: 110000 },
              { monat: 'Jun', umsatz: 117900, plan: 115000 },
              { monat: 'Jul', umsatz: 131600, plan: 120000 },
              { monat: 'Aug', umsatz: 128400, plan: 125000 },
            ],
          },
          sort_order: 4,
        },
      ],
      layouts: lay([
        it(0, 0, 0, 4, 2),
        it(1, 4, 0, 4, 2),
        it(2, 8, 0, 4, 2),
        it(3, 0, 2, 8, 6),
        it(4, 8, 2, 4, 6),
      ]),
    },
  ],
};

// ── 8. Antrags-Workflow (Beschaffung) ────────────────────────────────────────
const antrag = {
  morfiraExport: 1,
  application: {
    slug: 'antrag',
    name: 'Antrags-Workflow',
    meta: { description: 'Beschaffungsanträge stellen, prüfen und freigeben.' },
  },
  recordSchemas: [
    {
      collection: 'antraege',
      fields: [
        { name: 'antragsteller', label: 'Antragsteller', type: 'text', required: true },
        { name: 'abteilung', label: 'Abteilung', type: 'text' },
        { name: 'gegenstand', label: 'Gegenstand', type: 'text', required: true },
        { name: 'begruendung', label: 'Begründung', type: 'text' },
        { name: 'betrag', label: 'Betrag', type: 'number' },
        { name: 'benoetigt_bis', label: 'Benötigt bis', type: 'date' },
        {
          name: 'status',
          label: 'Status',
          type: 'select',
          options: ['Eingereicht', 'In Prüfung', 'Genehmigt', 'Abgelehnt'],
          default: 'Eingereicht',
        },
        { name: 'entscheidung_von', label: 'Entschieden von', type: 'text' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'antraege',
      rows: [
        { antragsteller: 'Kevin Adam', abteilung: 'IT', gegenstand: 'Zwei Ersatz-Notebooks', begruendung: 'Geräte aus 2020, Akkus defekt', betrag: 2900, benoetigt_bis: '2026-09-15', status: 'Genehmigt', entscheidung_von: 'Hoffmann' },
        { antragsteller: 'Thomas Ruf', abteilung: 'Lager', gegenstand: 'Regalsystem Halle 2', begruendung: 'Kapazität erschöpft', betrag: 7400, benoetigt_bis: '2026-10-01', status: 'In Prüfung', entscheidung_von: '' },
        { antragsteller: 'Marie Weber', abteilung: 'Einkauf', gegenstand: 'Schulung Vertragsrecht', begruendung: 'Neue Rahmenverträge ab 2027', betrag: 1250, benoetigt_bis: '2026-11-30', status: 'Eingereicht', entscheidung_von: '' },
        { antragsteller: 'Sabine Vogt', abteilung: 'Vertrieb', gegenstand: 'Messestand Halbjahr 2', begruendung: 'Neukundengewinnung', betrag: 14800, benoetigt_bis: '2026-09-30', status: 'In Prüfung', entscheidung_von: '' },
        { antragsteller: 'Petra Kolb', abteilung: 'Buchhaltung', gegenstand: 'Zweiter Monitor', begruendung: 'Arbeit mit zwei Systemen', betrag: 320, benoetigt_bis: '2026-08-31', status: 'Genehmigt', entscheidung_von: 'Hoffmann' },
        { antragsteller: 'Jonas Brehm', abteilung: 'Produktion', gegenstand: 'Ersatz Handmessgeräte', begruendung: 'Kalibrierung abgelaufen', betrag: 1980, benoetigt_bis: '2026-09-05', status: 'Abgelehnt', entscheidung_von: 'Ruf' },
      ],
    },
  ],
  pages: [
    {
      slug: 'uebersicht',
      sortOrder: 0,
      meta: {
        title: 'Übersicht',
        pageType: 'standard',
        heading: 'Anträge',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Alle Beschaffungsanträge mit Betrag, Bedarfstermin und Stand.',
          '',
          '## Farben',
          '',
          '- **Grün** — genehmigt',
          '- **Rot** — abgelehnt',
          '- **Gelb** — in Prüfung',
          '',
          '## Aus der Liste eine echte Freigabe machen',
          '',
          'Diese Vorlage hält den Stand als Feld fest. Für eine verbindliche Freigabe-Strecke',
          'legen Sie einen **Workflow** mit einem `approval`-Schritt an und schreiben die',
          'Entscheidung per `upsert_record` in das Feld *Status* zurück. Die Bausteine dafür',
          'erklärt das **Hilfe-Center** unter den Workflow-Schritten.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'table',
          ref_name: 'antragsliste',
          config: {
            columns: [
              { field: 'antragsteller', title: 'Antragsteller', filter: { type: 'select' } },
              { field: 'abteilung', title: 'Abteilung', width: 140, filter: { type: 'select' } },
              { field: 'gegenstand', title: 'Gegenstand', filter: { type: 'text' } },
              {
                field: 'betrag',
                title: 'Betrag',
                width: 130,
                align: 'right',
                formatter: { type: 'money', params: { currency: 'EUR' } },
                footer: 'sum',
              },
              {
                field: 'benoetigt_bis',
                title: 'Benötigt bis',
                width: 130,
                formatter: { type: 'datetime', params: { dateStyle: 'medium' } },
              },
              { field: 'status', title: 'Status', width: 130, filter: { type: 'select' } },
            ],
            options: {
              pagination: true,
              pageSize: 25,
              striped: true,
              exportCsv: true,
              exportFormatted: true,
              rowFormat: [
                { field: 'status', op: '==', value: 'Genehmigt', style: 'green' },
                { field: 'status', op: '==', value: 'Abgelehnt', style: 'red' },
                { field: 'status', op: '==', value: 'In Prüfung', style: 'yellow' },
              ],
            },
          },
          data_source: {
            type: 'record',
            collection: 'antraege',
            orderBy: 'benoetigt_bis',
            orderDir: 'asc',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 12, 8)]),
    },
    {
      slug: 'antrag',
      sortOrder: 1,
      meta: {
        title: 'Antrag stellen',
        pageType: 'form',
        heading: 'Antrag stellen',
        help: [
          '## Wofür ist diese Seite?',
          '',
          'Hier stellen Sie einen Beschaffungsantrag.',
          '',
          '## Hinweise',
          '',
          '- **Antragsteller** und **Gegenstand** sind Pflichtfelder.',
          '- Die **Begründung** entscheidet in der Praxis über die Freigabe — bitte ausfüllen.',
          '- **Betrag** als Zahl ohne Währungszeichen; der Status startet auf *Eingereicht*.',
        ].join('\n'),
      },
      elements: [
        {
          element_type: 'record-form',
          ref_name: 'antragsformular',
          config: {
            collection: 'antraege',
            successMessage: 'Antrag eingereicht.',
          },
          sort_order: 0,
        },
      ],
      layouts: lay([it(0, 0, 0, 8, 8)]),
    },
  ],
};

// ── 9. Wissens-Assistent, 10. Wissens-Frage ──────────────────────────────────
// Seeded by migrations 052 and 072 straight in SQL and later only patched there (migration 315); in
// the catalog since Mehrsprachigkeit AP12, so that their translation lies next to them like every
// other one's. The bundles are the state those migrations left.
const wissensAssistent = {
  morfiraExport: 1,
  application: { slug: 'wissens-assistent', name: 'Wissens-Assistent' },
  pages: [
    {
      slug: 'start',
      meta: { title: 'Wissens-Assistent' },
      elements: [
        {
          element_type: 'markdown',
          config: { content: '## Wissens-Assistent\n\nStellen Sie Fragen an Ihre eigene Wissensbasis.' },
          sort_order: 0,
        },
        { element_type: 'ai-chat', config: { title: 'Assistent' }, sort_order: 1 },
      ],
    },
  ],
};

const wissensFrage = {
  morfiraExport: 1,
  application: { slug: 'wissens-frage', name: 'Wissens-Frage' },
  pages: [
    {
      slug: 'start',
      meta: { title: 'Wissens-Frage' },
      elements: [
        {
          element_type: 'markdown',
          config: {
            content:
              '## Wissens-Frage\n\nStellen Sie Fragen an Ihre Wissensbasis. Wählen Sie im Element die gewünschte Core-Wissensbasis (Setup).',
          },
          sort_order: 0,
        },
        { element_type: 'knowledge', config: { title: 'Frage an die Wissensbasis' }, sort_order: 1 },
      ],
    },
  ],
};

export const TEMPLATES = [
  // The learning app deliberately comes first: it is the entry point, not a use case.
  { name: 'Morfira entdecken', slug: 'morfira-entdecken', description: 'Die Bausteine der Plattform an lebenden Beispielen — jede Seite zeigt eine Familie und erklärt daneben, wie sie gebaut ist. Über den Werkszustand jederzeit zurückzusetzen.', bundle: discover },
  { name: 'Kontaktverwaltung', slug: 'kontaktverwaltung', description: 'Kunden, Lieferanten und Partner an einer Stelle — Liste mit Filtern und Anlage-Formular. Mit 10 Beispielkontakten.', bundle: kontakte },
  { name: 'Urlaubsantrag', slug: 'urlaubsantrag', description: 'Urlaub beantragen und den Stand verfolgen — Übersicht mit Ampelfarben und Antragsformular. Mit 6 Beispielanträgen.', bundle: urlaub },
  { name: 'Wartungs-Checkliste', slug: 'wartungs-checkliste', description: 'Wiederkehrende Wartungen je Anlage dokumentieren — gruppierter Plan und Erfassungsformular. Mit 7 Beispielaufgaben.', bundle: wartung },
  { name: 'Inventar', slug: 'inventar', description: 'Anlagen und Geräte mit Wert, Standort und Zustand — Bestandsliste mit Wertsumme. Mit 10 Beispielgegenständen.', bundle: inventar },
  { name: 'Besprechungsprotokolle', slug: 'besprechungsprotokolle', description: 'Beschlüsse und Aufgaben aus Besprechungen nachhalten — nach Thema gruppiert. Mit 5 Beispieleinträgen.', bundle: protokolle },
  { name: 'KPI-Dashboard', slug: 'kpi-dashboard', description: 'Kennzahlen-Kacheln, Verlaufsdiagramm und Monatstabelle — fertig bestückt mit Beispielzahlen zum Anschließen der eigenen Daten.', bundle: kpiDashboard },
  { name: 'Antrags-Workflow', slug: 'antrags-workflow', description: 'Beschaffungsanträge stellen, prüfen und freigeben — Übersicht mit Ampelfarben und Antragsformular. Mit 6 Beispielanträgen.', bundle: antrag },
  { name: 'Rechnungseingang', slug: 'rechnungseingang', description: 'Eingangsrechnungen erfassen, prüfen und freigeben — mit Fälligkeiten und Volumen-Summe. Mit 6 Beispielrechnungen.', bundle: rechnungen },
  { name: 'Rechnungen (Handwerk)', slug: 'rechnungen-handwerk', description: 'Ausgangsrechnungen schreiben, festschreiben und als ZUGFeRD oder XRechnung versenden — mit Abschlag, Schlussrechnung, Storno, §13b und §35a, Aufbewahrung und Rechnungseingang. Mit 2 Beispielentwürfen.', bundle: handwerkRechnungen },
  { name: 'Wissens-Assistent', slug: 'wissens-assistent', description: 'Chat-Assistent auf der eigenen Wissensbasis (RAG-fähig).', bundle: wissensAssistent },
  { name: 'Wissens-Frage', slug: 'wissens-frage', description: 'RAG-Frage-und-Antwort gegen eine Core-Wissensbasis (knowledge-Element).', bundle: wissensFrage },
  // From the maintained demo apps (ADR 0401), since migration 284 from the reference apps of look generation 2
  // (ADR 0493): sample data with dates relative to the day of creation.
  { name: 'Dorfladen', slug: 'dorfladen', description: 'Sortiment und Lieferanten, Wareneingang mit MHD-Kontrolle je Charge, Abschriften, Bestellvorschlag, HACCP-Kühlprotokoll und Vorbestellungen mit Abholliste für die Theke am Tablet. Mit Beispieldaten aus zwei Wochen Ladenbetrieb.', bundle: dorfladen },
  { name: 'Architekturbüro', slug: 'architekturbuero', description: 'Projekte mit Leistungsphasen nach HOAI, Honorarübersicht und Abschlagsrechnungen, Planliste mit Index und Versand, Termine und Fristen, Mängel und Zeiterfassung — der Wochenstart zeigt, was ansteht. Mit Beispieldaten aus einem Büro mit acht Mitarbeitenden.', bundle: architekturbuero },
  // From the demo apps Dachdecker, Elektro and GaLaBau after their polishing runs (ADR 0634): look
  // generation 2, sample data relative to the day of creation.
  { name: 'Dachdeckerei', slug: 'dachdeckerei', description: 'Kunden und Objekte, Aufträge mit Positionen, Einsatzplanung der Kolonnen, Baustellenbericht am Tablet mit Zeiten, Material und Zusatzarbeiten, Rechnungen mit §35a-Lohnanteil, Geräte, Wartungsverträge und Zeitkonten. Mit Beispieldaten aus einem Betrieb mit acht Mitarbeitenden.', bundle: dachdeckerei },
  { name: 'Elektrohandwerk', slug: 'elektrohandwerk', description: 'Aufträge mit Stundenzettel, Materialstamm und Verbrauch, Aufmaß und Rechnung, Störungsdienst und Prüfgeräte mit Prüffristen (DGUV V3) — die Startseite zeigt Termine, Störungen und fällige Prüfungen des Tages. Mit Beispieldaten aus einem Betrieb mit sechs Mitarbeitenden.', bundle: elektroHandwerk },
  { name: 'Garten- und Landschaftsbau', slug: 'garten-und-landschaftsbau', description: 'Kunden und Objekte, Angebote mit Positionen, Aufträge und Kolonnen, Pflegeverträge mit erzeugten Pflegeterminen, Stunden, Material, Wetterausfälle und Rechnungen aus Auftrag oder Pflegeeinsätzen. Mit Beispieldaten aus einem Betrieb mit drei Kolonnen.', bundle: galabau },
];

/** Where the translation of a template lies. */
export const overlayPath = (slug) => new URL(`./i18n/${slug}.json`, import.meta.url);

/** The translation overlay of a template (`{}` when there is none yet). */
export function readOverlay(slug) {
  const file = overlayPath(slug);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

/** Where the content of a template lies in English (ADR 0640). */
export const contentPath = (slug) => new URL(`./i18n/content/${slug}.json`, import.meta.url);

/**
 * The content of a template in English — select values, messages of its actions, words in its queries:
 * `{ "<German>": "<English>" }`. `null` for a template that has none yet; its values stay German.
 */
export function readContent(slug) {
  const file = contentPath(slug);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}
