import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { resolveSingleTokenValue, resolveStructuredTokenValue, resolveTokens } from '../index.js';

/**
 * A value keeps its type (ADR 0440, connectors spike Ä7): `connector_call` puts a list into the body
 * as a list, not as “a,b”. Applies only to a template that is exactly one token.
 */
const kontext = {
  sys: {},
  user: { USERNAME: 'admin' },
  app: { APP_ID: 1, TENANT: 'nord' },
  page: { PAGE_ID: 1, elements: {} },
  params: { menge: 3, USERNAME: 'chef' },
  flow: {},
  vars: { labels: ['a', 'b'], kunde: { name: 'Muster' }, leer: null },
} as unknown as ContextTree;

describe('resolveSingleTokenValue', () => {
  it('liefert Liste, Objekt und Zahl mit ihrem Typ', () => {
    expect(resolveSingleTokenValue('${vars.labels}', kontext)).toEqual(['a', 'b']);
    expect(resolveSingleTokenValue('${vars.kunde}', kontext)).toEqual({ name: 'Muster' });
    expect(resolveSingleTokenValue('${params.menge}', kontext)).toBe(3);
    // For comparison: as text it becomes “a,b”.
    expect(resolveTokens('${vars.labels}', kontext)).toBe('a,b');
  });

  it('ist undefined für mehr als ein Token, einen Ersatzwert, null und Unbekanntes', () => {
    expect(resolveSingleTokenValue('x ${vars.labels}', kontext)).toBeUndefined();
    expect(resolveSingleTokenValue('${vars.labels}${vars.kunde}', kontext)).toBeUndefined();
    expect(resolveSingleTokenValue('${vars.fehlt|x}', kontext)).toBeUndefined();
    expect(resolveSingleTokenValue('${vars.leer}', kontext)).toBeUndefined();
    expect(resolveSingleTokenValue('${vars.fehlt}', kontext)).toBeUndefined();
  });

  it('hält die Regeln des Resolvers: Identität ohne Scope nur aus user, App-Variable vor params', () => {
    expect(resolveSingleTokenValue('${USERNAME}', kontext)).toBe('admin');
    expect(resolveSingleTokenValue('${TENANT}', kontext)).toBe('nord');
    expect(resolveSingleTokenValue('${vars.labels.constructor}', kontext)).toBeUndefined();
  });
});

/**
 * A whole record or a list is passed on as such (ADR 0620) — and only those: a number keeps
 * arriving as text where a step has always written text.
 */
describe('resolveStructuredTokenValue', () => {
  it('liefert Liste und Datensatz als Kopie — auch mit Leerraum um den Platzhalter', () => {
    const liste = resolveStructuredTokenValue('${vars.labels}', kontext);
    expect(liste).toEqual(['a', 'b']);
    expect(liste).not.toBe((kontext.vars as Record<string, unknown>)['labels']);
    const kunde = resolveStructuredTokenValue('  ${vars.kunde} ', kontext) as Record<
      string,
      unknown
    >;
    expect(kunde).toEqual({ name: 'Muster' });
    kunde['name'] = 'geändert';
    expect((kontext.vars as { kunde: { name: string } }).kunde.name).toBe('Muster');
  });

  it('ist undefined für Text, Zahl, Wahrheitswert, Leeres und alles, was nicht genau ein Platzhalter ist', () => {
    expect(resolveStructuredTokenValue('${app.TENANT}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('${params.menge}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('${vars.leer}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('${vars.gibtEsNicht}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('Kunde: ${vars.kunde}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('${vars.kunde}${vars.labels}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('${vars.kunde|ersatz}', kontext)).toBeUndefined();
    expect(resolveStructuredTokenValue('fest', kontext)).toBeUndefined();
  });

  it('ein Datumsobjekt ist kein Datensatz und bleibt Text', () => {
    const mitDatum = {
      ...kontext,
      vars: { am: new Date('2026-12-17T00:00:00Z'), zeile: { am: new Date(0) } },
    } as unknown as ContextTree;
    expect(resolveStructuredTokenValue('${vars.am}', mitDatum)).toBeUndefined();
    // Inside a record it travels along unchanged.
    const zeile = resolveStructuredTokenValue('${vars.zeile}', mitDatum) as { am: unknown };
    expect(zeile.am).toBeInstanceOf(Date);
  });

  it('ein Schlüssel `__proto__` aus fremdem JSON bleibt ein Schlüssel', () => {
    const fremd = JSON.parse('{"__proto__": {"admin": true}, "name": "x"}') as Record<
      string,
      unknown
    >;
    const k = { ...kontext, vars: { fremd } } as unknown as ContextTree;
    const kopie = resolveStructuredTokenValue('${vars.fremd}', k) as Record<string, unknown>;
    expect(Object.getPrototypeOf(kopie)).toBe(Object.prototype);
    expect((kopie as { admin?: unknown }).admin).toBeUndefined();
    expect(Object.keys(kopie).sort()).toEqual(['__proto__', 'name']);
  });

  it('ein Kreis lässt sich nicht kopieren — dann gilt der Textweg', () => {
    const kreis: Record<string, unknown> = { name: 'x' };
    kreis['selbst'] = kreis;
    const k = { ...kontext, vars: { kreis } } as unknown as ContextTree;
    expect(resolveStructuredTokenValue('${vars.kreis}', k)).toBeUndefined();
  });
});
