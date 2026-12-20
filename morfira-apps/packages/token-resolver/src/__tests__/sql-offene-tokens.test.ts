import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { resolveSqlTokens, istEingabePfad, wartetAufEingabe } from '../index.js';

/**
 * ADR 0498: `resolveSqlTokens` names the tokens that would have stayed in the text without a
 * replacement value. From that the SQL source decides whether it waits for an input (selection,
 * address parameter) or fails visibly as before (typo in a fixed scope).
 */
const ctx = {
  params: { kunde: 'K1' },
  page: { PAGE_SLUG: 'auftraege', elements: { liste: { value: { record_key: 'A-1' } } } },
  user: { USERNAME: 'admin' },
  app: { APP_ID: '1', ORT: 'Kassel' },
  flow: {},
  sys: {},
} as unknown as ContextTree;

describe('resolveSqlTokens — offene Tokens (ADR 0498)', () => {
  it('nennt keinen, wenn alles aufgelöst ist (die Form des Ergebnisses bleibt { text, values })', () => {
    const r = resolveSqlTokens(
      'SELECT 1 WHERE a = ${page.elements.liste.value.record_key} AND o = ${app.ORT}',
      ctx
    );
    expect(r).toEqual({ text: 'SELECT 1 WHERE a = $1 AND o = $2', values: ['A-1', 'Kassel'] });
  });

  it('nennt den Pfad eines unaufgelösten Tokens und lässt ihn wie bisher als Text stehen', () => {
    const r = resolveSqlTokens('SELECT 1 WHERE a = ${page.elements.andere.value.id}', ctx);
    expect(r.text).toBe('SELECT 1 WHERE a = ${page.elements.andere.value.id}');
    expect(r.offen).toEqual(['page.elements.andere.value.id']);
  });

  it('ein Ersatzwert ist kein offener Token', () => {
    const r = resolveSqlTokens("SELECT 1 WHERE a = '${params.fehlt|x}'", ctx);
    expect(r.offen).toBeUndefined();
    expect(r.values).toEqual(['x']);
  });
});

describe('istEingabePfad / wartetAufEingabe', () => {
  it('Element-Werte und Adress-Parameter sind Eingaben, feste Scopes nicht', () => {
    expect(istEingabePfad('page.elements.liste.value.record_key')).toBe(true);
    expect(istEingabePfad('params.kunde')).toBe(true);
    expect(istEingabePfad('app.ORT')).toBe(false);
    expect(istEingabePfad('user.USERNAME')).toBe(false);
    expect(istEingabePfad('page.PAGE_SLUG')).toBe(false);
    expect(istEingabePfad('KUNDE')).toBe(false);
  });

  it('wartet nur, wenn jeder offene Token eine Eingabe ist', () => {
    expect(wartetAufEingabe({})).toBe(false);
    expect(wartetAufEingabe({ offen: ['page.elements.l.value.id'] })).toBe(true);
    expect(wartetAufEingabe({ offen: ['page.elements.l.value.id', 'params.x'] })).toBe(true);
    expect(wartetAufEingabe({ offen: ['page.elements.l.value.id', 'app.TIPPFEHLER'] })).toBe(false);
  });
});
