/**
 * The memory of a workflow run : what variables the run
 * had and what each step changed on them.
 *
 * Until now the variables lived only in memory and — at a wait point — in `resume_state`,
 * which is emptied on resume. After the run it was no longer possible to say what data it had
 * worked with. What is stored now is a **snapshot** of the variables: files as name, type and
 * size instead of content, long texts and lists shortened — always shortened **with a marker**, never silently.
 *
 * Pure and tested; the engine calls it, the monitoring drilldown reads the result.
 */

/** Longest text that goes into the log unshortened. */
export const PROTOKOLL_TEXT_MAX = 2000;
/** Longest list that goes into the log unshortened. */
export const PROTOKOLL_LISTE_MAX = 50;
/** Depth from which nested values are only named. */
export const PROTOKOLL_TIEFE_MAX = 6;
/** Upper limit of the snapshot of a single value (serialized, characters). */
export const PROTOKOLL_WERT_MAX = 8000;
/** Upper limit of the whole snapshot (final variables of a run). */
export const PROTOKOLL_GESAMT_MAX = 256_000;

/** Marker of a shortened value in the snapshot. */
export interface Gekuerzt {
  $gekuerzt: 'text' | 'liste' | 'tiefe' | 'wert';
  /** Original length (characters or entries), as far as known. */
  laenge?: number;
  /** The beginning of the value, as far as it says anything. */
  anfang?: unknown;
}

/** A file envelope in the snapshot: everything except the content. */
export interface DateiAbbild {
  $datei: true;
  filename: string | null;
  mimeType: string | null;
  /** Size in bytes, computed from the base64 length. */
  size: number;
  /** Reference to the stored file, if the envelope carries one. */
  fileRef?: unknown;
}

function istDateiHuelle(v: Record<string, unknown>): boolean {
  return typeof v['base64'] === 'string' && (typeof v['mimeType'] === 'string' || 'filename' in v);
}

function base64Bytes(b64: string): number {
  const ohnePadding = b64.replace(/=+$/, '');
  return Math.floor((ohnePadding.length * 3) / 4);
}

function abbildIntern(value: unknown, tiefe: number): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') {
    return value.length > PROTOKOLL_TEXT_MAX
      ? ({
          $gekuerzt: 'text',
          laenge: value.length,
          anfang: value.slice(0, 200),
        } satisfies Gekuerzt)
      : value;
  }
  if (typeof value !== 'object') {
    // Number, boolean, bigint, function — the latter do not occur in variables, but never raw.
    return typeof value === 'bigint' || typeof value === 'function' ? String(value) : value;
  }
  if (value instanceof Date) return value.toISOString();
  if (tiefe >= PROTOKOLL_TIEFE_MAX) return { $gekuerzt: 'tiefe' } satisfies Gekuerzt;

  if (Array.isArray(value)) {
    const kopf = value.slice(0, PROTOKOLL_LISTE_MAX).map((v) => abbildIntern(v, tiefe + 1));
    if (value.length <= PROTOKOLL_LISTE_MAX) return kopf;
    return { $gekuerzt: 'liste', laenge: value.length, anfang: kopf } satisfies Gekuerzt;
  }

  const obj = value as Record<string, unknown>;
  if (istDateiHuelle(obj)) {
    const datei: DateiAbbild = {
      $datei: true,
      filename: typeof obj['filename'] === 'string' ? obj['filename'] : null,
      mimeType: typeof obj['mimeType'] === 'string' ? obj['mimeType'] : null,
      size: base64Bytes(obj['base64'] as string),
    };
    if (obj['fileRef'] !== undefined) datei.fileRef = obj['fileRef'];
    return datei;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = abbildIntern(v, tiefe + 1);
  return out;
}

/**
 * A value as it goes into the log: files without content, long texts and lists shortened, and
 * a value that is still too large after that only as a marker with its size.
 */
export function protokollWert(value: unknown): unknown {
  const abbild = abbildIntern(value, 0);
  const json = JSON.stringify(abbild) ?? 'null';
  if (json.length <= PROTOKOLL_WERT_MAX) return abbild;
  return { $gekuerzt: 'wert', laenge: json.length } satisfies Gekuerzt;
}

/**
 * The snapshot of all variables at the end of a run (or at a wait point). If the whole does not fit
 * within the limit, the largest values fall back to their marker first — the names of all
 * variables stay visible.
 */
export function variablenAbbild(vars: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const groessen: Array<[string, number]> = [];
  for (const [k, v] of Object.entries(vars)) {
    const abbild = protokollWert(v);
    out[k] = abbild;
    groessen.push([k, (JSON.stringify(abbild) ?? '').length]);
  }
  let gesamt = groessen.reduce((s, [, n]) => s + n, 0);
  groessen.sort((a, b) => b[1] - a[1]);
  for (const [k, n] of groessen) {
    if (gesamt <= PROTOKOLL_GESAMT_MAX) break;
    out[k] = { $gekuerzt: 'wert', laenge: n } satisfies Gekuerzt;
    gesamt -= n;
  }
  return out;
}

/**
 * A flat state of the variables for the before/after comparison of a step: per key the value
 * itself. Comparison is by identity and — for simple values — by equality; steps store
 * their result as a new value (`ctx.vars[resultKey] = …`), so a change is a new
 * reference. Deliberately no `JSON.stringify` per step: a 20 MB file envelope would be
 * serialized anew at every step.
 */
export type VariablenStand = Map<string, unknown>;

export function variablenStand(vars: Record<string, unknown>): VariablenStand {
  return new Map(Object.entries(vars));
}

/** What a step changed in the variables — `null` if nothing. */
export interface VariablenUnterschied {
  /** Newly created variables with their value (snapshot). */
  neu?: Record<string, unknown>;
  /** Changed variables: value before and after (snapshot). */
  geaendert?: Record<string, { vorher: unknown; nachher: unknown }>;
  /** Removed variables. */
  entfernt?: string[];
}

export function variablenUnterschied(
  vorher: VariablenStand,
  vars: Record<string, unknown>
): VariablenUnterschied | null {
  const neu: Record<string, unknown> = {};
  const geaendert: Record<string, { vorher: unknown; nachher: unknown }> = {};
  for (const [k, v] of Object.entries(vars)) {
    if (!vorher.has(k)) {
      neu[k] = protokollWert(v);
      continue;
    }
    const alt = vorher.get(k);
    if (alt !== v && !(Number.isNaN(alt) && Number.isNaN(v))) {
      geaendert[k] = { vorher: protokollWert(alt), nachher: protokollWert(v) };
    }
  }
  const entfernt = [...vorher.keys()].filter((k) => !(k in vars));

  const out: VariablenUnterschied = {};
  if (Object.keys(neu).length > 0) out.neu = neu;
  if (Object.keys(geaendert).length > 0) out.geaendert = geaendert;
  if (entfernt.length > 0) out.entfernt = entfernt;
  return Object.keys(out).length > 0 ? out : null;
}
