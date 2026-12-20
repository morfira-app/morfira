import type { BuilderProblem, FlowProblemConfig } from './builder-problems.js';

/**
 * E-invoice flows that fail only in the run or silently miss an obligation (ADR 0322).
 *
 * The `e_invoice` step checks its contract itself and reports with BT numbers. What it cannot see
 * is the **flow around it**: whether a report is produced before a ZUGFeRD invoice that becomes its
 * visual part, and whether a sent invoice is also retained. Both save without an error — the one
 * breaks at the first lock ("Festschreiben"), the other is noticed only in the tax audit
 * ("Betriebsprüfung"). These rules therefore appear in the "Probleme" panel of both flow editors and in
 * `check_app`.
 *
 * Only **advisory** and only the unambiguous: the filing can also sit in another action (the
 * template files when sending), so any filing with a retention period in the same flow counts, wherever it is.
 */

type FlowNode = FlowProblemConfig['nodes'][number] & Record<string, unknown>;

const ZUGFERD_FORMATE = new Set(['zugferd', 'zugferd-xrechnung']);
/** Steps that leave a PDF as an export of the run — the visual part with `source: "artifact"`. */
const PDF_SCHRITTE = new Set(['render_report', 'pdf_export']);

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** All nodes from which `id` is reachable (without `id` itself). */
function vorgaenger(config: FlowProblemConfig, id: string): Set<string> {
  const eingehend = new Map<string, string[]>();
  for (const edge of config.edges) {
    eingehend.set(edge.target, [...(eingehend.get(edge.target) ?? []), edge.source]);
  }
  const gesehen = new Set<string>();
  const offen = [...(eingehend.get(id) ?? [])];
  while (offen.length > 0) {
    const aktuell = offen.pop()!;
    if (gesehen.has(aktuell)) continue;
    gesehen.add(aktuell);
    offen.push(...(eingehend.get(aktuell) ?? []));
  }
  return gesehen;
}

export function collectInvoiceProblems(config: FlowProblemConfig): BuilderProblem[] {
  const nodes = config.nodes as FlowNode[];
  const rechnungen = nodes.filter((n) => n.type === 'e_invoice');
  if (rechnungen.length === 0) return [];

  const problems: BuilderProblem[] = [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const label = (n: FlowNode) => n.name || n.type;

  for (const node of rechnungen) {
    const format = typeof node['format'] === 'string' ? node['format'] : '';
    if (!ZUGFERD_FORMATE.has(format)) continue;
    const pdf = obj(node['pdf']);
    if (Object.keys(pdf).length === 0) {
      problems.push({
        id: `einvoice-zugferd-without-pdf:${node.id}`,
        severity: 'warning',
        messageKey: 'problems.eInvoiceZugferdWithoutPdf',
        messageParams: { name: label(node), format },
        targetId: node.id,
      });
      continue;
    }
    if (pdf['source'] !== 'artifact') continue;
    const davor = [...vorgaenger(config, node.id)].map((id) => byId.get(id)?.type ?? '');
    if (!davor.some((t) => PDF_SCHRITTE.has(t))) {
      problems.push({
        id: `einvoice-zugferd-without-report:${node.id}`,
        severity: 'warning',
        messageKey: 'problems.eInvoiceZugferdWithoutReport',
        messageParams: { name: label(node) },
        targetId: node.id,
      });
    }
  }

  // Sent, but not filed with a retention period: the mail is not a record within the meaning of § 147 AO.
  const abgelegt = nodes.some(
    (n) =>
      n.type === 'save_resource' && typeof n['retainYears'] === 'number' && n['retainYears'] > 0
  );
  if (!abgelegt) {
    const rechnungIds = new Set(rechnungen.map((n) => n.id));
    for (const node of nodes) {
      if (node.type !== 'send_email') continue;
      const nachRechnung = [...vorgaenger(config, node.id)].some((id) => rechnungIds.has(id));
      if (!nachRechnung) continue;
      problems.push({
        id: `einvoice-sent-not-retained:${node.id}`,
        severity: 'warning',
        messageKey: 'problems.eInvoiceSentNotRetained',
        messageParams: { name: label(node) },
        targetId: node.id,
      });
    }
  }

  return problems;
}
