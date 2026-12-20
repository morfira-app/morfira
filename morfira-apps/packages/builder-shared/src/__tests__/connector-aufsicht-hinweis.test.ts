import { describe, it, expect } from 'vitest';
import {
  collectFlowProblems,
  collectUnapprovedWrites,
  type ConnectorCallLookup,
} from '../index.js';

/**
 * Hint “step with external effect without a preceding approval” (Audit S-08) on `connector_call`
 * (ADR 0446): an operation that demonstrably only reads gets no hint; one that writes or deletes
 * names its effect. What the caller does not know stays with the general hint.
 * The effect per operation (`aussenwirkung`) is computed by the caller with `stufenGrund` — here we
 * only check that the panel reads it.
 */

const lookup =
  (aussenwirkung: string | null | undefined): ConnectorCallLookup =>
  (id) =>
    id === 1
      ? {
          name: 'dienst',
          isActive: true,
          operations: [
            { key: 'op', params: [], ...(aussenwirkung !== undefined ? { aussenwirkung } : {}) },
          ],
        }
      : null;

const flow = (mitFreigabe = false) => ({
  nodes: [
    { id: 's', type: 'start' },
    ...(mitFreigabe ? [{ id: 'f', type: 'approval' }] : []),
    { id: 'n1', type: 'connector_call', name: 'Rufen', httpConnectorId: 1, operation: 'op' },
  ],
  edges: mitFreigabe
    ? [
        { source: 's', target: 'f' },
        { source: 'f', target: 'n1', sourceHandle: 'approved' },
      ]
    : [{ source: 's', target: 'n1' }],
});

const hinweise = (l?: ConnectorCallLookup, mitFreigabe = false) =>
  collectUnapprovedWrites(flow(mitFreigabe), l).map((p) => p.messageKey);

describe('Hinweis „ohne Freigabe“ an connector_call (ADR 0446)', () => {
  it('eine lesende Operation: kein Hinweis', () => {
    expect(hinweise(lookup(null))).toEqual([]);
  });

  it('schreibend und löschend: der Hinweis nennt die Wirkung und die Operation', () => {
    expect(hinweise(lookup('write'))).toEqual(['problems.connectorWithoutApproval.write']);
    expect(hinweise(lookup('delete'))).toEqual(['problems.connectorWithoutApproval.delete']);
    expect(hinweise(lookup('read_not_get'))).toEqual([
      'problems.connectorWithoutApproval.read_not_get',
    ]);
    expect(collectUnapprovedWrites(flow(), lookup('delete'))[0]?.messageParams).toEqual({
      name: 'Rufen',
      operation: 'op',
    });
  });

  it('unbekannt bleibt beim allgemeinen Hinweis — ohne Nachschlagen, ohne Wirkung, fremder Connector', () => {
    expect(hinweise()).toEqual(['problems.writeWithoutApproval']);
    expect(hinweise(lookup(undefined))).toEqual(['problems.writeWithoutApproval']);
    expect(hinweise(() => null)).toEqual(['problems.writeWithoutApproval']);
    expect(hinweise(() => undefined)).toEqual(['problems.writeWithoutApproval']);
  });

  it('mit vorgelagerter Freigabe gibt es weiter keinen Hinweis', () => {
    expect(hinweise(lookup('delete'), true)).toEqual([]);
  });

  it('collectFlowProblems reicht das Nachschlagen durch', () => {
    const keys = (l?: ConnectorCallLookup) =>
      collectFlowProblems(flow(), undefined, l)
        .map((p) => p.messageKey)
        .filter((k) => /Approval/.test(k));
    expect(keys(lookup(null))).toEqual([]);
    expect(keys(lookup('write'))).toEqual(['problems.connectorWithoutApproval.write']);
    expect(keys()).toEqual(['problems.writeWithoutApproval']);
  });
});
