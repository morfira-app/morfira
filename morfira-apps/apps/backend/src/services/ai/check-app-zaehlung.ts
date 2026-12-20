/**
 * The findings of a `check_app` result as a count per rule — for the run log (ADR 0500,
 * follow-up G4d).
 *
 * The log shortens every tool result to 400 characters (ADR 0127): it is meant to say *that* something
 * came back, not everything that is in it. For `check_app` that means: the findings were missing from the
 * report. M4 (“which rules does the assistant fix itself?”) therefore needed a catcher of its own
 * at the backend. A whole result would be too large (M2c: 14 KB per call); the count per rule is the
 * question an evaluation asks — which rule how often, and does it count as a problem.
 *
 * Keys as in the result: `structure:<kind>`, the `messageKey` of the page problems (for
 * `problems.fieldRequires`/`fieldConflict` with the field), `actions:`/`reports:`/`pollTriggers:`,
 * `appearance:<check>`, `access:<code>`, `menu:`, `surface:<rule>` with the number of occurrences,
 * `dataModel:`. Capped at `MAX_REGELN` per group — the rest is counted, not concealed.
 */

export interface CheckAppZaehlung {
  totalProblems: number;
  /** Rule → count; counts in `totalProblems`. */
  probleme: Record<string, number>;
  /** Rule → count; hints (`info`), do not count. */
  hinweise: Record<string, number>;
  /** Rules that were above the cap (both groups together). */
  weggelassen?: number;
}

/** At most this many rules per group — ≈ 40 bytes per entry, under 2 KB per call. */
export const MAX_REGELN = 40;

type Eintrag = Record<string, unknown>;

const liste = (x: unknown): Eintrag[] =>
  Array.isArray(x) ? x.filter((e): e is Eintrag => !!e && typeof e === 'object') : [];

const kurz = (k: unknown): string => String(k ?? '?').replace(/^problems\./, '');

function problemSchluessel(p: Eintrag): string {
  const key = kurz(p['messageKey']);
  const feld = (p['messageParams'] as Eintrag | undefined)?.['field'];
  return (key === 'fieldRequires' || key === 'fieldConflict') && typeof feld === 'string'
    ? `${key}:${feld}`
    : key;
}

/** The count of a `check_app` result (JSON text); `null` if it is not one. */
export function checkAppZaehlung(text: string): CheckAppZaehlung | null {
  let d: Eintrag;
  try {
    const roh = JSON.parse(text) as unknown;
    if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return null;
    d = roh as Eintrag;
  } catch {
    return null;
  }
  if (typeof d['totalProblems'] !== 'number') return null;

  const probleme = new Map<string, number>();
  const hinweise = new Map<string, number>();
  const plus = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

  for (const s of liste(d['structure'])) plus(probleme, `structure:${String(s['kind'] ?? '?')}`);
  for (const seite of liste(d['pages'])) {
    for (const p of liste(seite['problems'])) plus(probleme, problemSchluessel(p));
  }
  for (const gruppe of ['actions', 'reports', 'pollTriggers'] as const) {
    for (const o of liste(d[gruppe])) {
      for (const p of liste(o['problems'])) plus(probleme, `${gruppe}:${problemSchluessel(p)}`);
    }
  }
  for (const a of liste(d['appearance'])) plus(probleme, `appearance:${String(a['check'] ?? '?')}`);
  for (const a of liste(d['access'])) {
    plus(a['severity'] === 'warning' ? probleme : hinweise, `access:${String(a['code'] ?? '?')}`);
  }
  for (const m of liste(d['menu'])) plus(hinweise, `menu:${kurz(m['messageKey'])}`);
  for (const r of liste((d['surface'] as Eintrag | undefined)?.['rules'])) {
    const n = typeof r['count'] === 'number' ? r['count'] : liste(r['at']).length || 1;
    plus(hinweise, `surface:${kurz(r['messageKey'])}`, n);
  }
  for (const m of liste(d['dataModel'])) plus(hinweise, `dataModel:${kurz(m['messageKey'])}`);

  let weggelassen = 0;
  const gedeckelt = (m: Map<string, number>): Record<string, number> => {
    const sortiert = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    weggelassen += Math.max(0, sortiert.length - MAX_REGELN);
    return Object.fromEntries(sortiert.slice(0, MAX_REGELN));
  };
  return {
    totalProblems: d['totalProblems'] as number,
    probleme: gedeckelt(probleme),
    hinweise: gedeckelt(hinweise),
    ...(weggelassen > 0 ? { weggelassen } : {}),
  };
}
