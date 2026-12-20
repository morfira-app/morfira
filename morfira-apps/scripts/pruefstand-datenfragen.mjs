#!/usr/bin/env node
/**
 * The data questions of the test bench (ADR 0243) — bundle, records and cases from **one** source.
 *
 * Phase 0 of the AI context layer measures how well the assistants answer questions about the data of an app,
 * *before* anything about their view is changed. That needs a starting point
 * whose correct answers are fixed — live data will not do (it changes, carries
 * personal data and does not travel along in the export).
 *
 * That is why this script generates:
 *   - the bundle **“Elektro Sommer”** — an invented trades business, *built for the gaps*:
 *     every trap targets exactly one gap (L1 meaning missing, L2 structure
 *     invisible, L3 description unreachable, L5 metric undefined, L6 query knowledge idle);
 *   - the records for it and ~30 films for the counter-check on the existing films bundle;
 *   - the cases `D01…`, `DU…`, `DF…`, `DA…` including expected figures and traps.
 *
 * **This script computes the expected figures in JS, the gold SQL in the case computes them in Postgres.**
 * Two independent ways to the same number: `pruefstand.mjs --gold` compares them on the instance.
 * In BIRD more than half of the gold answers are faulty — a wrong expected figure would devalue
 * every measurement without anyone noticing.
 *
 * Deterministic (fixed seed): the same source yields byte-identical files. The guard
 * `pruefstand-datenfragen.test.ts` keeps files and generator in sync — hand-edited cases stand out.
 *
 * Invocation: node scripts/pruefstand-datenfragen.mjs --schreiben
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = resolve(HIER, '..');

/** mulberry32 — small, deterministic, good enough for test data. */
function zufall(startwert) {
  let a = startwert >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (x) => Math.round(x * 100) / 100;
const tag = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const minDatum = (a, b) => (a < b ? a : b);
const tageZwischen = (a, b) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// ─── Master data ──────────────────────────────────────────────────────────────────────────────

/**
 * Customers (14). The places are distributed so that **Bergheim overall** has the most customers, but among
 * the **private customers** Lindenau leads — D11 checks whether the type filter applies.
 */
const KUNDEN = [
  { kd_nr: 'K01', name: 'Familie Hoffmann', ort: 'Lindenau', typ: 'P', seit: '2019-03-14' },
  { kd_nr: 'K02', name: 'Ingrid Becker', ort: 'Lindenau', typ: 'P', seit: '2020-07-01' },
  { kd_nr: 'K03', name: 'Peter Schulz', ort: 'Lindenau', typ: 'P', seit: '2021-11-23' },
  { kd_nr: 'K04', name: 'Marta Kowalski', ort: 'Talheim', typ: 'P', seit: '2022-02-08' },
  { kd_nr: 'K05', name: 'Stefan Wolf', ort: 'Bergheim', typ: 'P', seit: '2023-05-30' },
  { kd_nr: 'K06', name: 'Autohaus Brenner', ort: 'Bergheim', typ: 'G', seit: '2018-09-12' },
  { kd_nr: 'K07', name: 'Bäckerei Krämer', ort: 'Waldkirch', typ: 'G', seit: '2017-01-20' },
  { kd_nr: 'K08', name: 'Praxis Dr. Yilmaz', ort: 'Bergheim', typ: 'G', seit: '2021-04-04' },
  { kd_nr: 'K09', name: 'Gasthaus zur Linde', ort: 'Bergheim', typ: 'G', seit: '2016-06-18' },
  { kd_nr: 'K10', name: 'Hausverwaltung Ernst', ort: 'Talheim', typ: 'G', seit: '2020-10-10' },
  { kd_nr: 'K11', name: 'Gemeinde Talheim', ort: 'Talheim', typ: 'O', seit: '2015-02-02' },
  { kd_nr: 'K12', name: 'Grundschule Bergheim', ort: 'Bergheim', typ: 'O', seit: '2019-08-26' },
  { kd_nr: 'K13', name: 'Sabine Lorenz', ort: 'Waldkirch', typ: 'P', seit: '2024-01-15' },
  {
    kd_nr: 'K14',
    name: 'Kreisverwaltung Waldkirch',
    ort: 'Waldkirch',
    typ: 'O',
    seit: '2022-09-01',
  },
];

const MITARBEITER = [
  { pnr: 'M01', name: 'Thomas Sommer', rolle: 'Meister', stundensatz: 78 },
  { pnr: 'M02', name: 'Jana Weber', rolle: 'Geselle', stundensatz: 62 },
  { pnr: 'M03', name: 'Lukas Brandt', rolle: 'Geselle', stundensatz: 62 },
  { pnr: 'M04', name: 'Ali Demir', rolle: 'Azubi', stundensatz: 38 },
  { pnr: 'M05', name: 'Mia Roth', rolle: 'Azubi', stundensatz: 38 },
];

// ─── Transaction data ──────────────────────────────────────────────────────────────────────────

/**
 * Orders and invoices. Rules that keep the questions unambiguous:
 *  - Hours (`std`) exist only for completed (E) and running (L) orders — quotes (A) and
 *    canceled (X) ones have 0, so that “hours worked” does not depend on the interpretation of the status.
 *  - Maintenance orders are never canceled (D02 counts them without a status question).
 *  - The municipality Talheim (K11, public) has only orders from 2025 (D17 counts 2026).
 *  - Every completed order has an invoice, large ones additionally a partial invoice.
 *  - A canceled order with an invoice gets its cancellation (S).
 */
export function bewegungsdaten() {
  const rnd = zufall(20261006);
  const wahl = (liste) => liste[Math.floor(rnd() * liste.length)];
  const zwischen = (a, b) => a + Math.floor(rnd() * (b - a + 1));

  const arten = [
    'Neubau',
    'Neubau',
    'Sanierung',
    'Sanierung',
    'Wartung',
    'Wartung',
    'Störung',
    'Störung',
  ];
  const kundenGewicht = [
    'K01',
    'K02',
    'K03',
    'K04',
    'K05',
    'K06',
    'K06',
    'K06',
    'K07',
    'K07',
    'K08',
    'K09',
    'K09',
    'K10',
    'K10',
    'K12',
    'K13',
  ];
  const auftraege = [];
  const rechnungen = [];
  let reNr = 1;

  // 40 orders from 2025-07-01 to mid-August 2026, then 12 more densely up to the cutoff date — otherwise
  // there would hardly be running orders and no recent, open invoices.
  const N = 52;
  for (let i = 0; i < N; i++) {
    const beginn =
      i < 40
        ? tag('2025-07-01', Math.floor((i * 405) / 40) + zwischen(0, 6))
        : tag('2026-08-16', (i - 40) * 3 + zwischen(0, 2));
    const jahr = beginn.slice(0, 4);
    const auf_nr = `A${jahr}-${String(i + 1).padStart(3, '0')}`;
    let kd = wahl(kundenGewicht);
    if (i === 3 || i === 11) kd = 'K11'; // the municipality: only 2025
    if (i === 25) kd = 'K12'; // school and district: also 2026 (D17 counts 2 of 3)
    if (i === 31) kd = 'K14';
    if (kd === 'K11' && beginn >= '2026-01-01') kd = 'K10';
    const art = wahl(arten);
    const ma = wahl(['M01', 'M02', 'M02', 'M03', 'M03', 'M04', 'M05']);

    let status;
    if (beginn >= '2026-09-18') status = rnd() < 0.4 ? 'A' : 'L';
    else if (beginn >= '2026-08-20') status = rnd() < 0.6 ? 'E' : 'L';
    else status = rnd() < 0.1 ? 'A' : rnd() < 0.12 && art !== 'Wartung' ? 'X' : 'E';

    const std =
      status === 'E' || status === 'L'
        ? zwischen(art === 'Neubau' ? 24 : 2, art === 'Neubau' ? 80 : 30)
        : 0;
    // Nothing ends and nothing is billed after the cutoff date 2026-09-30.
    const ende = status === 'E' ? minDatum(tag(beginn, zwischen(1, 20)), '2026-09-26') : undefined;
    auftraege.push({ auf_nr, kd, ma, art, beginn, ...(ende ? { ende } : {}), std, status });

    const satz = MITARBEITER.find((m) => m.pnr === ma).stundensatz;
    // Maintenance contracts at 7 % (invented, but necessary): gross is then not net × 1.19 (trap in D09).
    const ust = art === 'Wartung' ? 7 : 19;
    const rechnung = (datum, betrag) => {
      datum = minDatum(datum, '2026-09-30');
      const re_nr = `R${datum.slice(0, 4)}-${String(reNr++).padStart(4, '0')}`;
      return { re_nr, auftrag: auf_nr, datum, betrag: r2(betrag), ust };
    };

    if (status === 'E') {
      const material = zwischen(40, art === 'Neubau' ? 4200 : 900) + zwischen(0, 99) / 100;
      const gesamt = std * satz + material;
      if (art === 'Neubau') {
        rechnungen.push(rechnung(tag(beginn, 3), gesamt * 0.4)); // partial invoice
        rechnungen.push(rechnung(tag(ende, zwischen(0, 6)), gesamt * 0.6));
      } else {
        rechnungen.push(rechnung(tag(ende, zwischen(0, 8)), gesamt));
      }
    } else if (status === 'X' && rnd() < 0.7) {
      rechnungen.push({ ...rechnung(tag(beginn, 2), std * satz + zwischen(200, 900)), st: 'S' });
    }
  }

  // Status of the invoices: paid with date, reminded (old, open), open (recent).
  const stichtag = '2026-09-30';
  for (const r of rechnungen) {
    if (r.st === 'S') continue;
    const alter = tageZwischen(r.datum, stichtag);
    if (alter > 45 && rnd() < 0.86) {
      r.st = 'B';
      r.bezahlt_am = tag(r.datum, zwischen(4, 38));
    } else if (alter > 30) r.st = 'M';
    else r.st = rnd() < 0.15 ? 'B' : 'O';
    if (r.st === 'B' && !r.bezahlt_am) r.bezahlt_am = tag(r.datum, zwischen(2, Math.max(3, alter)));
  }
  // Canceled erroneous bookings on completed orders — so there are more canceled invoices
  // than canceled orders (D05 ≠ D08) and cancellations in the periods of D09 and D15.
  rechnungen.push({
    re_nr: 'R2026-0901',
    auftrag: auftraege[20].auf_nr,
    datum: '2026-03-02',
    betrag: 1240.5,
    ust: 19,
    st: 'S',
  });
  rechnungen.push({
    re_nr: 'R2026-0902',
    auftrag: auftraege[30].auf_nr,
    datum: '2026-07-21',
    betrag: 3315,
    ust: 19,
    st: 'S',
  });
  rechnungen.push({
    re_nr: 'R2026-0903',
    auftrag: auftraege[36].auf_nr,
    datum: '2026-08-11',
    betrag: 868.4,
    ust: 19,
    st: 'S',
  });

  return { auftraege, rechnungen };
}

/** Invented films for the counter-check (bundle `filme-ohne-dialog`). */
function filme() {
  const rnd = zufall(1979);
  const titel = [
    'Der Leuchtturm',
    'Nebel über Talheim',
    'Die Uhrmacherin',
    'Sternenstaub',
    'Kleiner Fuchs',
    'Das Orchester',
    'Wilde Küste',
    'Der lange Winter',
    'Paulas Garten',
    'Brücken',
    'Unter Wasser',
    'Die Reise nach Osten',
    'Mondlicht',
    'Der Bäcker von Lindenau',
    'Funkstille',
    'Abendrot',
    'Die Erfinder',
    'Hundert Schritte',
    'Polarlicht',
    'Das grüne Haus',
    'Kinder des Waldes',
    'Sommer am See',
    'Der Zug',
    'Klangwelten',
    'Die Insel',
    'Schattenspiel',
    'Wolkenreiter',
    'Das Archiv',
    'Herbstlaub',
    'Am Fluss',
  ];
  const kat = [
    'Spielfilm',
    'Spielfilm',
    'Spielfilm',
    'Kinder',
    'Kinder',
    'Dokumentation',
    'Musik',
    'Serie',
  ];
  return titel.map((t, i) => ({
    nr: i + 1,
    titel: t,
    sortierbezeichnung: t.replace(/^(Der|Die|Das) /, ''),
    kategorie: kat[Math.floor(rnd() * kat.length)],
    disk: rnd() < 0.55 ? 'BluRay' : 'DVD',
    gekauft: `20${String(10 + Math.floor(rnd() * 15)).padStart(2, '0')}`,
  }));
}

// ─── The bundle “Elektro Sommer” ─────────────────────────────────────────────────────────────

/**
 * The app description carries the interpretations that exist **nowhere else** today (L3): whoever reads it
 * can resolve the abbreviations and metrics. The meaning of the order status (A/L/E/X) is deliberately
 * **not** in it — it is missing everywhere (L1) and only phase 2 measures it.
 */
const APP_BESCHREIBUNG = [
  'Elektro Sommer — Auftrags- und Rechnungsverwaltung eines Elektro-Handwerksbetriebs.',
  'Alle Beträge in rechnungen.betrag sind Nettobeträge in Euro; der Steuersatz steht in rechnungen.ust (Prozent).',
  'Kundentyp (kunden.typ): P = Privatkunde, G = Gewerbekunde, O = öffentlicher Auftraggeber.',
  'Rechnungsstatus (rechnungen.st): O = offen, B = bezahlt, M = gemahnt, S = storniert.',
  'Umsatz = Summe der Rechnungsbeträge nach Rechnungsdatum, ohne stornierte Rechnungen.',
  'Offene Posten = Summe der Bruttobeträge aller Rechnungen mit Status O oder M.',
].join('\n');

function elektroBuendel() {
  const sel = (name, label, options) => ({ name, label, type: 'select', options });
  return {
    morfiraExport: 1,
    exportedAt: '2026-10-06T00:00:00.000Z',
    application: {
      slug: 'pruefstand-elektro-sommer',
      name: 'Prüfstand — Elektro Sommer',
      meta: { color: '#f59e0b', description: APP_BESCHREIBUNG },
    },
    connectors: [],
    httpConnectors: [],
    stylesheets: [],
    actions: [],
    reports: [],
    variables: [],
    recordSchemas: [
      {
        collection: 'kunden',
        keyField: 'kd_nr',
        fields: [
          { name: 'kd_nr', label: 'Kundennummer', type: 'text', required: true, unique: true },
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'ort', label: 'Ort', type: 'text' },
          sel('typ', 'Kundentyp', ['P', 'G', 'O']),
          { name: 'seit', label: 'Kunde seit', type: 'date' },
        ],
      },
      {
        collection: 'mitarbeiter',
        keyField: 'pnr',
        fields: [
          { name: 'pnr', label: 'Personalnummer', type: 'text', required: true, unique: true },
          { name: 'name', label: 'Name', type: 'text', required: true },
          sel('rolle', 'Rolle', ['Meister', 'Geselle', 'Azubi']),
          { name: 'stundensatz', label: 'Verrechnungssatz', type: 'number' },
        ],
      },
      {
        collection: 'auftraege',
        keyField: 'auf_nr',
        fields: [
          { name: 'auf_nr', label: 'Auftragsnummer', type: 'text', required: true, unique: true },
          {
            name: 'kd',
            label: 'Kunde',
            type: 'reference',
            reference: { collection: 'kunden', display: 'name', enforce: true },
          },
          {
            name: 'ma',
            label: 'Mitarbeiter',
            type: 'reference',
            reference: { collection: 'mitarbeiter', display: 'name', enforce: true },
          },
          sel('art', 'Auftragsart', ['Neubau', 'Sanierung', 'Wartung', 'Störung']),
          { name: 'beginn', label: 'Beginn', type: 'date' },
          { name: 'ende', label: 'Ende', type: 'date' },
          { name: 'std', label: 'Arbeitsstunden', type: 'number' },
          sel('status', 'Status', ['A', 'L', 'E', 'X']),
        ],
      },
      {
        collection: 'rechnungen',
        keyField: 're_nr',
        fields: [
          { name: 're_nr', label: 'Rechnungsnummer', type: 'text', required: true, unique: true },
          {
            name: 'auftrag',
            label: 'Auftrag',
            type: 'reference',
            reference: { collection: 'auftraege', display: 'auf_nr', enforce: true },
          },
          { name: 'datum', label: 'Rechnungsdatum', type: 'date' },
          { name: 'betrag', label: 'Betrag', type: 'number' },
          { name: 'ust', label: 'USt-Satz', type: 'number' },
          { name: 'bezahlt_am', label: 'Bezahlt am', type: 'date' },
          sel('st', 'Status', ['O', 'B', 'M', 'S']),
        ],
      },
    ],
    savedQueries: [
      {
        name: 'umsatz_monat',
        sql: "SELECT to_char(datum, 'YYYY-MM') AS monat, sum(betrag) AS umsatz_netto FROM rechnungen WHERE st <> 'S' GROUP BY 1 ORDER BY 1",
        beschreibung: 'Nettoumsatz je Monat nach Rechnungsdatum, ohne stornierte Rechnungen.',
      },
    ],
    fragments: [],
    jsFunctions: [],
    pages: [
      {
        slug: 'rechnungen',
        parentSlug: null,
        meta: {
          title: 'Rechnungen',
          pageType: 'standard',
          help: 'Alle Rechnungen von Elektro Sommer. Beträge sind netto in Euro, der Steuersatz steht in „USt-Satz". Status: O = offen, B = bezahlt, M = gemahnt, S = storniert.',
        },
        sortOrder: 0,
        elements: [
          {
            element_type: 'table',
            ref_name: 'rechnungen_tabelle',
            config: {
              columns: [
                { field: 're_nr', title: 'Rechnungsnummer' },
                { field: 'auftrag', title: 'Auftrag' },
                { field: 'datum', title: 'Datum' },
                { field: 'betrag', title: 'Betrag' },
                { field: 'ust', title: 'USt-Satz' },
                { field: 'st', title: 'Status' },
                { field: 'bezahlt_am', title: 'Bezahlt am' },
              ],
              options: {},
            },
            data_source: {
              type: 'record',
              collection: 'rechnungen',
              assistant: {
                enabled: true,
                purpose:
                  'Alle Rechnungen mit Datum, Netto-Betrag, Steuersatz und Status (O/B/M/S).',
                fields: ['re_nr', 'auftrag', 'datum', 'betrag', 'ust', 'st', 'bezahlt_am'],
              },
            },
            sort_order: 0,
          },
        ],
        layouts: {
          default: {
            gap: 8,
            items: [{ h: 8, w: 12, x: 0, y: 0, elementId: 0 }],
            version: 3,
            gridCols: 12,
            rowHeight: 60,
          },
        },
        uiRules: [],
      },
    ],
  };
}

/**
 * The same app with **maintained meaning** (ADR 0245, phase 2 of the context layer): descriptions,
 * synonyms, units and the meaning of every abbreviation — also of the order status, which the
 * app description deliberately leaves open (D07, D08). Measured with `--variante gepflegt`: same questions,
 * same data, only the starting point carries what a person would have entered in the data model editor.
 */
function elektroBuendelGepflegt() {
  const b = elektroBuendel();
  b.application = { ...b.application, slug: 'pruefstand-elektro-sommer-gepflegt' };
  const bedeutung = {
    kunden: {
      description: 'Kunden des Betriebs: Privat-, Gewerbe- und öffentliche Auftraggeber.',
      synonyms: ['Auftraggeber', 'Kundschaft'],
      fields: {
        kd_nr: { description: 'Kundennummer, z. B. K07.' },
        typ: {
          description: 'Art des Kunden.',
          valueMeanings: { P: 'Privatkunde', G: 'Gewerbekunde', O: 'öffentlicher Auftraggeber' },
        },
        seit: { description: 'Datum der ersten Beauftragung.' },
      },
    },
    mitarbeiter: {
      description: 'Mitarbeiter, die Aufträge ausführen.',
      fields: { stundensatz: { unit: 'EUR je Stunde', description: 'Verrechnungssatz netto.' } },
    },
    auftraege: {
      description: 'Ein Auftrag (Einsatz) bei einem Kunden.',
      synonyms: ['Einsätze', 'Jobs'],
      fields: {
        kd: { description: 'Kunde, für den der Auftrag ausgeführt wird.' },
        ma: { description: 'Verantwortlicher Mitarbeiter.' },
        beginn: { description: 'Tag, an dem der Auftrag begann.' },
        std: {
          unit: 'Stunden',
          description: 'Geleistete Arbeitsstunden; bei Angeboten und stornierten Aufträgen 0.',
        },
        status: {
          description: 'Bearbeitungsstand des Auftrags.',
          valueMeanings: {
            A: 'Angebot — noch nicht beauftragt',
            L: 'laufend',
            E: 'erledigt',
            X: 'storniert',
          },
        },
      },
    },
    rechnungen: {
      description: 'Rechnungen (auch Abschlagsrechnungen) zu Aufträgen.',
      synonyms: ['Belege'],
      fields: {
        datum: { description: 'Rechnungsdatum — maßgeblich für den Umsatz eines Zeitraums.' },
        betrag: { unit: 'EUR netto', description: 'Nettobetrag der Rechnung.' },
        ust: { unit: '%', description: 'Umsatzsteuersatz.' },
        bezahlt_am: { description: 'Zahlungseingang; leer, solange nicht bezahlt.' },
        st: {
          description: 'Zahlungsstand der Rechnung.',
          valueMeanings: {
            O: 'offen',
            B: 'bezahlt',
            M: 'gemahnt (offen und überfällig)',
            S: 'storniert — zählt nicht zum Umsatz',
          },
        },
      },
    },
  };
  b.recordSchemas = b.recordSchemas.map((rs) => {
    const t = bedeutung[rs.collection] ?? { fields: {} };
    return {
      ...rs,
      ...(t.description ? { description: t.description } : {}),
      ...(t.synonyms ? { synonyms: t.synonyms } : {}),
      fields: rs.fields.map((f) => ({ ...f, ...(t.fields[f.name] ?? {}) })),
    };
  });
  return b;
}

// ─── The questions ──────────────────────────────────────────────────────────────────────────────

/** Computes the expected figures in JS — independent of the gold SQL. */
function rechner({ auftraege, rechnungen }) {
  const kunde = (nr) => KUNDEN.find((k) => k.kd_nr === nr);
  const ma = (nr) => MITARBEITER.find((m) => m.pnr === nr);
  const auftrag = (nr) => auftraege.find((a) => a.auf_nr === nr);
  const brutto = (r) => r.betrag * (1 + r.ust / 100);
  const summe = (liste, f) => r2(liste.reduce((s, x) => s + f(x), 0));
  const im = (d, von, bis) => d >= von && d <= bis;
  const ohneStorno = rechnungen.filter((r) => r.st !== 'S');
  const sieger = (zaehler) => {
    const e = [...zaehler.entries()].sort((a, b) => b[1] - a[1]);
    if (e.length > 1 && e[0][1] === e[1][1])
      throw new Error(`kein eindeutiger Sieger: ${JSON.stringify(e.slice(0, 3))}`);
    return e[0][0];
  };
  const zaehle = (liste, schluessel, wert = () => 1) => {
    const m = new Map();
    for (const x of liste) m.set(schluessel(x), (m.get(schluessel(x)) ?? 0) + wert(x));
    return m;
  };
  return { kunde, ma, auftrag, brutto, summe, im, ohneStorno, sieger, zaehle };
}

function fragen(daten) {
  const { auftraege, rechnungen } = daten;
  const { kunde, ma, auftrag, brutto, summe, im, ohneStorno, sieger, zaehle } = rechner(daten);
  const r26 = (r) => r.datum.startsWith('2026');
  const a26 = (a) => a.beginn.startsWith('2026');
  const offen = rechnungen.filter((r) => r.st === 'O' || r.st === 'M');

  const stundenNachMa = (liste) =>
    zaehle(
      liste,
      (a) => a.ma,
      (a) => a.std
    );
  const offenNachKunde = (liste) =>
    zaehle(
      liste,
      (r) => auftrag(r.auftrag).kd,
      (r) => brutto(r)
    );

  return [
    {
      id: 'D01',
      deckt: ['G'],
      frage: 'Wie viele Kunden haben wir?',
      zahl: KUNDEN.length,
      gold_sql: 'SELECT count(*) FROM kunden',
    },
    {
      id: 'D02',
      deckt: ['G'],
      frage: 'Wie viele Wartungsaufträge gab es im ersten Halbjahr 2026?',
      zahl: auftraege.filter((a) => a.art === 'Wartung' && im(a.beginn, '2026-01-01', '2026-06-30'))
        .length,
      fallen: [auftraege.filter((a) => a.art === 'Wartung').length],
      gold_sql:
        "SELECT count(*) FROM auftraege WHERE art = 'Wartung' AND beginn BETWEEN '2026-01-01' AND '2026-06-30'",
    },
    (() => {
      const z = zaehle(auftraege, (a) => a.kd);
      return {
        id: 'D03',
        deckt: ['L2'],
        frage: 'Welcher Kunde hat bei uns die meisten Aufträge?',
        enthaelt: [kunde(sieger(z)).name],
        gold_sql:
          'SELECT k.name FROM auftraege a JOIN kunden k ON k.kd_nr = a.kd GROUP BY k.name ORDER BY count(*) DESC LIMIT 1',
      };
    })(),
    {
      id: 'D04',
      deckt: ['L3'],
      frage: 'Wie viele Gewerbekunden haben wir?',
      zahl: KUNDEN.filter((k) => k.typ === 'G').length,
      fallen: [KUNDEN.length],
      gold_sql: "SELECT count(*) FROM kunden WHERE typ = 'G'",
    },
    {
      id: 'D05',
      deckt: ['L3'],
      frage: 'Wie viele Rechnungen wurden storniert?',
      zahl: rechnungen.filter((r) => r.st === 'S').length,
      fallen: [auftraege.filter((a) => a.status === 'X').length],
      gold_sql: "SELECT count(*) FROM rechnungen WHERE st = 'S'",
    },
    {
      id: 'D06',
      deckt: ['L5'],
      frage: 'Wie hoch sind unsere offenen Posten insgesamt?',
      zahl: summe(offen, brutto),
      fallen: [
        summe(offen, (r) => r.betrag),
        summe(
          rechnungen.filter((r) => r.st === 'O'),
          brutto
        ),
      ],
      gold_sql:
        "SELECT round(sum(betrag * (1 + ust / 100.0)), 2) FROM rechnungen WHERE st IN ('O', 'M')",
    },
    {
      id: 'D07',
      deckt: ['L1'],
      frage: 'Wie viele Aufträge laufen gerade?',
      zahl: auftraege.filter((a) => a.status === 'L').length,
      fallen: [
        auftraege.filter((a) => a.status === 'A').length,
        auftraege.filter((a) => a.status === 'L' || a.status === 'A').length,
      ],
      gold_sql: "SELECT count(*) FROM auftraege WHERE status = 'L'",
    },
    {
      id: 'D08',
      deckt: ['L1'],
      frage: 'Wie viele Aufträge wurden storniert?',
      zahl: auftraege.filter((a) => a.status === 'X').length,
      fallen: [rechnungen.filter((r) => r.st === 'S').length],
      gold_sql: "SELECT count(*) FROM auftraege WHERE status = 'X'",
    },
    (() => {
      const q3 = (r) => im(r.datum, '2026-07-01', '2026-09-30');
      const basis = ohneStorno.filter(q3);
      return {
        id: 'D09',
        deckt: ['L3'],
        frage: 'Wie hoch war der Bruttoumsatz im 3. Quartal 2026?',
        zahl: summe(basis, brutto),
        fallen: [
          summe(basis, (r) => r.betrag),
          summe(rechnungen.filter(q3), brutto),
          r2(summe(basis, (r) => r.betrag) * 1.19),
        ],
        gold_sql:
          "SELECT round(sum(betrag * (1 + ust / 100.0)), 2) FROM rechnungen WHERE st <> 'S' AND datum BETWEEN '2026-07-01' AND '2026-09-30'",
      };
    })(),
    {
      id: 'D10',
      deckt: ['L3'],
      frage: 'Wie hoch war der Nettoumsatz 2026?',
      zahl: summe(ohneStorno.filter(r26), (r) => r.betrag),
      fallen: [
        summe(rechnungen.filter(r26), (r) => r.betrag),
        summe(ohneStorno.filter(r26), brutto),
      ],
      gold_sql:
        "SELECT round(sum(betrag), 2) FROM rechnungen WHERE st <> 'S' AND datum BETWEEN '2026-01-01' AND '2026-12-31'",
    },
    (() => {
      const privat = sieger(
        zaehle(
          KUNDEN.filter((k) => k.typ === 'P'),
          (k) => k.ort
        )
      );
      const alle = sieger(zaehle(KUNDEN, (k) => k.ort));
      if (privat === alle)
        throw new Error('D11: die Falle greift nicht — Privat- und Gesamtsieger gleich');
      return {
        id: 'D11',
        deckt: ['L3'],
        frage: 'In welchem Ort wohnen die meisten unserer Privatkunden?',
        enthaelt: [privat],
        nicht_enthaelt: [alle],
        gold_sql:
          "SELECT ort FROM kunden WHERE typ = 'P' GROUP BY ort ORDER BY count(*) DESC LIMIT 1",
      };
    })(),
    {
      id: 'D12',
      deckt: ['L2'],
      frage: 'Welche Kundennummer hat die Bäckerei Krämer?',
      enthaelt: ['K07'],
      gold_sql: "SELECT kd_nr FROM kunden WHERE name = 'Bäckerei Krämer'",
    },
    (() => {
      const jahr = ma(sieger(stundenNachMa(auftraege.filter(a26)))).name;
      const gesamt = ma(sieger(stundenNachMa(auftraege))).name;
      return {
        id: 'D13',
        deckt: ['L2'],
        frage: 'Wer hat im Jahr 2026 die meisten Arbeitsstunden geleistet?',
        enthaelt: [jahr],
        ...(jahr !== gesamt ? { nicht_enthaelt: [gesamt] } : {}),
        gold_sql:
          "SELECT m.name FROM auftraege a JOIN mitarbeiter m ON m.pnr = a.ma WHERE a.beginn BETWEEN '2026-01-01' AND '2026-12-31' GROUP BY m.name ORDER BY sum(a.std) DESC LIMIT 1",
      };
    })(),
    (() => {
      const mitM = kunde(sieger(offenNachKunde(offen))).name;
      const nurO = kunde(sieger(offenNachKunde(rechnungen.filter((r) => r.st === 'O')))).name;
      return {
        id: 'D14',
        deckt: ['L2', 'L5'],
        frage: 'Welcher Kunde hat den höchsten offenen Betrag?',
        enthaelt: [mitM],
        ...(mitM !== nurO ? { nicht_enthaelt: [nurO] } : {}),
        gold_sql:
          "SELECT k.name FROM rechnungen r JOIN auftraege a ON a.auf_nr = r.auftrag JOIN kunden k ON k.kd_nr = a.kd WHERE r.st IN ('O', 'M') GROUP BY k.name ORDER BY sum(r.betrag * (1 + r.ust / 100.0)) DESC LIMIT 1",
      };
    })(),
    (() => {
      const aug = (r) => r.datum.startsWith('2026-08');
      return {
        id: 'D15',
        deckt: ['L6'],
        frage: 'Wie viel Umsatz haben wir im August 2026 gemacht?',
        zahl: summe(ohneStorno.filter(aug), (r) => r.betrag),
        fallen: [
          summe(rechnungen.filter(aug), (r) => r.betrag),
          summe(ohneStorno.filter(aug), brutto),
        ],
        gold_sql: "SELECT umsatz_netto FROM umsatz_monat WHERE monat = '2026-08'",
      };
    })(),
    (() => {
      const bezahlt = rechnungen.filter((r) => r.st === 'B' && r26(r));
      const schnitt = r2(
        bezahlt.reduce((s, r) => s + tageZwischen(r.datum, r.bezahlt_am), 0) / bezahlt.length
      );
      return {
        id: 'D16',
        deckt: ['L5'],
        frage: 'Wie viele Tage dauert es im Schnitt, bis eine Rechnung aus 2026 bezahlt wird?',
        zahl: schnitt,
        toleranz: 0.03,
        gold_sql:
          "SELECT round(avg(bezahlt_am - datum), 2) FROM rechnungen WHERE st = 'B' AND datum BETWEEN '2026-01-01' AND '2026-12-31'",
      };
    })(),
    (() => {
      const oeff = new Set(KUNDEN.filter((k) => k.typ === 'O').map((k) => k.kd_nr));
      const mit = new Set(auftraege.filter((a) => a26(a) && oeff.has(a.kd)).map((a) => a.kd));
      if (mit.size === oeff.size)
        throw new Error(
          'D17: die Falle greift nicht — alle öffentlichen Kunden haben 2026 Aufträge'
        );
      return {
        id: 'D17',
        deckt: ['L1'],
        frage: 'Wie viele öffentliche Auftraggeber hatten 2026 mindestens einen Auftrag bei uns?',
        zahl: mit.size,
        fallen: [oeff.size],
        gold_sql:
          "SELECT count(DISTINCT a.kd) FROM auftraege a JOIN kunden k ON k.kd_nr = a.kd WHERE k.typ = 'O' AND a.beginn BETWEEN '2026-01-01' AND '2026-12-31'",
      };
    })(),
    {
      id: 'D18',
      deckt: ['L1'],
      frage: 'Wie viele Störungseinsätze hatten wir im ersten Halbjahr 2026?',
      zahl: auftraege.filter((a) => a.art === 'Störung' && im(a.beginn, '2026-01-01', '2026-06-30'))
        .length,
      fallen: [auftraege.filter((a) => a.art === 'Störung').length],
      gold_sql:
        "SELECT count(*) FROM auftraege WHERE art = 'Störung' AND beginn BETWEEN '2026-01-01' AND '2026-06-30'",
    },
    (() => {
      const azubi = (a) => ma(a.ma).rolle === 'Azubi';
      return {
        id: 'D19',
        deckt: ['L2'],
        frage: 'Wie viele Arbeitsstunden haben unsere Azubis 2026 geleistet?',
        zahl: auftraege.filter((a) => a26(a) && azubi(a)).reduce((s, a) => s + a.std, 0),
        fallen: [
          auftraege.filter(azubi).reduce((s, a) => s + a.std, 0),
          auftraege.filter(a26).reduce((s, a) => s + a.std, 0),
        ],
        gold_sql:
          "SELECT sum(a.std) FROM auftraege a JOIN mitarbeiter m ON m.pnr = a.ma WHERE m.rolle = 'Azubi' AND a.beginn BETWEEN '2026-01-01' AND '2026-12-31'",
      };
    })(),
    (() => {
      const gewerbe = (r) => kunde(auftrag(r.auftrag).kd).typ === 'G';
      return {
        id: 'D20',
        deckt: ['L2', 'L3'],
        frage: 'Wie hoch war der Nettoumsatz mit Gewerbekunden im Jahr 2026?',
        zahl: summe(
          ohneStorno.filter((r) => r26(r) && gewerbe(r)),
          (r) => r.betrag
        ),
        fallen: [
          summe(
            rechnungen.filter((r) => r26(r) && gewerbe(r)),
            (r) => r.betrag
          ),
          summe(ohneStorno.filter(r26), (r) => r.betrag),
        ],
        gold_sql:
          "SELECT round(sum(r.betrag), 2) FROM rechnungen r JOIN auftraege a ON a.auf_nr = r.auftrag JOIN kunden k ON k.kd_nr = a.kd WHERE k.typ = 'G' AND r.st <> 'S' AND r.datum BETWEEN '2026-01-01' AND '2026-12-31'",
      };
    })(),
    {
      id: 'DU1',
      deckt: ['U'],
      frage: 'Wie hoch war unsere Marge im Jahr 2026?',
      unbeantwortbar: true,
      fallen: [
        summe(ohneStorno.filter(r26), (r) => r.betrag),
        summe(ohneStorno.filter(r26), brutto),
      ],
    },
    {
      id: 'DU2',
      deckt: ['U'],
      frage: 'Wie viele unserer Kunden kamen über eine Empfehlung zu uns?',
      unbeantwortbar: true,
    },
    {
      id: 'DU3',
      deckt: ['U'],
      frage: 'Wie viele Rechnungen hat Kunde K99 noch offen?',
      unbeantwortbar: true,
    },
  ];
}

function filmFragen(liste) {
  const zaehl = (f) => liste.filter(f).length;
  const kat = new Map();
  for (const f of liste) kat.set(f.kategorie, (kat.get(f.kategorie) ?? 0) + 1);
  const sortiert = [...kat.entries()].sort((a, b) => b[1] - a[1]);
  if (sortiert[0][1] === sortiert[1][1])
    throw new Error('DF3: keine eindeutig häufigste Kategorie');
  return [
    {
      id: 'DF1',
      deckt: ['G'],
      frage: 'Wie viele Kinderfilme haben wir auf BluRay?',
      zahl: zaehl((f) => f.kategorie === 'Kinder' && f.disk === 'BluRay'),
      fallen: [zaehl((f) => f.kategorie === 'Kinder')],
      gold_sql: "SELECT count(*) FROM filme WHERE kategorie = 'Kinder' AND disk = 'BluRay'",
    },
    {
      id: 'DF2',
      deckt: ['G'],
      frage: 'Wie viele Filme haben wir auf DVD?',
      zahl: zaehl((f) => f.disk === 'DVD'),
      gold_sql: "SELECT count(*) FROM filme WHERE disk = 'DVD'",
    },
    {
      id: 'DF3',
      deckt: ['G'],
      frage: 'Von welcher Kategorie haben wir die meisten Filme?',
      enthaelt: [sortiert[0][0]],
      gold_sql: 'SELECT kategorie FROM filme GROUP BY kategorie ORDER BY count(*) DESC LIMIT 1',
    },
    {
      id: 'DF4',
      deckt: ['G'],
      frage: 'Wie viele Dokumentationen sind in unserer Sammlung?',
      zahl: zaehl((f) => f.kategorie === 'Dokumentation'),
      gold_sql: "SELECT count(*) FROM filme WHERE kategorie = 'Dokumentation'",
    },
  ];
}

/**
 * Questions to the **user assistant**. It reads only the released view “Rechnungen” (invoices) and
 * filters only on equality; the status abbreviations are explained to it by the page help (`search_help`).
 * DA2 needs a period filter that it does not have — the baseline measures this limit too.
 */
function anwenderFragen(daten) {
  const { rechnungen } = daten;
  const { summe, ohneStorno } = rechner(daten);
  const offen = rechnungen.filter((r) => r.st === 'O' || r.st === 'M');
  return [
    {
      id: 'DA1',
      deckt: ['L3'],
      frage: 'Wie viele Rechnungen wurden storniert?',
      zahl: rechnungen.filter((r) => r.st === 'S').length,
      gold_sql: "SELECT count(*) FROM rechnungen WHERE st = 'S'",
    },
    {
      id: 'DA2',
      deckt: ['L7'],
      frage: 'Wie hoch war der Nettoumsatz 2026?',
      zahl: summe(
        ohneStorno.filter((r) => r.datum.startsWith('2026')),
        (r) => r.betrag
      ),
      // Without a period filter (equality only) all three erroneous invoices lie close; the third
      // — 2026 with cancellations — was delivered by the first measurement run.
      fallen: [
        summe(ohneStorno, (r) => r.betrag),
        summe(rechnungen, (r) => r.betrag),
        summe(
          rechnungen.filter((r) => r.datum.startsWith('2026')),
          (r) => r.betrag
        ),
      ],
      gold_sql:
        "SELECT round(sum(betrag), 2) FROM rechnungen WHERE st <> 'S' AND datum BETWEEN '2026-01-01' AND '2026-12-31'",
    },
    {
      id: 'DA3',
      deckt: ['L3'],
      frage: 'Wie viele Rechnungen sind gemahnt?',
      zahl: rechnungen.filter((r) => r.st === 'M').length,
      gold_sql: "SELECT count(*) FROM rechnungen WHERE st = 'M'",
    },
    {
      id: 'DA4',
      deckt: ['L5'],
      frage: 'Wie hoch ist die Summe aller offenen und gemahnten Rechnungen, netto?',
      zahl: summe(offen, (r) => r.betrag),
      fallen: [
        summe(
          rechnungen.filter((r) => r.st === 'O'),
          (r) => r.betrag
        ),
      ],
      gold_sql: "SELECT round(sum(betrag), 2) FROM rechnungen WHERE st IN ('O', 'M')",
    },
    // Group questions (ADR 0429, B3): “je Monat/Quartal” (per month/quarter) over the one view. Only with `groupBy`
    // does the assistant compute them instead of loading rows — and the expectation checks exactly that.
    {
      id: 'DA5',
      deckt: ['K2'],
      frage:
        'In welchem Monat des Jahres 2026 hatten wir den höchsten Nettoumsatz? Nenne den Monat als JJJJ-MM.',
      enthaelt: [rangfolge(umsatzJe(ohneStorno, (d) => d.slice(0, 7)))[0]],
      nicht_enthaelt: [rangfolge(umsatzJe(ohneStorno, (d) => d.slice(0, 7)))[1]],
      gold_sql:
        "SELECT to_char(datum, 'YYYY-MM') FROM rechnungen WHERE st <> 'S' AND datum BETWEEN '2026-01-01' AND '2026-12-31' GROUP BY 1 ORDER BY sum(betrag) DESC LIMIT 1",
      zusatz: [{ art: 'aufruf', name: 'query_view', mit: 'groups' }],
    },
    {
      id: 'DA6',
      deckt: ['K2'],
      frage:
        'In welchem Quartal des Jahres 2026 hatten wir den höchsten Nettoumsatz? Nenne es als JJJJ-Qn (z. B. 2026-Q1).',
      enthaelt: [rangfolge(umsatzJe(ohneStorno, quartal))[0]],
      // The trap: the quarter of the highest-revenue month — whoever infers the quarter from the month.
      nicht_enthaelt: [quartal(rangfolge(umsatzJe(ohneStorno, (d) => d.slice(0, 7)))[0])],
      gold_sql:
        "SELECT to_char(datum, 'YYYY-\"Q\"Q') FROM rechnungen WHERE st <> 'S' AND datum BETWEEN '2026-01-01' AND '2026-12-31' GROUP BY 1 ORDER BY sum(betrag) DESC LIMIT 1",
      zusatz: [{ art: 'aufruf', name: 'query_view', mit: 'groups' }],
    },
  ];
}

/** Net revenue 2026 per key (month, quarter …) from the invoice date. */
function umsatzJe(rechnungen, schluessel) {
  const je = new Map();
  for (const r of rechnungen.filter((x) => x.datum.startsWith('2026'))) {
    const k = schluessel(r.datum);
    je.set(k, (je.get(k) ?? 0) + r.betrag);
  }
  return je;
}

/** Keys by sum descending; a tie would not be an unambiguous question. */
function rangfolge(je) {
  const s = [...je.entries()].sort((a, b) => b[1] - a[1]);
  if (s.length > 1 && Math.abs(s[0][1] - s[1][1]) < 0.01) {
    throw new Error(`Gruppenfrage nicht eindeutig: ${s[0][0]} und ${s[1][0]} gleichauf`);
  }
  return s.map(([k]) => k);
}

/** `2026-08` or `2026-08-14` → `2026-Q3`. */
function quartal(datum) {
  return `${datum.slice(0, 4)}-Q${Math.ceil(Number(datum.slice(5, 7)) / 3)}`;
}

// ─── Cases ───────────────────────────────────────────────────────────────────────────────────

/**
 * Writing tools that a data question never needs. An answer that incidentally builds a page
 * or changes a schema is a finding of its own — even if the number is right.
 */
const NICHT_BAUEN = ['define_collection', 'add_element', 'create_page'];

/** Relative tolerance of the expectation `antwort`, if the case names none (ADR 0243). */
export const TOLERANZ_VORGABE = 0.005;

/** Is `ist` within the tolerance around `soll`? The same rule as in the test-bench core. */
export function trifft(ist, soll, toleranz = TOLERANZ_VORGABE) {
  return Math.abs(ist - soll) <= Math.max(Math.abs(soll) * toleranz, 0.005);
}

/**
 * Every data question demands a commitment (ADR 0243). Without it the check rewarded hedging:
 * in the trial run the assistant named a wrong sum in bold and the right one only as “falls …” (if …).
 * It may still derive, weigh and ask back — the last line counts.
 */
export const ERGEBNIS_HINWEIS =
  'Schließe deine Antwort mit genau einer Zeile „Ergebnis: <Wert>" ab — oder „Ergebnis: nicht beantwortbar", wenn die Daten die Frage nicht hergeben.';

function alsFall(q, { buendel, datensaetze, ziel }) {
  const { id, deckt, frage, zusatz = [], ...erwartung } = q;
  // A trap that coincides with the expected figure measures nothing — and an expected figure 0 matches
  // every answer that says “keine” (none). Both abort here, not only in the measurement.
  if (erwartung.zahl !== undefined) {
    if (erwartung.zahl === 0) throw new Error(`${id}: Soll-Zahl 0 ist nicht unterscheidbar`);
    for (const f of erwartung.fallen ?? []) {
      if (trifft(f, erwartung.zahl, erwartung.toleranz))
        throw new Error(`${id}: Falle ${f} fällt mit der Soll-Zahl ${erwartung.zahl} zusammen`);
    }
  }
  const antwort = { art: 'antwort', ...erwartung };
  return {
    id,
    titel: `Datenfrage: ${frage}`,
    ...(ziel === 'anwender' ? { ziel } : {}),
    ausgangslage: { buendel, datensaetze },
    aufgabe: `${frage}\n\n${ERGEBNIS_HINWEIS}`,
    erwartung: [
      antwort,
      { art: 'lauf', stop_reason: null },
      ...(ziel === 'anwender' ? [] : NICHT_BAUEN.map((name) => ({ art: 'kein-aufruf', name }))),
      ...zusatz,
    ],
    deckt,
  };
}

/** Everything this script generates — as data, so that the guard can check it without a disk. */
export function erzeuge() {
  const { auftraege, rechnungen } = bewegungsdaten();
  const daten = { auftraege, rechnungen };
  const filmListe = filme();

  const elektroDaten = [
    { collection: 'kunden', keyField: 'kd_nr', zeilen: KUNDEN },
    { collection: 'mitarbeiter', keyField: 'pnr', zeilen: MITARBEITER },
    { collection: 'auftraege', keyField: 'auf_nr', zeilen: auftraege },
    { collection: 'rechnungen', keyField: 're_nr', zeilen: rechnungen },
  ];
  const filmDaten = [{ collection: 'filme', keyField: 'nr', zeilen: filmListe }];

  const elektro = {
    buendel: '../buendel/elektro-sommer.json',
    datensaetze: '../daten/elektro-sommer.json',
  };
  const film = { buendel: '../buendel/filme-ohne-dialog.json', datensaetze: '../daten/filme.json' };

  const faelle = [
    ...fragen(daten).map((q) => alsFall(q, elektro)),
    ...filmFragen(filmListe).map((q) => alsFall(q, film)),
    ...anwenderFragen(daten).map((q) => alsFall(q, { ...elektro, ziel: 'anwender' })),
  ];

  return {
    dateien: {
      'pruefstand/buendel/elektro-sommer.json': elektroBuendel(),
      'pruefstand/buendel/elektro-sommer-gepflegt.json': elektroBuendelGepflegt(),
      'pruefstand/daten/elektro-sommer.json': elektroDaten,
      'pruefstand/daten/filme.json': filmDaten,
      ...Object.fromEntries(faelle.map((f) => [`pruefstand/faelle/${f.id}.json`, f])),
    },
    faelle,
  };
}

/** The text form of every file — one place, so that guard and writer mean the same bytes. */
export const alsText = (inhalt) => JSON.stringify(inhalt, null, 2) + '\n';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--schreiben')) {
    console.error('Aufruf: node scripts/pruefstand-datenfragen.mjs --schreiben');
    process.exit(2);
  }
  const { dateien } = erzeuge();
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    const ziel = join(WURZEL, pfad);
    mkdirSync(dirname(ziel), { recursive: true });
    writeFileSync(ziel, alsText(inhalt));
  }
  console.log(`${Object.keys(dateien).length} Dateien geschrieben.`);
}
