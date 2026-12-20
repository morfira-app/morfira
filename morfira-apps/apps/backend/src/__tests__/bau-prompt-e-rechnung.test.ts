import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { actionStepSchema, eInvoiceStepSchema } from '@morfira/zod-schemas';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';

/**
 * ADR 0322 — the build assistant knows the e-invoice. Until
 * now its prompt named neither the step nor the template nor locking and retention;
 * it learned of them only if it asked the help on its own. The paragraph names names that live outside
 * the prompt — a template, step types, options. If one changes, the prompt would point
 * into nothing, and no compiler would notice.
 */
const absatz = SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('11. INVOICES'));

describe('Der Bau-Prompt kennt die E-Rechnung', () => {
  it('hat den Absatz — und er steht vor dem Design-Teil', () => {
    expect(SYSTEM_PROMPT).toContain('11. INVOICES');
    expect(SYSTEM_PROMPT.indexOf('11. INVOICES')).toBeLessThan(
      SYSTEM_PROMPT.indexOf('Design & layout')
    );
  });

  it('nennt eine Vorlage, die die Galerie wirklich trägt', () => {
    const quelle = readFileSync(
      new URL('../../../../db/templates/katalog.mjs', import.meta.url),
      'utf8'
    );
    const genannt = [...absatz.matchAll(/template "([^"]+)"/g)].map((m) => m[1]!);
    expect(genannt).toEqual(['Rechnungen (Handwerk)']);
    for (const name of genannt) expect(quelle).toContain(`name: '${name}'`);
  });

  it('nennt nur Schritt-Typen, die es gibt', () => {
    const typen = new Set(actionStepSchema.options.map((o) => o.shape.type.value as string));
    for (const typ of [
      'e_invoice',
      'e_invoice_read',
      'render_report',
      'save_resource',
      'send_email',
      'upsert_record',
      'ai_vision_extract',
    ]) {
      expect(SYSTEM_PROMPT, typ).toContain(typ);
      expect(typen, typ).toContain(typ);
    }
  });

  it('die Rezepte tragen die Werte, die Schritte und Tabellen annehmen', () => {
    // Formats and options as the schema reads them — a typo here would be copied.
    for (const format of ['zugferd', 'xrechnung-cii']) {
      expect(absatz).toContain(`"${format}"`);
      expect(eInvoiceStepSchema.shape.format.safeParse(format).success, format).toBe(true);
    }
    expect(absatz).toContain('retainYears: 8');
    expect(absatz).toContain('lock {');
    expect(absatz).toContain('retention { years: 8 }');
    expect(absatz).toContain('gapless');
  });
});
