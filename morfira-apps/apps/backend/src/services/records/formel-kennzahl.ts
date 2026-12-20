import {
  formelFelder,
  formelTypVonFeld,
  pruefeFormel,
  type FormelTyp,
} from '@morfira/builder-shared';
import { ZEILEN, type ServerAggregate } from '../data-source-page.js';

/**
 * **Metrics over a formula** (ADR 0430, E41) — the same check for every read path before anything
 * is translated to SQL: the formula names only fields the path may read, no personal one,
 * is valid in the formula language and yields a number for `sum`/`avg`/`min`/`max`.
 */

export class KennzahlFehler extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KennzahlFehler';
  }
}

export interface KennzahlEingabe {
  field?: unknown;
  kind?: unknown;
  formel?: unknown;
  name?: unknown;
}

const ARTEN = ['count', 'sum', 'avg', 'min', 'max'] as const;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;

/** The types of the fields a formula may calculate over — from the schema, only the allowed ones. */
export function formelTypen(
  fields: Array<{ name?: unknown; type?: unknown }>,
  erlaubt: ReadonlySet<string>
): Map<string, FormelTyp> {
  const typen = new Map<string, FormelTyp>();
  for (const f of fields) {
    if (typeof f.name !== 'string' || !erlaubt.has(f.name)) continue;
    const t = formelTypVonFeld(typeof f.type === 'string' ? f.type : 'text');
    if (t) typen.set(f.name, t);
  }
  return typen;
}

/**
 * Translates the metric specifications of a call. Metrics over **fields** stay as they are (the
 * caller checks them against its field boundary); a formula is checked here and gets its name as
 * key (`<name>:<kind>`).
 */
export function kennzahlenAus(
  eingaben: KennzahlEingabe[] | undefined,
  opts: { typen: ReadonlyMap<string, FormelTyp>; personal: ReadonlySet<string> }
): ServerAggregate[] {
  return (eingaben ?? []).map((a) => {
    const kind = String(a.kind ?? '') as ServerAggregate['kind'];
    if (!ARTEN.includes(kind)) {
      throw new KennzahlFehler(
        `There is no metric '${String(a.kind)}'. Possible: ${ARTEN.join(', ')}.`
      );
    }
    if (typeof a.formel !== 'string' || !a.formel.trim()) {
      if (typeof a.field !== 'string' || !a.field) {
        // `count` without a field counts the rows (B15) — the obvious form, which failed before.
        if (kind === 'count') return { field: ZEILEN, kind };
        throw new KennzahlFehler(
          `The metric '${kind}' needs a field in field or a formula in formel; ` +
            'only count works without a field (it counts the rows).'
        );
      }
      return { field: a.field, kind };
    }
    const formel = a.formel.trim();
    const name = typeof a.name === 'string' && a.name ? a.name : 'formel';
    if (!NAME.test(name)) {
      throw new KennzahlFehler(
        `The name '${name}' of a formula metric is invalid (letters, digits, _).`
      );
    }
    const genannt = formelFelder(formel);
    const unbekannt = genannt.filter((f) => !opts.typen.has(f));
    if (unbekannt.length > 0) {
      throw new KennzahlFehler(
        `The formula names ${unbekannt.join(', ')} — it may only calculate with: ${[...opts.typen.keys()].join(', ')}.`
      );
    }
    const person = genannt.find((f) => opts.personal.has(f));
    if (person) {
      throw new KennzahlFehler(
        `The formula calculates with ${person} — the field is marked as personal data.`
      );
    }
    const p = pruefeFormel(formel, opts.typen);
    if (!p.ok) {
      throw new KennzahlFehler(
        `The formula is invalid: ${p.befunde.map((b) => b.meldung).join('; ')}`
      );
    }
    if (kind !== 'count' && p.typ !== 'zahl') {
      throw new KennzahlFehler(
        `'${kind}' needs a formula that yields a number (it yields ${p.typ}).`
      );
    }
    return { field: name, kind, formel };
  });
}
