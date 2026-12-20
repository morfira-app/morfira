import type { TraceEntry } from '../../stores/page-trace.js';
import type { ContextSnapshotEntry } from '../../stores/page-trace.js';
import type { ElementInspect, HiddenInfo } from '../../stores/page-inspect.js';
import { redact } from '../session-info/diagnostics.js';

/**
 * The **diagnostics bundle v2** (ADR 0142, spike V5).
 *
 * The bundle from ADR 0061 knows no element level; the console dump is not exportable and
 * not redacted. For a support ticket all that was left was a “screenshot of the console”. Here what
 * a report should carry comes into being: which elements, which sources, which errors, which chain, which
 * request IDs.
 *
 * **Allowlist instead of filter.** Every field is taken over by name — a new field of the trace
 * does not appear automatically. That is the same construction as `buildUserBundle` (ADR 0061) and the
 * reason why the result may be pasted into a ticket: Not “we found nothing bad”,
 * but “nothing else can be in it”.
 *
 * **No data rows.** The trace carries none by promise (ADR 0141), the element table states
 * counts, and the SQL text goes only to admins (as in ADR 0028/0112 for all element detail).
 */

export interface DiagnoseBundleInput {
  generatedAt: string;
  isAdmin: boolean;
  page?: { appId: number; pageId: number; slug: string };
  elements: readonly ElementInspect[];
  hidden: ReadonlyMap<string, HiddenInfo>;
  trace: readonly TraceEntry[];
  context: readonly ContextSnapshotEntry[];
  /** Deterministic hints (ADR 0145) — empty as long as none trigger. */
  hints?: ReadonlyArray<{ code: string; ref?: string; text: string; naechsterSchritt: string }>;
}

export interface BundleElement {
  ref: string;
  type: string;
  source: string;
  rows: number;
  durationMs?: number;
  error?: string;
  hidden?: string;
  dependsOn?: string;
  /** The executed statement — **admins only**. */
  statement?: string;
}

export interface BundleTraceEntry {
  at: string;
  kind: string;
  ref?: string;
  detail: string;
  requestId?: string;
  durationMs?: number;
  status?: string;
}

export interface DiagnoseBundle {
  generatedAt: string;
  page?: { appId: number; pageId: number; slug: string };
  elements: BundleElement[];
  trace: BundleTraceEntry[];
  context: Array<{ scope: string; key: string; value: string }>;
  hints: Array<{ code: string; ref?: string; text: string; naechsterSchritt: string }>;
}

/** How many trace entries go into the bundle — the last minutes, not the whole session. */
export const BUNDLE_TRACE_MAX = 80;

export function buildDiagnoseBundle(input: DiagnoseBundleInput): DiagnoseBundle {
  const elements = input.elements.map((el): BundleElement => {
    const verdeckt = el.ref ? input.hidden.get(el.ref) : undefined;
    const abhaengig = [...el.dependsOn];
    return {
      ref: el.ref ?? `#${el.id}`,
      type: el.type,
      source: el.sourceType ?? '—',
      rows: el.rowCount,
      ...(el.debug?.durationMs !== undefined ? { durationMs: el.debug.durationMs } : {}),
      ...(el.error
        ? { error: redact(el.error.detail ? `${el.error.kind}: ${el.error.detail}` : el.error.kind) }
        : {}),
      ...(verdeckt ? { hidden: redact(`${verdeckt.by}: ${verdeckt.reason}`) } : {}),
      ...(abhaengig.length > 0 ? { dependsOn: abhaengig.join(', ') } : {}),
      // The SQL/address text is admin material: It shows table names, key names and
      // endpoints of the own installation.
      ...(input.isAdmin && el.debug?.text ? { statement: redact(el.debug.text) } : {}),
    };
  });

  const trace = input.trace.slice(-BUNDLE_TRACE_MAX).map(
    (e): BundleTraceEntry => ({
      at: e.at,
      kind: e.kind,
      ...(e.ref ? { ref: e.ref } : {}),
      detail: redact(e.detail),
      ...(e.requestId ? { requestId: e.requestId } : {}),
      ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
      ...(e.status ? { status: e.status } : {}),
    })
  );

  return {
    generatedAt: input.generatedAt,
    ...(input.page ? { page: { ...input.page } } : {}),
    elements,
    trace,
    context: input.context.map((e) => ({
      scope: e.scope,
      key: e.key,
      value: redact(e.value),
    })),
    hints: (input.hints ?? []).map((h) => ({
      code: h.code,
      ...(h.ref ? { ref: h.ref } : {}),
      text: redact(h.text),
      naechsterSchritt: redact(h.naechsterSchritt),
    })),
  };
}

/**
 * The bundle as Markdown — copyable into a ticket, readable for a human and for a model.
 * Pure: no translation, no clock, no DOM.
 */
export function formatDiagnoseBundle(b: DiagnoseBundle): string {
  const zeilen: string[] = [`# Morfira Laufzeit-Diagnose — ${b.generatedAt}`];

  if (b.page) {
    zeilen.push('', `Seite: \`${b.page.slug}\` (App ${b.page.appId}, Seite ${b.page.pageId})`);
  }

  if (b.hints.length > 0) {
    zeilen.push('', '## Hinweise');
    for (const h of b.hints) {
      zeilen.push(`- **${h.code}**${h.ref ? ` (${h.ref})` : ''}: ${h.text} → ${h.naechsterSchritt}`);
    }
  }

  zeilen.push('', '## Elemente');
  if (b.elements.length === 0) zeilen.push('_keine_');
  for (const el of b.elements) {
    const teile = [
      `\`${el.ref}\` · ${el.type} · Quelle ${el.source} · ${el.rows} Zeilen`,
      el.durationMs !== undefined ? `${el.durationMs} ms` : '',
      el.error ? `FEHLER: ${el.error}` : '',
      el.hidden ? `versteckt (${el.hidden})` : '',
      el.dependsOn ? `hängt an: ${el.dependsOn}` : '',
    ].filter(Boolean);
    zeilen.push(`- ${teile.join(' · ')}`);
    if (el.statement) zeilen.push(`  - \`${el.statement}\``);
  }

  zeilen.push('', '## Spur');
  if (b.trace.length === 0) zeilen.push('_leer_');
  for (const e of b.trace) {
    const teile = [
      e.at,
      e.kind,
      e.ref ?? '',
      e.detail,
      e.durationMs !== undefined ? `${e.durationMs} ms` : '',
      e.requestId ?? '',
      e.status === 'error' ? 'FEHLER' : '',
    ].filter(Boolean);
    zeilen.push(`- ${teile.join(' · ')}`);
  }

  if (b.context.length > 0) {
    zeilen.push('', '## Zustand');
    for (const c of b.context) zeilen.push(`- ${c.scope}.${c.key}: ${c.value}`);
  }

  return zeilen.join('\n');
}
