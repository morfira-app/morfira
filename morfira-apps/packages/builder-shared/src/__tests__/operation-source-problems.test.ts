import { describe, it, expect } from 'vitest';
import { collectOperationSourceProblems, findOperationSources } from '../index.js';

/**
 * Data sources on operations in the “Problems” panel of the page editor and in `check_app` (ADR 0443):
 * the same checks as for the step — and only reading operations.
 */
const graph = {
  name: 'graph',
  operations: [
    {
      key: 'termine',
      effect: 'read',
      method: 'GET',
      params: [
        { key: 'postfach', in: 'path', required: true },
        { key: 'fest', in: 'query', fixed: true, default: 'x' },
      ],
    },
    { key: 'suche', effect: 'read', method: 'POST', readConfirmed: true, params: [] },
    { key: 'suche_unbestaetigt', effect: 'read', method: 'POST', params: [] },
    { key: 'anlegen', effect: 'write', method: 'POST', params: [] },
  ],
};

const keys = (ds: Record<string, unknown>, known: boolean | null = true, aktiv = true) =>
  collectOperationSourceProblems([{ name: 'liste', targetId: 4, dataSource: ds }], () =>
    known === null ? null : known ? { ...graph, isActive: aktiv } : undefined
  ).map((p) => `${p.severity}:${p.messageKey}`);

const quelle = (extra: Record<string, unknown>) => ({ type: 'api', httpConnectorId: 2, ...extra });

describe('collectOperationSourceProblems', () => {
  it('eine vollständige lesende Quelle hat keinen Befund — auch ein lesendes POST', () => {
    expect(keys(quelle({ operation: 'termine', params: { postfach: '${params.p}' } }))).toEqual([]);
    expect(keys(quelle({ operation: 'suche' }))).toEqual([]);
  });

  it('ein „lesendes“ POST ohne menschliche Bestätigung ist ein Fehler (Korrektur M1)', () => {
    expect(keys(quelle({ operation: 'suche_unbestaetigt' }))).toEqual([
      'error:problems.operationSourcePostUnconfirmed',
    ]);
  });

  it('eine schreibende Operation ist ein Fehler', () => {
    expect(keys(quelle({ operation: 'anlegen' }))).toEqual([
      'error:problems.operationSourceNotRead',
    ]);
  });

  it('fehlender/unbekannter Connector, fehlende Operation, Pflichtwert, fremder und fester Parameter', () => {
    expect(keys({ type: 'api', operation: 'termine' })).toEqual([
      'error:problems.operationSourceNoConnector',
    ]);
    expect(keys(quelle({ operation: 'termine' }), null)).toEqual([
      'error:problems.operationSourceUnknownConnector',
    ]);
    expect(keys(quelle({ operation: 'weg' }))).toEqual([
      'error:problems.operationSourceMissingOperation',
    ]);
    expect(keys(quelle({ operation: 'termine', params: { fest: 'y', neu: 'z' } }))).toEqual([
      'error:problems.operationSourceMissingParam',
      'error:problems.operationSourceFixedParam',
      'error:problems.operationSourceUnknownParam',
    ]);
  });

  it('ein ausgeschalteter Connector ist eine Warnung; ein unbekannter (lädt noch) meldet nichts', () => {
    expect(keys(quelle({ operation: 'suche' }), true, false)).toEqual([
      'warning:problems.operationSourceInactive',
    ]);
    expect(keys(quelle({ operation: 'anlegen' }), false)).toEqual([]);
  });
});

describe('findOperationSources', () => {
  it('findet Quellen mit Operation auch verschachtelt — und keine freien `api`-Quellen', () => {
    const gefunden = findOperationSources([
      { type: 'api', endpoint: '/frei' },
      { fields: [{ optionsSource: { source: quelle({ operation: 'suche' }) } }] },
      quelle({ operation: 'termine' }),
    ]);
    expect(gefunden.map((q) => q['operation'])).toEqual(['suche', 'termine']);
  });
});
