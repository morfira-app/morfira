import type { ContextTree } from '@morfira/types';
import { wertKurz, type ContextSnapshotEntry } from '../../stores/page-trace.js';

/**
 * The context tree as a flat, **redactable** list (ADR 0141).
 *
 * Two readers need it outside the provider: the diagnostics window and the session bundle
 * (ADR 0061), whose "Zustand" (state) section was always empty until then (B3). Neither may
 * receive the tree **raw**: under `page.elements` hang the rows of a table, and a bundle that is
 * pasted into a support ticket must not carry data rows. That is why per entry only a short form
 * — and for a data element the count instead of the content.
 *
 * Kept pure (tree in, list out), so that exactly this promise is checkable.
 */
export function contextSnapshotOf(tree: ContextTree): ContextSnapshotEntry[] {
  const out: ContextSnapshotEntry[] = [];

  const flach = (scope: string, obj: Record<string, unknown> | undefined) => {
    for (const [key, value] of Object.entries(obj ?? {})) {
      out.push({ scope, key, value: wertKurz(value) });
    }
  };

  flach('sys', tree.sys as unknown as Record<string, unknown>);
  flach('user', tree.user as unknown as Record<string, unknown>);
  flach('app', tree.app as unknown as Record<string, unknown>);
  flach('params', tree.params);
  flach('flow', tree.flow);
  flach('vars', tree.vars);

  // `page` carries, besides the header data, the registered element values — those are the
  // interesting part and at the same time the one that can contain data.
  for (const [key, value] of Object.entries(tree.page as unknown as Record<string, unknown>)) {
    if (key === 'elements') continue;
    out.push({ scope: 'page', key, value: wertKurz(value) });
  }
  for (const [ref, value] of Object.entries(tree.page.elements ?? {})) {
    const eintrag = value as { value?: unknown; _type?: string; rows?: unknown[] };
    const zeilen = Array.isArray(eintrag.rows) ? ` · ${eintrag.rows.length} Zeilen` : '';
    out.push({
      scope: 'page.elements',
      key: ref,
      value: `${wertKurz(eintrag.value)}${zeilen} (${eintrag._type ?? '—'})`,
    });
  }

  return out;
}
