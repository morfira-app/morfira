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
 * ADR 0315 — `e_invoice` in the editor: a step that the assistant created survives opening and
 * saving unchanged, and a newly inserted one starts with XRechnung instead of the `csv` of the
 * file steps, with which it shares the field `format`.
 */

const AKTION = {
  type: 'e_invoice',
  onError: 'abort',
  sourceKey: 'rechnung.0.bt',
  format: 'xrechnung-ubl',
  validation: 'required',
  allowRules: ['BR-AE-02', 'BR-DE-26'],
  attachments: [{ source: 'artifact' }, { source: 'resource', resourceId: '${vars.lv.id}' }],
  filename: 'XRechnung-${vars.nr}.xml',
  resultKey: 'erechnung',
};

describe('e_invoice im Aktions-Editor', () => {
  it('übersteht Öffnen und Speichern unverändert', () => {
    const payload = stepToPayload(editableFromStep(AKTION));
    expect(payload).toEqual(AKTION);
    expect(actionStepSchema.safeParse(payload).success).toBe(true);
  });

  it('ein neuer Schritt beginnt mit XRechnung (CII) und „prüfen, wenn möglich“', () => {
    const s = { ...emptyStep('e_invoice'), sourceKey: 'bt' };
    expect(stepToPayload(s)).toEqual({
      type: 'e_invoice',
      onError: 'abort',
      sourceKey: 'bt',
      format: 'xrechnung-cii',
      validation: 'auto',
    });
  });

  it('nimmt Regeln mit Komma, Semikolon oder Leerzeichen getrennt', () => {
    const s = {
      ...emptyStep('e_invoice'),
      sourceKey: 'bt',
      allowRules: ' BR-AE-02;BR-DE-26  BR-S-02,',
    };
    expect(stepToPayload(s)['allowRules']).toEqual(['BR-AE-02', 'BR-DE-26', 'BR-S-02']);
  });

  it('die Datei-Steps behalten ihr csv', () => {
    expect(emptyStep('parse_file').format).toBe('csv');
  });
});

describe('e_invoice im Workflow-Editor', () => {
  const WORKFLOW = {
    type: 'e_invoice',
    onError: 'abort',
    sourceKey: 'bt',
    format: 'cii',
    validation: 'auto',
    attachments: [{ source: 'resource', resourceId: '17' }],
    targetAppId: 4,
    resultKey: 'r',
  };

  it('übersteht Öffnen und Speichern unverändert', () => {
    const payload = wfStepToPayload(editableFromWfStep(WORKFLOW));
    expect(payload).toEqual(WORKFLOW);
    expect(workflowStepSchema.safeParse(payload).success).toBe(true);
  });

  it('die Ziel-App reist nur mit, wenn eine Anlage aus einer gespeicherten Datei kommt', () => {
    const s = { ...emptyWfStep('e_invoice'), sourceKey: 'bt', resultKey: 'r', targetAppId: '4' };
    expect(wfStepToPayload(s)).not.toHaveProperty('targetAppId');
  });

  it('ein Export „dieses Laufs“ gibt es im Workflow nicht — er fällt beim Speichern weg', () => {
    const s = {
      ...emptyWfStep('e_invoice'),
      sourceKey: 'bt',
      resultKey: 'r',
      attachments: [{ source: 'artifact' as const, ref: '', filename: '' }],
    };
    expect(wfStepToPayload(s)).not.toHaveProperty('attachments');
  });
});

describe('save_resource nimmt im Aktions-Editor auch eine Datei aus einer Variablen', () => {
  it('übersteht Öffnen und Speichern; die Variable schlägt den Artefakt-Index', () => {
    const raw = {
      type: 'save_resource',
      onError: 'abort',
      sourceKey: 'erechnung.reportFile',
      resultKey: 'bericht',
    };
    const payload = stepToPayload(editableFromStep(raw));
    expect(payload).toEqual(raw);
    expect(actionStepSchema.safeParse(payload).success).toBe(true);
    const beides = stepToPayload({ ...editableFromStep(raw), artifactIndex: '2' });
    expect(beides).not.toHaveProperty('artifactIndex');
  });
});
