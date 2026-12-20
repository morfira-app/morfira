import { describe, it, expect } from 'vitest';
import type { DataSource } from '@morfira/types';
import { columnFields, inspectViewSource, isReleased } from '../assistant-views.js';

/**
 * The check decides whether a view may be offered to the user assistant at all. Each blocker stands
 * for a **measured** silent failure case — the tests pin down what was measured, not what sounds
 * plausible.
 */

const record = (extra: Partial<DataSource> = {}): DataSource => ({
  type: 'record',
  collection: 'rechnungen',
  ...extra,
});

const freigabe = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  purpose: 'Offene Rechnungen mit Betrag und Fälligkeit.',
  ...extra,
});

const spalten = { columns: [{ field: 'kunde' }, { field: 'betrag' }, { field: 'faellig' }] };

describe('inspectViewSource — welche Tokens im Assistenten-Kontext tragen', () => {
  it('lässt `user`, `app` und `sys` als auflösbar durchgehen', () => {
    const ds = record({
      filters: { bearbeiter: '${user.USERNAME}', mandant: '${app.TENANT}', tag: '${sys.TODAY}' },
      assistant: freigabe(),
    });
    const r = inspectViewSource(ds, spalten);
    expect(r.unresolved).toEqual([]);
    expect(r.resolvable).toHaveLength(3);
    expect(r.blockers).toEqual([]);
  });

  it('erkennt `page.elements.*` als wertlos — der Fall, der still 0 Zeilen liefert', () => {
    const ds = record({
      filters: { kunde: '${page.elements.kunde.value}' },
      assistant: freigabe(),
    });
    const r = inspectViewSource(ds, spalten);
    expect(r.unresolved).toEqual(['page.elements.kunde.value']);
    expect(r.blockers).toEqual([
      { code: 'unresolved-tokens', tokens: ['page.elements.kunde.value'] },
    ]);
  });

  it('nimmt einen deklarierten Pflicht-Parameter als Deckung an', () => {
    const ds = record({
      filters: { kunde: '${page.elements.kunde.value}' },
      assistant: freigabe({ params: [{ token: 'page.elements.kunde.value', label: 'Kunde' }] }),
    });
    const r = inspectViewSource(ds, spalten);
    expect(r.declared).toEqual(['page.elements.kunde.value']);
    expect(r.blockers).toEqual([]);
  });

  it('findet Tokens auch in verschachtelten Stellen (Adresse, Kopfzeilen, Rumpf)', () => {
    const ds: DataSource = {
      type: 'api',
      endpoint: '/v1/kunden/${params.id}/rechnungen',
      headers: { 'X-Mandant': '${app.TENANT}' },
      body: { filter: { seit: '${flow.start}' } },
      assistant: freigabe({ fields: ['nr'] }),
    };
    const r = inspectViewSource(ds, null);
    expect(r.tokens.sort()).toEqual(['app.TENANT', 'flow.start', 'params.id']);
    expect(r.unresolved.sort()).toEqual(['flow.start', 'params.id']);
  });
});

describe('inspectViewSource — die Blocker', () => {
  it('weist nicht lesbare Quellen ab (`static` kennt der Paging-Pfad nicht)', () => {
    const ds: DataSource = {
      type: 'static',
      staticData: [],
      assistant: freigabe({ fields: ['a'] }),
    };
    expect(inspectViewSource(ds, null).blockers).toContainEqual({ code: 'source-not-readable' });
    expect(inspectViewSource(ds, null).readable).toBe(false);
  });

  it('verlangt einen Zweck-Satz — ohne ihn kann das Modell nicht auswählen', () => {
    const ds = record({ assistant: { enabled: true, purpose: '   ' } });
    expect(inspectViewSource(ds, spalten).blockers).toContainEqual({ code: 'purpose-missing' });
  });

  it('verlangt eine Feldgrenze: ohne Spalten verwirft der Paging-Pfad Filter still', () => {
    const ds = record({ assistant: freigabe() });
    expect(inspectViewSource(ds, null).blockers).toContainEqual({ code: 'fields-unknown' });
    expect(inspectViewSource(ds, { columns: [] }).fields).toEqual([]);
  });

  it('nimmt die Spalten des Bausteins, wenn die Freigabe keine eigene Feldliste nennt', () => {
    const r = inspectViewSource(record({ assistant: freigabe() }), spalten);
    expect(r.fields).toEqual(['kunde', 'betrag', 'faellig']);
    expect(r.blockers).toEqual([]);
  });

  it('lässt die Freigabe die Spalten verengen', () => {
    const r = inspectViewSource(record({ assistant: freigabe({ fields: ['kunde'] }) }), spalten);
    expect(r.fields).toEqual(['kunde']);
  });

  it('meldet fehlenden Filter-Durchgriff bei `api`, ohne die Freigabe zu verhindern', () => {
    const ds: DataSource = {
      type: 'api',
      endpoint: '/v1/rechnungen',
      assistant: freigabe({ fields: ['nr'] }),
    };
    const r = inspectViewSource(ds, null);
    expect(r.readable).toBe(true);
    expect(r.filterPushdown).toBe(false);
    expect(r.blockers).toEqual([]);
  });
});

describe('isReleased — eingeschaltet ist nicht freigegeben', () => {
  it('ist falsch ohne Schalter', () => {
    expect(isReleased(record({ assistant: { purpose: 'x', fields: ['a'] } }), spalten)).toBe(false);
  });

  it('ist falsch, solange ein Blocker offen ist', () => {
    expect(isReleased(record({ assistant: { enabled: true } }), spalten)).toBe(false);
  });

  it('ist wahr, wenn Schalter und Bedingungen stimmen', () => {
    expect(isReleased(record({ assistant: freigabe() }), spalten)).toBe(true);
  });

  it('ist falsch ohne Datenquelle', () => {
    expect(isReleased(null, spalten)).toBe(false);
  });
});

describe('columnFields', () => {
  it('liest die Spaltennamen wie der Paging-Pfad', () => {
    expect(
      columnFields({ columns: [{ field: 'a' }, { title: 'ohne Feld' }, { field: 'b' }] })
    ).toEqual(['a', 'b']);
  });

  it('bleibt bei fehlender oder falscher Konfiguration leer', () => {
    expect(columnFields(null)).toEqual([]);
    expect(columnFields({ columns: 'keine Liste' })).toEqual([]);
  });
});
