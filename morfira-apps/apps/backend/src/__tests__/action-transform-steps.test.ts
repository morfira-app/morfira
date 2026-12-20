import { describe, it, expect } from 'vitest';
import type { PoolClient } from 'pg';
import { aggregateStepSchema, transformStepSchema } from '@morfira/zod-schemas';

import { aggregateRows, applyTransform } from '../services/actions/transform-ops.js';

await import('../services/actions/steps.js'); // registers the handlers
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

function makeCtx(vars: Record<string, unknown>): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: undefined as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

describe('applyTransform (pure)', () => {
  const rows = [
    { id: 1, status: 'open', amount: '10' },
    { id: 2, status: 'closed', amount: '5' },
    { id: 3, status: 'open', amount: '20' },
  ];

  it('filters by equality', () => {
    const out = applyTransform(rows, [{ op: 'filter', field: 'status', operator: '==', value: 'open' }]);
    expect(out).toHaveLength(2);
    expect(out.map((r) => r['id'])).toEqual([1, 3]);
  });

  it('filters numerically with > on string values', () => {
    const out = applyTransform(rows, [{ op: 'filter', field: 'amount', operator: '>', value: '7' }]);
    expect(out.map((r) => r['id'])).toEqual([1, 3]);
  });

  it('renames a field, leaving rows without it untouched', () => {
    const out = applyTransform([{ a: 1 }, { b: 2 }], [{ op: 'rename', from: 'a', to: 'x' }]);
    expect(out).toEqual([{ x: 1 }, { b: 2 }]);
  });

  it('selects and drops fields', () => {
    expect(applyTransform([{ a: 1, b: 2, c: 3 }], [{ op: 'select', fields: ['a', 'c'] }])).toEqual([
      { a: 1, c: 3 },
    ]);
    expect(applyTransform([{ a: 1, b: 2 }], [{ op: 'drop', fields: ['b'] }])).toEqual([{ a: 1 }]);
  });

  it('sorts numerically and limits, without mutating the input', () => {
    const out = applyTransform(rows, [
      { op: 'sort', field: 'amount', dir: 'desc' },
      { op: 'limit', count: 2 },
    ]);
    expect(out.map((r) => r['id'])).toEqual([3, 1]);
    expect(rows[0]!['id']).toBe(1); // input untouched
  });

  it('applies operations left-to-right', () => {
    const out = applyTransform(rows, [
      { op: 'filter', field: 'status', operator: '==', value: 'open' },
      { op: 'select', fields: ['id'] },
    ]);
    expect(out).toEqual([{ id: 1 }, { id: 3 }]);
  });
});

describe('aggregateRows (pure)', () => {
  const rows = [
    { team: 'a', amount: 10 },
    { team: 'a', amount: 20 },
    { team: 'b', amount: 5 },
  ];

  it('computes flat metrics into a single record', () => {
    const out = aggregateRows(rows, [
      { op: 'count' },
      { op: 'sum', field: 'amount', resultField: 'total' },
      { op: 'avg', field: 'amount' },
    ]);
    expect(out).toEqual({ count_rows: 3, total: 35, avg_amount: 35 / 3 });
  });

  it('groups and aggregates per group', () => {
    const out = aggregateRows(
      rows,
      [{ op: 'sum', field: 'amount', resultField: 'total' }],
      'team'
    ) as Record<string, unknown>[];
    expect(out).toEqual([
      { team: 'a', total: 30 },
      { team: 'b', total: 5 },
    ]);
  });

  it('count_distinct and collect over a field', () => {
    const out = aggregateRows([{ x: 1 }, { x: 1 }, { x: 2 }], [
      { op: 'count_distinct', field: 'x' },
      { op: 'collect', field: 'x' },
    ]) as Record<string, unknown>;
    expect(out['count_distinct_x']).toBe(2);
    expect(out['collect_x']).toEqual([1, 1, 2]);
  });
});

describe('transform / aggregate step handlers', () => {
  it('transform reads vars.sourceKey and returns the reshaped rows', async () => {
    const ctx = makeCtx({ rows: [{ id: 1, status: 'open' }, { id: 2, status: 'closed' }] });
    const step = transformStepSchema.parse({
      type: 'transform',
      sourceKey: 'rows',
      resultKey: 'filtered',
      operations: [{ op: 'filter', field: 'status', operator: '==', value: 'open' }],
    });
    const out = await getStepHandler('transform')!(step, ctx);
    expect(out.output).toEqual([{ id: 1, status: 'open' }]);
  });

  it('aggregate returns grouped metrics', async () => {
    const ctx = makeCtx({ rows: [{ t: 'a', n: 1 }, { t: 'a', n: 2 }, { t: 'b', n: 4 }] });
    const step = aggregateStepSchema.parse({
      type: 'aggregate',
      sourceKey: 'rows',
      resultKey: 'agg',
      groupBy: 't',
      operations: [{ op: 'sum', field: 'n', resultField: 'sum' }],
    });
    const out = await getStepHandler('aggregate')!(step, ctx);
    expect(out.output).toEqual([
      { t: 'a', sum: 3 },
      { t: 'b', sum: 4 },
    ]);
  });

  it('throws when the source var is not an array', async () => {
    const ctx = makeCtx({ rows: 'nope' });
    const step = transformStepSchema.parse({
      type: 'transform',
      sourceKey: 'rows',
      resultKey: 'out',
      operations: [],
    });
    await expect(getStepHandler('transform')!(step, ctx)).rejects.toThrow();
  });
});

describe('applyTransform date/compute ops (R11)', () => {
  it('date format reformats to de locale (day.month.year)', () => {
    const out = applyTransform([{ d: '2026-01-15' }], [{ op: 'date', field: 'd', action: 'format', format: 'de', to: 'df' }]);
    expect(String(out[0]!['df'])).toMatch(/^15\.0?1\.2026$/);
  });

  it('date format date style is ISO yyyy-mm-dd', () => {
    const out = applyTransform([{ d: '2026-01-15' }], [{ op: 'date', field: 'd', action: 'format', format: 'date', to: 'iso' }]);
    expect(out[0]!['iso']).toBe('2026-01-15');
  });

  it('date add shifts by days/months', () => {
    const out = applyTransform([{ d: '2026-01-31' }], [{ op: 'date', field: 'd', action: 'add', addDays: 1, format: 'date', to: 'next' }]);
    expect(out[0]!['next']).toBe('2026-02-01');
  });

  it('date diff computes whole-day difference', () => {
    const out = applyTransform(
      [{ a: '2026-01-10', b: '2026-01-01' }],
      [{ op: 'date', field: 'a', action: 'diff', otherField: 'b', to: 'days' }]
    );
    expect(out[0]!['days']).toBe(9);
  });

  it('date start_of/end_of month', () => {
    const start = applyTransform([{ d: '2026-02-15' }], [{ op: 'date', field: 'd', action: 'start_of', unit: 'month', format: 'date', to: 's' }]);
    const end = applyTransform([{ d: '2026-02-15' }], [{ op: 'date', field: 'd', action: 'end_of', unit: 'month', format: 'date', to: 'e' }]);
    expect(start[0]!['s']).toBe('2026-02-01');
    expect(end[0]!['e']).toBe('2026-02-28');
  });

  it('invalid date yields null', () => {
    const out = applyTransform([{ d: 'nope' }], [{ op: 'date', field: 'd', action: 'format', to: 'x' }]);
    expect(out[0]!['x']).toBeNull();
  });

  it('compute does whitelisted arithmetic and guards divide-by-zero', () => {
    expect(applyTransform([{ a: 6, b: 2 }], [{ op: 'compute', to: 'r', operator: '/', left: 'a', right: 'b' }])[0]!['r']).toBe(3);
    expect(applyTransform([{ a: 6, b: 0 }], [{ op: 'compute', to: 'r', operator: '/', left: 'a', right: 'b' }])[0]!['r']).toBeNull();
    expect(applyTransform([{ a: 3, b: 4 }], [{ op: 'compute', to: 'r', operator: '*', left: 'a', right: 'b' }])[0]!['r']).toBe(12);
  });
});

describe('transform: filter vergleicht mit dem aufgelösten Wert (Seite „Bücher")', () => {
  // The load action filtered the Google hits on `value: "${params.isbn}"` and until
  // 2026-10-30 compared with this literal text — “no matching book” for every ISBN.
  it('löst ${params.*} und ${vars.*} im Vergleichswert auf', async () => {
    const handler = getStepHandler('transform')!;
    const ctx = makeCtx({
      lookup: {
        body: {
          items: [
            { id: 'a', volumeInfo: { industryIdentifiers: [{ identifier: 'X' }] } },
            { id: 'b', volumeInfo: { industryIdentifiers: [{ identifier: '9780135957059' }] } },
          ],
        },
      },
    });
    ctx.context.params = { isbn: '9780135957059' };
    const step = transformStepSchema.parse({
      type: 'transform',
      sourceKey: 'lookup.body.items',
      resultKey: 'matches',
      operations: [
        { op: 'explode', field: 'volumeInfo.industryIdentifiers' },
        {
          op: 'filter',
          field: 'volumeInfo.industryIdentifiers.identifier',
          operator: '==',
          value: '${params.isbn}',
        },
      ],
    });
    const { output } = await handler(step, ctx);
    expect((output as Array<{ id: string }>).map((r) => r.id)).toEqual(['b']);
  });
});

describe('set_variable übernimmt kein `${…}` für ein fehlendes Blatt (Seite „Bücher")', () => {
  it('ein fehlendes Feld der Google-Antwort wird leer, ein Tippfehler im Variablennamen bleibt sichtbar', async () => {
    const handler = getStepHandler('set_variable')!;
    const ctx = makeCtx({ matches: [{ volumeInfo: { title: 'Wunschbuchladen' } }] });
    const verlag = await handler(
      { type: 'set_variable', key: 'verlag', value: '${vars.matches.0.volumeInfo.publisher}' } as never,
      ctx
    );
    expect(verlag.output).toBe('');
    const tippfehler = await handler(
      { type: 'set_variable', key: 'x', value: '${vars.treffer.0.titel}' } as never,
      ctx
    );
    expect(tippfehler.output).toBe('${vars.treffer.0.titel}');
  });
});

describe('set_variable reicht einen ganzen Datensatz oder eine Liste weiter (ADR 0620)', () => {
  const setze = (ctx: StepContext, key: string, value: string) =>
    getStepHandler('set_variable')!({ type: 'set_variable', key, value } as never, ctx);

  it('ein Platzhalter allein: Datensatz bleibt Datensatz, Liste bleibt Liste — als Kopie', async () => {
    const treffer = [
      { id: 'a', titel: 'Eins' },
      { id: 'b', titel: 'Zwei' },
    ];
    const ctx = makeCtx({ antwort: { body: { items: treffer } } });
    const erste = await setze(ctx, 'zeile', '${vars.antwort.body.items.0}');
    expect(erste.output).toEqual({ id: 'a', titel: 'Eins' });
    expect(ctx.vars['zeile']).toEqual({ id: 'a', titel: 'Eins' });
    // Before: the text “[object Object]”.
    await setze(ctx, 'liste', '${vars.antwort.body.items}');
    expect(ctx.vars['liste']).toEqual(treffer);
    expect(ctx.vars['liste']).not.toBe(treffer);
    (ctx.vars['zeile'] as { titel: string }).titel = 'geändert';
    expect(treffer[0]!.titel).toBe('Eins');
  });

  it('die weitergereichte Liste ist das, worüber `for_each` laufen kann — ein flacher Name', async () => {
    const ctx = makeCtx({ antwort: { body: { items: [{ id: 'a' }, { id: 'b' }] } } });
    await setze(ctx, 'zeilen', '${vars.antwort.body.items}');
    expect(Array.isArray(ctx.vars['zeilen'])).toBe(true);
    // And a field of the record passed on resolves in the next step.
    await setze(ctx, 'zweite', '${vars.zeilen.1.id}');
    expect(ctx.vars['zweite']).toBe('b');
  });

  it('Text, Zahl und zusammengesetzter Wert bleiben Text wie bisher', async () => {
    const ctx = makeCtx({ kunde: { name: 'Muster', umsatz: 12 }, tags: ['a', 'b'] });
    await setze(ctx, 'n', '${vars.kunde.umsatz}');
    expect(ctx.vars['n']).toBe('12');
    await setze(ctx, 't', 'Kunde ${vars.kunde.name}');
    expect(ctx.vars['t']).toBe('Kunde Muster');
    // Composed with text, a list is text as before.
    await setze(ctx, 'u', 'Tags: ${vars.tags}');
    expect(ctx.vars['u']).toBe('Tags: a,b');
  });

  it('wer den Wert danach als Text einsetzt, liest dasselbe wie vor der Änderung', async () => {
    const ctx = makeCtx({ tags: ['a', 'b'] });
    await setze(ctx, 'kopie', '${vars.tags}');
    await setze(ctx, 'text', 'Tags: ${vars.kopie}');
    expect(ctx.vars['text']).toBe('Tags: a,b');
  });
});
