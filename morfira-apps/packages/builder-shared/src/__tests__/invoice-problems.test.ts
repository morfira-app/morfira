import { describe, it, expect } from 'vitest';
import { collectInvoiceProblems } from '../invoice-problems.js';
import { collectFlowProblems, type FlowProblemConfig } from '../builder-problems.js';

/**
 * ADR 0322 — an e-invoice flow that can be saved and only fails in the run or silently misses a
 * requirement appears in the “Problems” panel. Every rule has the triggering case and the correctly
 * built counterpart where it stays silent: the template “Rechnungen (Handwerk)” (invoices, trades)
 * builds exactly like that, and a rule that fired there would let the assistant rebuild what works.
 */

type Node = FlowProblemConfig['nodes'][number] & Record<string, unknown>;

/** A chain `start → …` in the given order. */
function kette(...schritte: Array<Omit<Node, 'id'> & { id?: string }>): FlowProblemConfig {
  const nodes: Node[] = [
    { id: 'start', type: 'start' },
    ...schritte.map((s, i) => ({ ...s, id: s.id ?? `n${i}` }) as Node),
  ];
  const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i]!.id, target: n.id }));
  return { nodes, edges };
}

const abfrage = { type: 'query', query: 'SELECT 1 AS bt', resultKey: 'r' };
const bericht = { type: 'render_report', _reportName: 'Rechnung' };
const zugferd = {
  type: 'e_invoice',
  name: 'E-Rechnung',
  sourceKey: 'r.0.bt',
  format: 'zugferd',
  pdf: { source: 'artifact' },
  resultKey: 'erechnung',
};
const ablage = { type: 'save_resource', sourceKey: 'erechnung.file', retainYears: 8 };
const mail = {
  type: 'send_email',
  name: 'An Kunden',
  to: 'k@example.de',
  subject: 'Rechnung',
  body: 'Anbei',
  attachments: [{ source: 'artifact' }],
};

const keys = (config: FlowProblemConfig) => collectInvoiceProblems(config).map((p) => p.messageKey);

describe('E-Rechnungs-Regeln', () => {
  it('der Ablauf der Vorlage meldet nichts: Bericht → ZUGFeRD → Ablage → Mail', () => {
    expect(keys(kette(abfrage, bericht, zugferd, ablage, mail))).toEqual([]);
  });

  it('ohne E-Rechnung im Ablauf schweigt jede Regel — auch bei einer Mail ohne Ablage', () => {
    expect(keys(kette(abfrage, bericht, mail))).toEqual([]);
  });

  it('ZUGFeRD ohne `pdf` — der Schritt bräche mit MORFIRA-PDF-MISSING ab', () => {
    const { pdf: _weg, ...ohnePdf } = zugferd;
    const problems = collectInvoiceProblems(kette(abfrage, bericht, ohnePdf, ablage));
    expect(problems.map((p) => p.messageKey)).toEqual(['problems.eInvoiceZugferdWithoutPdf']);
    expect(problems[0]).toMatchObject({
      targetId: 'n2',
      messageParams: { name: 'E-Rechnung', format: 'zugferd' },
    });
    // An XML format needs no visual part.
    expect(keys(kette(abfrage, { ...ohnePdf, format: 'xrechnung-cii' }, ablage))).toEqual([]);
  });

  it('ZUGFeRD aus dem Export ohne Bericht davor', () => {
    expect(keys(kette(abfrage, zugferd, ablage))).toEqual([
      'problems.eInvoiceZugferdWithoutReport',
    ]);
    // A report **afterwards** does not count — the visual part must come into being beforehand.
    expect(keys(kette(abfrage, zugferd, bericht, ablage))).toEqual([
      'problems.eInvoiceZugferdWithoutReport',
    ]);
    // pdf_export also produces an export; a file from storage needs none.
    expect(keys(kette(abfrage, { type: 'pdf_export' }, zugferd, ablage))).toEqual([]);
    expect(
      keys(kette(abfrage, { ...zugferd, pdf: { source: 'resource', resourceId: 4 } }, ablage))
    ).toEqual([]);
  });

  it('der Bericht davor zählt auch über einen Zweig hinweg', () => {
    const config = kette(abfrage, bericht, { type: 'condition', id: 'w' }, zugferd, ablage);
    expect(keys(config)).toEqual([]);
  });

  it('versendet, aber nicht mit Frist abgelegt', () => {
    const problems = collectInvoiceProblems(kette(abfrage, bericht, zugferd, mail));
    expect(problems.map((p) => p.messageKey)).toEqual(['problems.eInvoiceSentNotRetained']);
    expect(problems[0]).toMatchObject({ targetId: 'n3', messageParams: { name: 'An Kunden' } });
    // A storage step without a retention period is not a record in the sense of § 147 AO.
    const ohneFrist = { ...ablage, retainYears: undefined };
    expect(keys(kette(abfrage, bericht, zugferd, ohneFrist, mail))).toEqual([
      'problems.eInvoiceSentNotRetained',
    ]);
    // A mail BEFORE the invoice (e.g. a notification) is not sending the invoice.
    expect(keys(kette(abfrage, mail, bericht, zugferd))).toEqual([]);
  });

  it('die Regeln stehen im Ablauf-Linter beider Editoren und in check_app', () => {
    const flow = collectFlowProblems(kette(abfrage, zugferd, mail)).map((p) => p.messageKey);
    expect(flow).toContain('problems.eInvoiceZugferdWithoutReport');
    expect(flow).toContain('problems.eInvoiceSentNotRetained');
    expect(flow.filter((k) => k === 'problems.writeWithoutApproval')).toHaveLength(1);
  });
});
