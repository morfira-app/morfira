import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { actionStepSchema, workflowStepSchema } from '@morfira/zod-schemas';
// Side-effect: i18n for `useTranslation()` in jsdom (default language en).
import '../lib/i18n.js';

import EInvoiceFields, { type EInvoiceFieldValues } from '../features/admin/EInvoiceFields.js';
import { editableFromStep, emptyStep, stepToPayload } from '../features/admin/action-steps.js';
import {
  editableFromWfStep,
  emptyWfStep,
  wfStepToPayload,
} from '../features/admin/workflow-steps.js';

/**
 * ADR 0318 — ZUGFeRD in the editor: the visual part (`pdf`) survives opening and saving, disappears with
 * an XML format instead of traveling along as a legacy burden, and switching to ZUGFeRD suggests the source
 * that is almost always meant — in the action, the report from the step before.
 */

describe('e_invoice mit Sichtteil im Aktions-Editor', () => {
  const ZUGFERD = {
    type: 'e_invoice',
    onError: 'abort',
    sourceKey: 'rechnung.0.bt',
    format: 'zugferd',
    validation: 'auto',
    pdf: { source: 'artifact' },
    filename: 'Rechnung-${vars.nr}.pdf',
    resultKey: 'erechnung',
  };

  it('übersteht Öffnen und Speichern unverändert', () => {
    const payload = stepToPayload(editableFromStep(ZUGFERD));
    expect(payload).toEqual(ZUGFERD);
    expect(actionStepSchema.safeParse(payload).success).toBe(true);
  });

  it('ein Sichtteil mit Index und aus einer Datei bleibt erhalten', () => {
    for (const pdf of [
      { source: 'artifact', artifactIndex: 0 },
      { source: 'resource', resourceId: '${vars.vorlage.id}' },
    ]) {
      expect(stepToPayload(editableFromStep({ ...ZUGFERD, pdf }))['pdf']).toEqual(pdf);
    }
  });

  it('bei einem XML-Format fällt der Sichtteil beim Speichern weg', () => {
    const s = { ...editableFromStep(ZUGFERD), format: 'xrechnung-cii' };
    expect(stepToPayload(s)).not.toHaveProperty('pdf');
  });

  it('ein neuer Schritt hat keinen Sichtteil', () => {
    expect(stepToPayload({ ...emptyStep('e_invoice'), sourceKey: 'bt' })).not.toHaveProperty('pdf');
  });
});

describe('e_invoice mit Sichtteil im Workflow-Editor', () => {
  it('der Bericht aus einer Variablen übersteht Öffnen und Speichern', () => {
    const raw = {
      type: 'e_invoice',
      onError: 'abort',
      sourceKey: 'bt',
      format: 'zugferd-xrechnung',
      validation: 'auto',
      pdf: { source: 'var', sourceKey: 'bericht' },
      resultKey: 'r',
    };
    const payload = wfStepToPayload(editableFromWfStep(raw));
    expect(payload).toEqual(raw);
    expect(workflowStepSchema.safeParse(payload).success).toBe(true);
  });

  it('ein Sichtteil aus einer gespeicherten Datei nimmt die Ziel-App mit', () => {
    const s = {
      ...emptyWfStep('e_invoice'),
      sourceKey: 'bt',
      resultKey: 'r',
      format: 'zugferd',
      targetAppId: '4',
      invoicePdf: [{ source: 'resource' as const, ref: '17', filename: '' }],
    };
    expect(wfStepToPayload(s)).toMatchObject({
      pdf: { source: 'resource', resourceId: '17' },
      targetAppId: 4,
    });
  });

  it('einen Export „dieses Laufs“ gibt es im Workflow nicht — er fällt weg', () => {
    const s = {
      ...emptyWfStep('e_invoice'),
      sourceKey: 'bt',
      resultKey: 'r',
      format: 'zugferd',
      invoicePdf: [{ source: 'artifact' as const, ref: '', filename: '' }],
    };
    expect(wfStepToPayload(s)).not.toHaveProperty('pdf');
  });
});

describe('Formular: Wechsel auf ZUGFeRD', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  let container: HTMLElement;
  let root: Root;
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function mount(sources: readonly ('resource' | 'var' | 'artifact')[]) {
    const seen: EInvoiceFieldValues[] = [];
    function Hülle() {
      const [step, setStep] = useState<EInvoiceFieldValues>({
        sourceKey: 'bt',
        format: 'xrechnung-cii',
        validation: 'auto',
        allowRules: '',
        attachments: [],
        invoicePdf: [],
        filename: '',
        resultKey: '',
      });
      seen.push(step);
      return createElement(EInvoiceFields, {
        step,
        update: (patch) => setStep((s) => ({ ...s, ...patch })),
        sources,
        resultRequired: false,
      });
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(Hülle)));
    return seen;
  }
  const formatSelect = () =>
    [...container.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === 'zugferd')
    )!;
  const choose = (select: HTMLSelectElement, value: string) =>
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

  it('ohne ZUGFeRD kein Sichtteil-Feld; danach mit dem Export dieses Laufs vorgeschlagen', () => {
    const seen = mount(['resource', 'var', 'artifact']);
    expect(container.textContent).not.toContain('Visual part');
    choose(formatSelect(), 'zugferd');
    expect(container.textContent).toContain('Visual part');
    expect(seen.at(-1)!.invoicePdf).toEqual([{ source: 'artifact', ref: '', filename: '' }]);
  });

  it('im Workflow wird die Variable vorgeschlagen', () => {
    const seen = mount(['var', 'resource']);
    choose(formatSelect(), 'zugferd-xrechnung');
    expect(seen.at(-1)!.invoicePdf).toEqual([{ source: 'var', ref: '', filename: '' }]);
  });
});
