import { describe, expect, it } from 'vitest';

import {
  abfrageIstStoerung,
  collectPollTriggerProblems,
  type PollConnectorInfo,
} from '../abfrage-problems.js';

/**
 * The linter of the query trigger (ADR 0445) — the same source for the Problems panel, `check_app` and
 * the server's save check.
 */

const connector: PollConnectorInfo = {
  name: 'jira',
  isActive: true,
  operations: [
    {
      key: 'suche',
      effect: 'read',
      resultPath: 'issues',
      params: [
        { key: 'seit', in: 'query', type: 'datetime' },
        { key: 'projekt', in: 'query', type: 'text', required: true },
        { key: 'felder', in: 'query', type: 'text', fixed: true, default: 'summary' },
        { key: 'flag', in: 'query', type: 'boolean' },
      ],
    },
    { key: 'anlegen', effect: 'write', resultPath: 'x', params: [] },
    { key: 'ohne_zeilen', effect: 'read', params: [] },
    {
      key: 'delta_seiten',
      effect: 'read',
      resultPath: 'value',
      paginate: { mode: 'offset' },
      params: [{ key: 'token', in: 'query', type: 'text', required: true }],
    },
  ],
};
const lookup = () => connector;
const basis = {
  httpConnectorId: 1,
  operation: 'suche',
  params: { projekt: 'ABC' },
  state: { kind: 'timestamp', field: 'fields.updated', param: 'seit', idField: 'key' },
};
const keys = (t: unknown, l = lookup as Parameters<typeof collectPollTriggerProblems>[1]) =>
  collectPollTriggerProblems(t, l).map((p) => p.messageKey);

describe('collectPollTriggerProblems', () => {
  it('eine passende Deklaration ist ohne Befund', () => {
    expect(keys(basis)).toEqual([]);
  });

  it('Connector fehlt, ist unbekannt, lädt noch, ist aus', () => {
    expect(keys({ ...basis, httpConnectorId: undefined })).toEqual(['problems.pollNoConnector']);
    expect(keys(basis, () => null)).toEqual(['problems.pollUnknownConnector']);
    expect(keys(basis, () => undefined)).toEqual([]);
    expect(
      collectPollTriggerProblems(basis, () => ({ ...connector, isActive: false })).map((p) => [
        p.messageKey,
        p.severity,
      ])
    ).toEqual([['problems.pollConnectorInactive', 'warning']]);
  });

  it('die Operation muss es geben, sie muss lesen und Zeilen liefern', () => {
    expect(keys({ ...basis, operation: 'weg' })).toEqual(['problems.pollMissingOperation']);
    expect(keys({ ...basis, operation: 'anlegen', params: {} })).toContain('problems.pollNotRead');
    expect(keys({ ...basis, operation: 'ohne_zeilen', params: {} })).toContain(
      'problems.pollNoRows'
    );
  });

  it('ein „lesendes“ POST nur mit Bestätigung eines Menschen (ADR 0443 § 3, zweite Runde)', () => {
    const mit = (o: Record<string, unknown>) => () => ({
      ...connector,
      operations: connector.operations.map((x) => (x.key === 'suche' ? { ...x, ...o } : x)),
    });
    expect(keys(basis, mit({ method: 'POST' }))).toEqual(['problems.pollPostUnconfirmed']);
    expect(keys(basis, mit({ method: 'POST', readConfirmed: true }))).toEqual([]);
    expect(keys(basis, mit({ method: 'GET' }))).toEqual([]);
  });

  it('Marken-Parameter: vorhanden, nicht fest, passender Typ', () => {
    const mit = (param: string) => ({ ...basis, state: { ...basis.state, param } });
    expect(keys(mit('gibtsnicht'))).toEqual(['problems.pollMarkerParam']);
    expect(keys(mit('felder'))).toEqual(['problems.pollMarkerParam']);
    expect(keys(mit('flag'))).toEqual(['problems.pollMarkerParamType']);
  });

  it('Werte: Pflicht ohne Wert, unbekannt, fest', () => {
    expect(keys({ ...basis, params: {} })).toEqual(['problems.pollMissingParam']);
    expect(keys({ ...basis, params: { projekt: 'A', x: '1' } })).toEqual([
      'problems.pollUnknownParam',
    ]);
    expect(keys({ ...basis, params: { projekt: 'A', felder: 'x' } })).toEqual([
      'problems.pollFixedParam',
    ]);
  });

  it('Delta-Marke: Blättern nur über nextUrl, Marken-Parameter darf fehlen', () => {
    expect(
      keys({
        httpConnectorId: 1,
        operation: 'delta_seiten',
        state: { kind: 'delta', deltaPath: 'd', deltaParam: 'token' },
      })
    ).toEqual(['problems.pollDeltaParamRequired', 'problems.pollDeltaPaging']);
  });
});

describe('abfrageIstStoerung', () => {
  it('angehalten und Anmeldung sofort, sonst ab fünf Fehlschlägen', () => {
    expect(abfrageIstStoerung(null, 9)).toBe(false);
    expect(abfrageIstStoerung('connector_aus', 0)).toBe(true);
    expect(abfrageIstStoerung('anmeldung', 1)).toBe(true);
    expect(abfrageIstStoerung('gegenstelle', 4)).toBe(false);
    expect(abfrageIstStoerung('gegenstelle', 5)).toBe(true);
  });
});
