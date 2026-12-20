// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { actionNodeSchema, workflowNodeSchema } from '@morfira/zod-schemas';

import { editableFromStep, emptyStep, stepToPayload } from '../features/admin/action-steps.js';
import {
  editableFromWfStep,
  emptyWfStep,
  wfStepToPayload,
} from '../features/admin/workflow-steps.js';
import {
  draftToOperation,
  emptyOperationDraft,
  emptyParamDraft,
  operationToDraft,
} from '../features/admin/connector-operations/operation-draft.js';
import { issueField, issueText } from '../features/admin/connector-operations/issue-text.js';
import {
  operationUsageText,
  operationUsagesOf,
} from '../features/admin/connector-operations/operation-usages.js';
import { schrittFehlerSatz } from '../features/shared/schritt-fehler-satz.js';

/**
 * ADR 0439/0440 in the editor: opening and saving a `connector_call` change nothing, empty values
 * do not travel along; the operations editor produces what the server's schema accepts.
 */
describe('connector_call im Aktions- und Workflow-Editor', () => {
  const gespeichert = {
    type: 'connector_call',
    onError: 'abort',
    httpConnectorId: 3,
    operation: 'vorgang_anlegen',
    params: { titel: '${params.titel}', labels: '${vars.labels}' },
    resultKey: 'ticket',
  };

  it('Aktion: Öffnen → Speichern ist die Identität, und der Knoten ist gültig', () => {
    const payload = stepToPayload(editableFromStep(gespeichert));
    expect(payload).toEqual(gespeichert);
    expect(
      actionNodeSchema.safeParse({ ...payload, id: 'n1', position: { x: 0, y: 0 } }).success
    ).toBe(true);
  });

  it('leere Parameter-Werte fallen weg, ein neuer Schritt ohne Connector bleibt ohne', () => {
    const s = {
      ...emptyStep('connector_call'),
      operation: 'x',
      operationParams: { a: '', b: 'v' },
    };
    expect(stepToPayload(s)).toEqual({
      type: 'connector_call',
      onError: 'abort',
      operation: 'x',
      params: { b: 'v' },
    });
  });

  it('Workflow: mit Ziel-App; ohne Ziel-App bleibt sie weg (nur instanzweite Connectoren)', () => {
    const mit = wfStepToPayload(editableFromWfStep({ ...gespeichert, targetAppId: 4 }));
    expect(mit).toEqual({ ...gespeichert, targetAppId: 4 });
    expect(
      workflowNodeSchema.safeParse({ ...mit, id: 'n1', position: { x: 0, y: 0 } }).success
    ).toBe(true);
    const ohne = wfStepToPayload({ ...emptyWfStep('connector_call'), operation: 'x' });
    expect(ohne).not.toHaveProperty('targetAppId');
  });
});

describe('Operations-Editor: Entwurf ↔ Operation', () => {
  it('ein vollständiger Entwurf wird eine gültige Operation — und zurück derselbe Entwurf', () => {
    const d = {
      ...emptyOperationDraft(),
      key: 'vorgang_anlegen',
      label: 'Vorgang anlegen',
      effect: 'write' as const,
      method: 'POST' as const,
      path: '/rest/api/3/issue',
      params: [
        { ...emptyParamDraft(), key: 'titel', in: 'body' as const, required: true },
        {
          ...emptyParamDraft(),
          key: 'labels',
          in: 'body' as const,
          type: 'list' as const,
          default: 'a, b',
        },
        {
          ...emptyParamDraft(),
          key: 'top',
          in: 'query' as const,
          name: '$top',
          type: 'number' as const,
          default: '50',
        },
      ],
      body: '{ "fields": { "summary": "${param.titel}", "labels": "${param.labels}" } }',
      errorPaths: 'errorMessages, errors',
    };
    const r = draftToOperation(d);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.operation.params[1]!.default).toEqual(['a', 'b']);
    expect(r.operation.params[2]!.default).toBe(50);
    expect(r.operation.errorPaths).toEqual(['errorMessages', 'errors']);
    const zurueck = draftToOperation(operationToDraft(r.operation));
    expect(zurueck).toEqual(r);
  });

  it('meldet Feld-Pfade, wenn das Schema ablehnt — und kaputtes JSON', () => {
    const r = draftToOperation({
      ...emptyOperationDraft(),
      key: 'x',
      label: 'X',
      path: 'https://fremd.example',
      body: '{ kaputt',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => i.field)).toEqual(['body']);
    const r2 = draftToOperation({
      ...emptyOperationDraft(),
      key: 'x',
      label: 'X',
      path: 'kein/slash',
    });
    expect(r2.ok).toBe(false);
    if (r2.ok) return;
    expect(r2.issues.map((i) => i.field)).toContain('path');
  });
});

describe('Korrekturrunde: übersetzte Sätze statt Feldpfad und englischem Grund', () => {
  const t = ((key: string, opts?: Record<string, unknown>) =>
    opts &&
    'defaultValue' in opts &&
    !key.startsWith('stepFail.') &&
    !key.startsWith('connectorOps.issue.')
      ? String(opts['defaultValue'])
      : `${key}${opts ? ` ${JSON.stringify(Object.fromEntries(Object.entries(opts).filter(([k]) => k !== 'defaultValue')))}` : ''}`) as never;

  it('Befunde des Schemas tragen einen Code — Wirkung zur Methode, strikt, Dateityp', () => {
    const r = draftToOperation({
      ...emptyOperationDraft(),
      key: 'loeschen',
      label: 'Löschen',
      effect: 'read',
      method: 'DELETE',
      path: '/x',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => i.code)).toEqual(['effectMethod']);
    expect(issueText(r.issues[0]!, t)).toContain('connectorOps.issue.effectMethod');
    expect(issueField('params.1.default', t)).toContain('connectorOps.issueParam');
  });

  it('N7: Wirkung und Typ erscheinen im Befund als Bezeichnung, nicht als interner Wert', () => {
    const r = draftToOperation({
      ...emptyOperationDraft(),
      key: 'loeschen',
      label: 'Löschen',
      effect: 'read',
      method: 'DELETE',
      path: '/x',
    });
    if (r.ok) throw new Error('erwartet: Befund');
    const bezeichnungen: Record<string, string> = {
      'actions.step.connectorCall.effect.read': 'liest',
      'connectorOps.type.number': 'Zahl',
    };
    const t2 = ((key: string, opts?: Record<string, unknown>) =>
      bezeichnungen[key] ??
      (key.startsWith('connectorOps.issue.')
        ? `${key} ${JSON.stringify(opts)}`
        : String(opts?.['defaultValue'] ?? key))) as never;
    expect(issueText(r.issues[0]!, t2)).toContain('"effect":"liest"');
    expect(
      issueText(
        { field: 'params.0.default', code: 'defaultType', params: { type: 'number' }, detail: '' },
        t2
      )
    ).toContain('"type":"Zahl"');
  });

  it('N7: der Satz zum Schlüssel-Format beginnt nicht noch einmal mit „Schlüssel:“', async () => {
    const { default: de } = await import('../locales/de.json');
    const { default: en } = await import('../locales/en.json');
    expect(de.connectorOps.issue.keyFormat).not.toMatch(/^Schlüssel/);
    expect(en.connectorOps.issue.keyFormat).not.toMatch(/^Key/);
  });

  it('Schrittfehler mit Teilen: übersetzter Satz, Gegenstelle wörtlich dahinter; ohne Teile der Text', () => {
    const satz = schrittFehlerSatz(
      'connector_call jira/x: HTTP 500: kaputt',
      {
        art: 'connector_status',
        teile: { connector: 'jira', operation: 'x', status: 500 },
        gegenstelle: 'kaputt',
      },
      t
    );
    expect(satz).toMatch(/^stepFail\.connector_status .*"status":500/);
    expect(satz).toContain('— stepFail.gegenstelle');
    expect(satz).toContain('kaputt');
    expect(schrittFehlerSatz('roher Text', undefined, t)).toBe('roher Text');
  });

  it('Fundstellen einer Ablehnung (OPERATION_IN_USE) als Sätze, ausgeschaltete benannt', () => {
    const u = operationUsagesOf({
      operationUsages: [
        {
          art: 'workflow',
          name: 'Abgleich',
          active: false,
          operation: 'vorgang_lesen',
          problem: 'problems.connectorCallMissingOperation',
        },
      ],
    });
    expect(operationUsageText(u[0]!, t)).toContain('connectorOps.inUse.inactive');
    expect(operationUsageText(u[0]!, t)).toContain(
      'connectorOps.inUse.problem.connectorCallMissingOperation'
    );
  });
});
