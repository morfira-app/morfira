/** What {@link feldVorgabe} needs from a form field. */
export interface VorgabeFeld {
  /** Default from the configuration — value or token template. */
  defaultValue?: unknown;
  /** Default from the data model (`fields[].default`). */
  default?: unknown;
}

/**
 * The default of a field on creation (ADR 0273): `defaultValue` before the default of the data model.
 * A token template that cannot (yet) be resolved is **not** a default — otherwise `${page.elements…}`
 * would stand literally in the field as long as nothing is chosen.
 */
export function feldVorgabe(f: VorgabeFeld, resolve: (template: string) => string): unknown {
  const v = f.defaultValue;
  if (v !== undefined && v !== null && v !== '') {
    if (typeof v !== 'string' || !v.includes('${')) return v;
    const aufgeloest = resolve(v);
    return aufgeloest.includes('${') || aufgeloest === '' ? undefined : aufgeloest;
  }
  return f.default ?? undefined;
}
