import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { appBundleSchema } from '@morfira/zod-schemas';

import {
  hasValidLeitwegCheckDigits,
  looksLikeLeitwegId,
} from '../services/e-invoice/leitweg-id.js';

/**
 * The template “Rechnungen (Handwerk)” (Invoices (trades)) (ADR 0321) refers within its bundle **by name**:
 * actions to the report, buttons to actions, queries to tables and app variables. None of
 * these references goes through a compiler gate — a typo would only be noticed when a business locks its
 * first invoice (“Festschreiben”): an unknown `${app.X}` stays literally in place and breaks the SQL,
 * an unknown table fails only at runtime. What is checked is the bundle as the template's most recent
 * seed migration (213, ADR 0327) delivers it.
 */
const sql = readFileSync(
  new URL(
    '../../../../db/migrations/213_seed_app_templates_rechnungen_handwerk_leitweg.sql',
    import.meta.url
  ),
  'utf8'
);
const literal = /'(\{"(?:autarki|morfira)Export".*?)'::jsonb/s.exec(sql)?.[1];
// The seed wrote the marker under the former name; migration 323 renames it in the database.
const { autarkiExport, ...gesaet } = JSON.parse((literal ?? '').replace(/''/g, "'")) as Record<
  string,
  unknown
>;
const bundle = appBundleSchema.parse({ morfiraExport: autarkiExport, ...gesaet });

/** Every object in the tree, with the path to it — for checks across all levels. */
function* objekte(wert: unknown, pfad = ''): Generator<[Record<string, unknown>, string]> {
  if (Array.isArray(wert)) {
    for (const [i, x] of wert.entries()) yield* objekte(x, `${pfad}[${i}]`);
  } else if (wert && typeof wert === 'object') {
    const o = wert as Record<string, unknown>;
    yield [o, pfad];
    for (const [k, x] of Object.entries(o)) yield* objekte(x, `${pfad}.${k}`);
  }
}

const tabellen = new Set(bundle.recordSchemas?.map((s) => s.collection));
const variablen = new Set(bundle.variables?.map((v) => v.key));
const aktionen = new Map(bundle.actions?.map((a) => [a.name, a]));
const berichte = new Set(bundle.reports?.map((r) => r.name));

/** All query texts: SQL steps of the actions and SQL data sources of the pages. */
const abfragen: [string, string][] = [];
for (const [o, pfad] of objekte(bundle)) {
  if ((o['type'] === 'query' || o['type'] === 'sql') && typeof o['query'] === 'string') {
    abfragen.push([pfad, o['query']]);
  }
}

describe('Vorlage „Rechnungen (Handwerk)" (ADR 0321)', () => {
  it('wird von der jüngsten Seed-Migration ausgeliefert und trägt ihre Teile', () => {
    expect(bundle.application.slug).toBe('rechnungen-handwerk');
    expect([...tabellen].sort()).toEqual([
      'eingangsrechnungen',
      'kunden',
      'positionen',
      'rechnungen',
    ]);
    expect(berichte).toEqual(new Set(['Rechnung']));
    expect(abfragen.length).toBeGreaterThan(5);
  });

  it('nennt nur App-Variablen, die sie mitbringt', () => {
    const genannt = new Set(
      [...JSON.stringify(bundle).matchAll(/\$\{app\.([A-Za-z0-9_]+)/g)].map((m) => m[1])
    );
    expect(genannt.size).toBeGreaterThan(10);
    for (const name of genannt) expect(variablen, `\${app.${name}}`).toContain(name);
  });

  it('verweist nur auf vorhandene Berichte und Aktionen — mit allen Pflicht-Parametern', () => {
    for (const [o, pfad] of objekte(bundle)) {
      const bericht = o['_reportName'];
      if (typeof bericht === 'string') expect(berichte, `${pfad}: Bericht`).toContain(bericht);
      const name = o['_actionName'];
      if (typeof name !== 'string') continue;
      const aktion = aktionen.get(name);
      expect(aktion, `${pfad}: Aktion „${name}"`).toBeDefined();
      const params =
        (aktion?.config as { params?: { key: string; required?: boolean }[] }).params ?? [];
      const gegeben = Object.keys((o['params'] as Record<string, unknown> | undefined) ?? {});
      for (const p of params.filter((x) => x.required)) {
        expect(gegeben, `${pfad}: Pflicht-Parameter „${p.key}" für „${name}"`).toContain(p.key);
      }
    }
  });

  it('jede genannte Tabelle gibt es — in Konfiguration und SQL', () => {
    for (const [o, pfad] of objekte(bundle)) {
      if (typeof o['collection'] === 'string') expect(tabellen, pfad).toContain(o['collection']);
    }
    for (const [pfad, text] of abfragen) {
      // Names from WITH … AS (…) are intermediate results, not tables.
      const zwischen = new Set(
        [...text.matchAll(/\b([a-z_][a-z0-9_]*)\s+AS\s*\(/gi)].map((m) => m[1]!.toLowerCase())
      );
      for (const m of text.matchAll(
        /\b(?:FROM|JOIN|UPDATE|INTO)\s+([a-z_][a-z0-9_.]*)\b(?!\s*\()/gi
      )) {
        const name = m[1]!.toLowerCase();
        expect(name, `${pfad}: Tabelle ohne Schema (die App bestimmt es)`).not.toContain('.');
        if (!zwischen.has(name)) expect(tabellen, `${pfad}: ${name}`).toContain(name);
      }
    }
  });

  it('schreibt Rechnungen und Positionen fest und bewahrt alle Belege acht Jahre auf', () => {
    const schema = (name: string) => bundle.recordSchemas?.find((s) => s.collection === name);
    for (const name of ['rechnungen', 'positionen', 'eingangsrechnungen']) {
      expect(schema(name)?.retention, name).toEqual({ years: 8 });
    }
    for (const name of ['rechnungen', 'positionen']) {
      const lock = schema(name)?.lock;
      const felder = new Set(schema(name)?.fields.map((f) => f.name));
      expect(lock, name).toBeDefined();
      expect(felder, `${name}: Sperrfeld`).toContain(lock!.field);
      for (const f of lock!.editable ?? []) expect(felder, `${name}: änderbar`).toContain(f);
    }
    // What is still written after locking must remain changeable (shipping record).
    expect(schema('rechnungen')?.lock?.editable).toEqual(
      expect.arrayContaining(['versendet_am', 'versendet_an', 'nachricht_id', 'beleg_url'])
    );
  });

  it('legt nur Entwürfe als Beispiel an — Festgeschriebenes ließe sich nie wieder löschen', () => {
    const rechnungen = bundle.sampleRecords?.find((s) => s.collection === 'rechnungen');
    expect(rechnungen?.rows.length).toBeGreaterThan(0);
    for (const row of rechnungen?.rows ?? []) expect(row['status']).toBe('Entwurf');
    const positionen = bundle.sampleRecords?.find((s) => s.collection === 'positionen');
    for (const row of positionen?.rows ?? []) expect(row['gesperrt']).not.toBe(true);
  });

  // ADR 0327: the example ID `03241001-12345-67` had a wrong check digit — the authority's portal
  // would have rejected every invoice created after this pattern.
  it('jede Beispiel-Leitweg-ID ist gültig', () => {
    const kunden = bundle.sampleRecords?.find((s) => s.collection === 'kunden');
    const ids = (kunden?.rows ?? []).map((r) => r['leitweg_id']).filter(Boolean) as string[];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(looksLikeLeitwegId(id), id).toBe(true);
      expect(hasValidLeitwegCheckDigits(id), id).toBe(true);
    }
  });
});
