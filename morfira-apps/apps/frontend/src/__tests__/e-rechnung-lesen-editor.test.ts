// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { actionStepSchema, workflowStepSchema } from '@morfira/zod-schemas';

import { editableFromStep, emptyStep, stepToPayload } from '../features/admin/action-steps.js';
import {
  editableFromWfStep,
  emptyWfStep,
  wfStepToPayload,
} from '../features/admin/workflow-steps.js';

/**
 * ADR 0319 — `e_invoice_read` in the editor: opening and saving change nothing, `off` (allowed only when
 * reading) stays `off`, and the generator `e_invoice` never gets an `off` that its schema would reject.
 */

describe('e_invoice_read im Aktions-Editor', () => {
  const AKTION = {
    type: 'e_invoice_read',
    onError: 'abort',
    file: { source: 'resource', resourceId: '${params.datei}' },
    validation: 'off',
    render: true,
    resultKey: 'eingang',
  };

  it('übersteht Öffnen und Speichern unverändert', () => {
    const payload = stepToPayload(editableFromStep(AKTION));
    expect(payload).toEqual(AKTION);
    expect(actionStepSchema.safeParse(payload).success).toBe(true);
  });

  it('ein neuer Schritt beginnt mit einer gespeicherten Datei und „prüfen, wenn möglich“', () => {
    const s = emptyStep('e_invoice_read');
    expect(s.readFile).toEqual([{ source: 'resource', ref: '', filename: '' }]);
    const payload = stepToPayload({
      ...s,
      readFile: [{ source: 'resource', ref: '17', filename: '' }],
    });
    expect(payload).toEqual({
      type: 'e_invoice_read',
      onError: 'abort',
      file: { source: 'resource', resourceId: '17' },
      validation: 'auto',
    });
  });

  it('`off` erreicht den Erzeuger nie', () => {
    const s = { ...editableFromStep({ type: 'e_invoice', sourceKey: 'bt', validation: 'off' }) };
    expect(stepToPayload(s)['validation']).toBe('auto');
  });
});

describe('e_invoice_read im Workflow-Editor', () => {
  it('übersteht Öffnen und Speichern; die Ziel-App reist mit der Ressource', () => {
    const raw = {
      type: 'e_invoice_read',
      onError: 'abort',
      targetAppId: 4,
      file: { source: 'resource', resourceId: '${vars.resourceId}' },
      validation: 'required',
      resultKey: 'eingang',
    };
    const payload = wfStepToPayload(editableFromWfStep(raw));
    expect(payload).toEqual(raw);
    expect(workflowStepSchema.safeParse(payload).success).toBe(true);
  });

  it('aus einer Variablen: ohne Ziel-App; einen Export „dieses Laufs“ gibt es nicht', () => {
    const base = { ...emptyWfStep('e_invoice_read'), resultKey: 'r', targetAppId: '4' };
    expect(
      wfStepToPayload({
        ...base,
        readFile: [{ source: 'var' as const, ref: 'datei', filename: '' }],
      })
    ).toEqual({
      type: 'e_invoice_read',
      onError: 'abort',
      file: { source: 'var', sourceKey: 'datei' },
      validation: 'auto',
      resultKey: 'r',
    });
    expect(
      wfStepToPayload({
        ...base,
        readFile: [{ source: 'artifact' as const, ref: '', filename: '' }],
      })
    ).not.toHaveProperty('file');
  });
});
