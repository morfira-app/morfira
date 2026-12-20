// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { actionStepSchema, workflowStepSchema } from '@morfira/zod-schemas';

import { editableFromStep, stepToPayload } from '../features/admin/action-steps.js';
import { editableFromWfStep, wfStepToPayload } from '../features/admin/workflow-steps.js';

/**
 * ADR 0313 — `send_email` in the editor: attachments, HTML and delivery receipt survive opening and
 * saving. Until 2026-10 **every** save in the editor lost `html: true` — a step that the
 * assistant had created as an HTML mail went out as source text after the first opening.
 */

const AKTION = {
  type: 'send_email',
  onError: 'abort',
  to: '${vars.kunde.email}',
  subject: 'Rechnung ${vars.nr}',
  body: '<p>Anbei.</p>',
  html: true,
  attachments: [
    { source: 'artifact' },
    { source: 'artifact', artifactIndex: 0, filename: 'liste.xlsx' },
    { source: 'resource', resourceId: '${vars.datei.id}' },
    { source: 'var', sourceKey: 'lv', filename: 'Leistungsverzeichnis.pdf' },
  ],
  resultKey: 'versand',
};

describe('send_email im Aktions-Editor', () => {
  it('übersteht Öffnen und Speichern unverändert', () => {
    const payload = stepToPayload(editableFromStep(AKTION));
    expect(payload).toEqual(AKTION);
    expect(actionStepSchema.safeParse(payload).success).toBe(true);
  });

  it('speichert einen Schritt ohne Anhang so schlank wie vorher', () => {
    const schlicht = { type: 'send_email', onError: 'abort', to: 'a@b.c', subject: 's', body: 'b' };
    expect(stepToPayload(editableFromStep(schlicht))).toEqual(schlicht);
  });

  it('lässt halbfertige Zeilen weg, statt einen ungültigen Schritt zu speichern', () => {
    const editable = editableFromStep({ ...AKTION, attachments: [] });
    editable.attachments = [
      { source: 'resource', ref: '  ', filename: '' },
      { source: 'var', ref: 'pdf', filename: ' ' },
    ];
    expect(stepToPayload(editable)['attachments']).toEqual([{ source: 'var', sourceKey: 'pdf' }]);
  });
});

describe('send_email im Workflow-Editor', () => {
  const WORKFLOW = {
    type: 'send_email',
    onError: 'abort',
    to: 'k@example.de',
    subject: 's',
    body: 'b',
    html: true,
    attachments: [
      { source: 'var', sourceKey: 'pdf' },
      { source: 'resource', resourceId: '12', filename: 'agb.pdf' },
    ],
    targetAppId: 3,
    resultKey: 'versand',
  };

  it('übersteht Öffnen und Speichern unverändert', () => {
    const payload = wfStepToPayload(editableFromWfStep(WORKFLOW));
    expect(payload).toEqual(WORKFLOW);
    expect(workflowStepSchema.safeParse(payload).success).toBe(true);
  });

  it('trägt die Ziel-App nur, wenn eine gespeicherte Datei angehängt ist', () => {
    const editable = editableFromWfStep({
      ...WORKFLOW,
      attachments: [{ source: 'var', sourceKey: 'pdf' }],
    });
    expect(wfStepToPayload(editable)).not.toHaveProperty('targetAppId');
  });
});
