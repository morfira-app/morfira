import { describe, it, expect, vi } from 'vitest';

/**
 * Flattening dot paths without blocking the server (ADR 0443, second round reviewer N2): before,
 * 2,000 rows × 30 fields at 99 parts each cost 12.6 s synchronously on every page request. Now: linear,
 * own keys only, an overall limit (named), field paths limited in the schema, and the proposal
 * offers no name with a dot.
 */

vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(), on: vi.fn() } }));

const { zeilenAus, MAX_FLACH_SCHRITTE } =
  await import('../services/data-sources/sources/api-operation.js');
const w = await import('../services/http-connectors/openapi-werkstatt.js');
const { connectorOperationSchema } = await import('@morfira/zod-schemas');

const ergebnis = (value: unknown) => ({ value }) as never;

describe('zeilenAus', () => {
  it('2.000 Zeilen × 30 Felder à 8 Teile: flach, in unter einer halben Sekunde', () => {
    const felder = Array.from({ length: 30 }, (_, i) => `a.b.c.d.e.f.g.x${i}`);
    const zeile = (i: number) => ({
      id: i,
      a: {
        b: {
          c: { d: { e: { f: { g: Object.fromEntries(felder.map((_, k) => [`x${k}`, k])) } } } },
        },
      },
    });
    const zeilen = Array.from({ length: 2000 }, (_, i) => zeile(i));
    const t0 = performance.now();
    const r = zeilenAus(ergebnis(zeilen), felder) as Array<Record<string, unknown>>;
    expect(performance.now() - t0).toBeLessThan(500);
    expect(r[1999]!['a.b.c.d.e.f.g.x29']).toBe(29);
  });

  it('über der Grenze (99 Teile, wie im Befund): nicht flach, aber gemeldet — und schnell', () => {
    const teile = Array(98).fill('a').join('.');
    const felder = Array.from({ length: 30 }, (_, i) => `${teile}.${i}`);
    const zeilen = Array.from({ length: 2000 }, (_, i) => ({ id: i, a: { a: { a: 1 } } }));
    const melde = vi.fn();
    const t0 = performance.now();
    const r = zeilenAus(ergebnis(zeilen), felder, melde);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(r).toBe(zeilen);
    expect(melde).toHaveBeenCalledWith(
      expect.objectContaining({ zeilen: 2000, pfade: 30, schritte: 2000 * 30 * 99 })
    );
    expect(2000 * 30 * 99).toBeGreaterThan(MAX_FLACH_SCHRITTE);
  });

  it('liest nur eigene Schlüssel — kein Prototyp-Erbe', () => {
    const [z] = zeilenAus(ergebnis([{ a: 1 }]), [
      'constructor.name',
      '__proto__.toString',
      'a.b',
    ]) as Array<Record<string, unknown>>;
    expect(z).toEqual({ a: 1 });
  });
});

describe('Schema und Vorschlag', () => {
  it('ein Feld-Pfad hat höchstens 8 Teile', () => {
    const op = { key: 'k', label: 'k', effect: 'read', method: 'GET', path: '/x', params: [] };
    expect(connectorOperationSchema.safeParse({ ...op, fields: ['a.b.c.d.e.f.g.h'] }).success).toBe(
      true
    );
    expect(
      connectorOperationSchema.safeParse({ ...op, fields: ['a.b.c.d.e.f.g.h.i'] }).success
    ).toBe(false);
  });

  it('der Vorschlag bietet keinen Namen mit Punkt an — und bleibt gültig', () => {
    const lang = Array(99).fill('a').join('.');
    const props = Object.fromEntries([
      ...Array.from({ length: 30 }, (_, i) => [`${lang}${i}`, { type: 'string' }]),
      ['titel', { type: 'string' }],
    ]);
    const spec = {
      openapi: '3.0.0',
      paths: {
        '/x': {
          get: {
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: { type: 'array', items: { type: 'object', properties: props } },
                  },
                },
              },
            },
          },
        },
      },
    };
    const v = w.baueVorschlag(spec, 'GET', '/x')!;
    expect(v.operation['fields']).toEqual(['titel']);
    expect(connectorOperationSchema.safeParse(v.operation).success).toBe(true);
  });
});
