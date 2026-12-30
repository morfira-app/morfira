/**
 * What is visible text in a shipped app bundle (Mehrsprachigkeit AP5c, ADR 0026) — one place for the
 * bilingual-content tool `scripts/inhalte-zweisprachig.mjs` and the guard `buendel-zweisprachig.test.ts`.
 * The page meta texts, and inside element and fragment configs the keys in `TEXT_KEYS` plus the values of
 * a `labels` map. Data sources, action parameters, code and references are never touched.
 */

/** Keys inside an element config whose string value a person reads. */
export const TEXT_KEYS: ReadonlySet<string> = new Set([
  'label',
  'title',
  'subtitle',
  'heading',
  'helpText',
  'help',
  'description',
  'content',
  'emptyText',
  'placeholder',
  'submitLabel',
  'buttonLabel',
  'confirmLabel',
  'cancelLabel',
  'resultLabel',
  'successMessage',
  'pendingParamsMessage',
  'invalidPlaceholder',
  'tooltip',
  'hint',
  'text',
]);

/** Subtrees that are data, code or references — never text for a person. */
const SKIP_KEYS: ReadonlySet<string> = new Set([
  'data_source',
  'dataSource',
  'sql',
  'query',
  'code',
  'params',
  'queryParams',
]);

/** Page meta keys that are text. */
const META_KEYS = ['title', 'heading', 'help', 'description'];

const isI18n = (v: unknown): v is { $i18n: Record<string, unknown> } =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  typeof (v as { $i18n?: unknown }).$i18n === 'object';

/** A string a person reads — not empty, not only a token, not an identifier. */
export function isText(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s || !/[A-Za-zÄÖÜäöüß]{2}/.test(s)) return false;
  if (/^\$\{[^}]*\}$/.test(s)) return false;
  if (/^[a-z][a-zA-Z0-9_.-]*$/.test(s) && !/[äöüß]/.test(s)) return false;
  return true;
}

/**
 * A value in a data row that reads as prose: a text, but no abbreviation or code (`EUR`, `K-1001`), no
 * e-mail or web address and no path.
 */
export function isProse(v: unknown): v is string {
  return (
    isText(v) &&
    /[a-zäöüß]/.test(v) &&
    !/^[^\s@]+@[^\s@]+$/.test(v) &&
    !/^(https?:\/\/|www\.)/i.test(v) &&
    !v.startsWith('/')
  );
}

/** The tokens of a text (`${…}`, `{{…}}`), sorted — a translation must keep them. */
export function textTokens(text: unknown): string[] {
  return typeof text === 'string'
    ? [...text.matchAll(/\$\{[^}]*\}|\{\{[^}]*\}\}/g)].map((m) => m[0]).sort()
    : [];
}

const esc = (k: string): string => String(k).replace(/~/g, '~0').replace(/\//g, '~1');

/** A visible text: JSON pointer and value (a German string or an `$i18n` node). */
export type VisibleText = [pointer: string, value: unknown];

interface BundleLike {
  pages?: { meta?: Record<string, unknown>; elements?: { config?: unknown }[] }[];
  fragments?: { config?: unknown }[];
}

/** Every visible text of a bundle: [pointer, value] — value is a string or an `$i18n` node. */
export function visibleTexts(bundle: BundleLike): VisibleText[] {
  const out: VisibleText[] = [];
  const walkConfig = (node: unknown, ptr: string, parentKey: string | null): void => {
    if (isI18n(node)) return;
    if (Array.isArray(node)) {
      node.forEach((v, i) => walkConfig(v, `${ptr}/${i}`, parentKey));
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    for (const [k, v] of Object.entries(node)) {
      const p = `${ptr}/${esc(k)}`;
      if (k.startsWith('_') || (SKIP_KEYS.has(k) && !(k === 'params' && parentKey === 'formatter')))
        continue;
      if ((TEXT_KEYS.has(k) || parentKey === 'labels') && (isText(v) || isI18n(v))) {
        out.push([p, v]);
      } else if (typeof v === 'object' && v !== null) {
        walkConfig(v, p, k);
      }
    }
  };
  (bundle.pages ?? []).forEach((page, i) => {
    const meta = page.meta ?? {};
    for (const k of META_KEYS) {
      if (isText(meta[k]) || isI18n(meta[k])) out.push([`/pages/${i}/meta/${k}`, meta[k]]);
    }
    (page.elements ?? []).forEach((el, j) =>
      walkConfig(el.config ?? {}, `/pages/${i}/elements/${j}/config`, null)
    );
  });
  (bundle.fragments ?? []).forEach((f, i) =>
    walkConfig(f.config ?? {}, `/fragments/${i}/config`, null)
  );
  return out;
}
