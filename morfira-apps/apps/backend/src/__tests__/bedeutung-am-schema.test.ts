import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  ddlPool: { connect: vi.fn() },
  queryReadOnly: vi.fn(),
}));
vi.mock('../services/records/collection-table.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/collection-table.js')>()),
  resolveCollectionTable: vi.fn(async () => ({
    appId: 7,
    collection: 'rechnungen',
    dbSchema: 'el',
    ident: '"el"."rechnungen"',
    schema: { collection: 'rechnungen', fields: [] },
  })),
}));

const { behalteBedeutung, collectionMetaJson, collectionMetaFields } =
  await import('../services/records/collection-meta.js');
const { feldSicht, ohneBedeutung } = await import('../services/ai/app-sicht.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

/**
 * ADR 0245 — meaning at the schema. The context layer's baseline recently failed on
 * value meanings (`X` = canceled); these tests pin down that maintained meaning reaches the AI,
 * that no path silently deletes it, and that confidential values do not travel as examples.
 */
interface Feld {
  name: string;
  type: string;
  description?: string;
  valueMeanings?: Record<string, string>;
  sensitivity?: 'personal';
}

describe('Kein Schreibweg löscht Bedeutung, die er nicht kennt', () => {
  const vorher: { description?: string; fields: Feld[] } = {
    description: 'Aufträge des Betriebs',
    fields: [
      {
        name: 'status',
        type: 'select',
        valueMeanings: { X: 'storniert' },
        description: 'Bearbeitungsstand',
      },
      { name: 'kd', type: 'text', sensitivity: 'personal' },
    ],
  };

  it('übernimmt die Bedeutung, wo das neue Schema keine nennt', () => {
    const nachher = behalteBedeutung(vorher, {
      fields: [
        { name: 'status', type: 'select' },
        { name: 'kd', type: 'text' },
        { name: 'neu', type: 'text' },
      ],
    });
    expect(nachher.description).toBe('Aufträge des Betriebs');
    expect(nachher.fields[0]).toMatchObject({ valueMeanings: { X: 'storniert' } });
    expect(nachher.fields[1]).toMatchObject({ sensitivity: 'personal' });
    expect(nachher.fields[2]).toEqual({ name: 'neu', type: 'text' });
  });

  it('folgt einer Umbenennung', () => {
    const nachher = behalteBedeutung(vorher, { fields: [{ name: 'stand', type: 'select' }] }, [
      { from: 'status', to: 'stand' },
    ]);
    expect(nachher.fields[0]).toMatchObject({ description: 'Bearbeitungsstand' });
  });

  it('lässt eine ausdrücklich genannte Bedeutung gelten', () => {
    const nachher = behalteBedeutung(vorher, {
      description: 'neu',
      fields: [{ name: 'status', type: 'select', description: 'anders' }],
    });
    expect(nachher.description).toBe('neu');
    // Whoever gives a statement gives the whole one: no mix of old and new.
    expect(nachher.fields[0]).toEqual({ name: 'status', type: 'select', description: 'anders' });
  });

  it('der Editor und die Versions-Rückgabe ersetzen, alle anderen behalten', () => {
    const daten = readFileSync(resolve(import.meta.dirname, '../routes/admin/data.ts'), 'utf8');
    const put = daten.slice(daten.indexOf("'/apps/:appId/records/schemas/:collection',"));
    expect(put.slice(0, 3000)).toContain("meanings: 'replace'");
    const ddl = readFileSync(resolve(import.meta.dirname, '../services/records/ddl.ts'), 'utf8');
    const buendel = ddl.slice(ddl.indexOf('export async function applyCollectionSchemas'));
    expect(buendel.slice(0, 3000)).toContain("meanings: 'replace'");
    // The default is “keep” — a new path that says nothing deletes nothing.
    expect(ddl).toContain("if (opts.meanings !== 'replace') schema = behalteBedeutung(");
  });

  it('die Tabellen-Bedeutung geht vollständig in die Spalte und zurück', () => {
    const json = collectionMetaJson({ description: ' x ', synonyms: [] });
    expect(JSON.parse(json)).toEqual({ description: 'x' });
    expect(collectionMetaFields({ description: 'x', synonyms: ['a', 3] })).toEqual({
      description: 'x',
      synonyms: ['a'],
    });
    expect(collectionMetaFields(null)).toEqual({});
  });
});

describe('Die KI sieht die Bedeutung', () => {
  it('feldSicht gibt Beschreibung, Synonyme, Wertebedeutungen, Einheit und Vertraulichkeit aus', () => {
    expect(
      feldSicht([
        {
          name: 'betrag',
          type: 'number',
          description: 'Rechnungsbetrag',
          synonyms: ['Summe'],
          unit: 'EUR netto',
        },
        { name: 'st', type: 'select', options: ['S'], valueMeanings: { S: 'storniert' } },
        { name: 'kd', type: 'text', sensitivity: 'personal' },
      ])
    ).toEqual([
      {
        name: 'betrag',
        type: 'number',
        description: 'Rechnungsbetrag',
        synonyms: ['Summe'],
        unit: 'EUR netto',
      },
      { name: 'st', type: 'select', options: ['S'], valueMeanings: { S: 'storniert' } },
      { name: 'kd', type: 'text', sensitivity: 'personal' },
    ]);
  });

  it('define_collection setzt keine Bedeutung (E3: Deutung nach Freigabe durch einen Menschen)', () => {
    expect(
      ohneBedeutung({
        fields: [{ name: 'a', type: 'text', description: 'x', valueMeanings: { A: 'b' } }],
      })
    ).toEqual({ fields: [{ name: 'a', type: 'text' }] });
    const d = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!.definition;
    expect(d.description).toContain('cannot be set here');
  });
});

describe('describe_collection zeigt Fakten und schützt vertrauliche Werte (E8)', () => {
  beforeEach(() => query.mockReset());

  it('maskiert vertrauliche Felder im Beispiel und profiliert sie nicht', async () => {
    const fields = [
      { name: 'name', type: 'select', options: ['A'], sensitivity: 'personal' },
      { name: 'st', type: 'select', options: ['O', 'S'], valueMeanings: { S: 'storniert' } },
    ];
    query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM app.application_record_schema'))
        return { rows: [{ fields, key_field: null, meta: { description: 'Rechnungen' } }] };
      if (s.includes('SELECT data FROM'))
        return { rows: [{ data: { name: 'Erika Muster', st: 'S' } }] };
      if (s.includes('AS n FROM "el"."rechnungen"') && !s.includes('GROUP BY'))
        return { rows: [{ n: '2' }] };
      if (s.includes('count("name") AS c0')) return { rows: [{ c0: '2', c1: '2' }] };
      if (s.includes('GROUP BY 1')) return { rows: [{ v: 'S', n: '2' }] };
      return { rows: [] };
    });
    const tool = AGENT_TOOLS.find((t) => t.definition.name === 'describe_collection')!;
    const out = JSON.parse(
      await tool.handler({ collection: 'rechnungen' }, { appId: 7, username: 'a' })
    );
    expect(out.description).toBe('Rechnungen');
    expect(out.sample).toEqual([{ name: '[vertraulich]', st: 'S' }]);
    expect(JSON.stringify(out)).not.toContain('Erika');
    expect(out.profile).toEqual({ name: { filled: 2 }, st: { filled: 2, values: { S: 2 } } });
    // The confidential select field gets no value distribution — not even requested.
    const verteilungen = query.mock.calls
      .map(([q]) => String(q))
      .filter((q) => q.includes('GROUP BY 1'));
    expect(verteilungen).toHaveLength(1);
    expect(verteilungen[0]).toContain('"st"');
  });
});
