// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';

import { cronInWorten, felderAusSchema, schemaAusFeldern } from '../agenten-api.js';

/** Field editor for the output schema and plain text for the schedule (ADR 0510). */
describe('Ausgabe-Schema aus Feldern', () => {
  it('baut ein Objekt-Schema mit Pflichtfeldern und liest es verlustfrei zurück', () => {
    const schema = schemaAusFeldern([
      { name: 'betreff', typ: 'string', pflicht: true },
      { name: 'betrag', typ: 'number', pflicht: false },
      { name: ' ', typ: 'string', pflicht: true },
    ]);
    expect(schema).toEqual({
      type: 'object',
      properties: { betreff: { type: 'string' }, betrag: { type: 'number' } },
      required: ['betreff'],
    });
    expect(felderAusSchema(schema)).toEqual([
      { name: 'betreff', typ: 'string', pflicht: true },
      { name: 'betrag', typ: 'number', pflicht: false },
    ]);
  });

  it('leer bleibt leer (freier Text), ein verschachteltes Schema bleibt beim JSON', () => {
    expect(schemaAusFeldern([])).toEqual({});
    expect(felderAusSchema({})).toEqual([]);
    expect(
      felderAusSchema({ type: 'object', properties: { a: { type: 'string', enum: ['x'] } } })
    ).toBeNull();
  });
});

describe('Zeitplan in Worten', () => {
  const t = ((k: string, o?: Record<string, unknown>) =>
    `${k}|${JSON.stringify(o ?? {})}`) as unknown as TFunction;

  it('erkennt die häufigen Formen', () => {
    expect(cronInWorten('0 7 * * *', t)).toContain('agenten.cron.taeglich');
    expect(cronInWorten('30 6 * * 1-5', t)).toContain('"zeit":"06:30"');
    expect(cronInWorten('0 7 * * 1', t)).toContain('agenten.cron.woechentlich');
    expect(cronInWorten('0 8 15 * *', t)).toContain('agenten.cron.monatlich');
  });

  it('sagt bei allem anderen nichts, statt zu raten', () => {
    expect(cronInWorten('*/5 * * * *', t)).toBeNull();
    expect(cronInWorten('0 7 * 6 *', t)).toBeNull();
    expect(cronInWorten('kein cron', t)).toBeNull();
  });
});
