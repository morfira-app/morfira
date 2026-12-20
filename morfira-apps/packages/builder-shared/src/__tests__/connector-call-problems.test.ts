import { describe, it, expect } from 'vitest';
import { collectConnectorCallProblems, WRITING_STEPS } from '../index.js';

/**
 * `connector_call` steps in the “Problems” panel (ADR 0440): missing connector, missing operation,
 * required value without a value, unknown parameter. Unknown connectors (list still loading, other
 * target app) report nothing.
 */
const jira = {
  name: 'jira',
  operations: [
    {
      key: 'vorgang_lesen',
      params: [
        { key: 'schluessel', in: 'path', required: true },
        { key: 'felder', in: 'query', default: 'summary' },
        { key: 'fest', in: 'query', fixed: true, default: 'x' },
      ],
    },
  ],
};

const flow = (node: Record<string, unknown>) => ({
  nodes: [{ id: 'n1', type: 'connector_call', name: 'Lesen', ...node }],
  edges: [],
});
const keys = (node: Record<string, unknown>, known: boolean | null = true) =>
  collectConnectorCallProblems(flow(node), () =>
    known === null ? null : known ? jira : undefined
  ).map((p) => `${p.severity}:${p.messageKey}`);

describe('collectConnectorCallProblems', () => {
  it('ein vollständiger Schritt hat keinen Befund', () => {
    expect(
      keys({ httpConnectorId: 1, operation: 'vorgang_lesen', params: { schluessel: '${x}' } })
    ).toEqual([]);
  });

  it('meldet fehlenden Connector, unbekannten Connector und fehlende Operation als Fehler', () => {
    expect(keys({ operation: 'vorgang_lesen' })).toEqual([
      'error:problems.connectorCallNoConnector',
    ]);
    expect(keys({ httpConnectorId: 1, operation: 'vorgang_lesen' }, null)).toEqual([
      'error:problems.connectorCallUnknownConnector',
    ]);
    expect(keys({ httpConnectorId: 1, operation: 'weg' })).toEqual([
      'error:problems.connectorCallMissingOperation',
    ]);
  });

  it('Pflichtwert fehlt und unbekannter Parameter sind Fehler; Vorgabe und fixed brauchen nichts', () => {
    expect(
      keys({
        httpConnectorId: 1,
        operation: 'vorgang_lesen',
        params: { schluessel: ' ', tippfehler: 'a' },
      })
    ).toEqual([
      'error:problems.connectorCallMissingParam',
      'error:problems.connectorCallUnknownParam',
    ]);
  });

  it('ein Connector, den der Aufrufer nicht kennt, meldet nichts', () => {
    expect(keys({ httpConnectorId: 1, operation: 'weg' }, false)).toEqual([]);
  });

  it('bleibt ein Schreib-Schritt der Import-Vorschau; den Hinweis „ohne Freigabe“ unterscheidet ADR 0446', () => {
    expect(WRITING_STEPS.has('connector_call')).toBe(true);
  });
});

describe('Korrekturrunde', () => {
  it('ein fester Parameter, den der Schritt setzt, ist ein Fehler', () => {
    expect(
      keys({
        httpConnectorId: 1,
        operation: 'vorgang_lesen',
        params: { schluessel: 'A', fest: 'y' },
      })
    ).toEqual(['error:problems.connectorCallFixedParam']);
  });

  it('ein ausgeschalteter Connector ist eine benannte Warnung', () => {
    const p = collectConnectorCallProblems(
      flow({ httpConnectorId: 1, operation: 'vorgang_lesen', params: { schluessel: 'A' } }),
      () => ({ ...jira, isActive: false })
    );
    expect(p.map((x) => `${x.severity}:${x.messageKey}`)).toEqual([
      'warning:problems.connectorCallInactive',
    ]);
  });
});
