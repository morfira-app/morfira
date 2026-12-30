/**
 * The texts of a shipped template in two languages (Mehrsprachigkeit AP5d, ADR 0026) — one place for the
 * seed script `db/templates/seed-templates.mjs`, the translators' tool `db/templates/vorlagen-texte.mjs`,
 * the guard `vorlagen-zweisprachig.test.ts` and the instantiation in the backend.
 *
 * A template carries three kinds of text:
 * - **page** — what `visibleTexts` finds; it stays bilingual in the created app (`$i18n`).
 * - **model** — labels, descriptions, units and value meanings in `recordSchemas`.
 * - **sample** — values of free-text fields in `sampleRecords`.
 * Model and sample texts become the app's own content: `localizeTemplateData` flattens them to the
 * language of the person who creates the app. What the app compares, stores and says — select values,
 * messages of actions, words in a query — has a table of its own (`template-content.ts`, ADR 0640).
 *
 * The translation lives next to the template as an **overlay** `{ "<json pointer>": { de, en } }`
 * (`db/templates/i18n/<slug>.json`); `applyTemplateOverlay` turns each German string into an `$i18n`
 * node and refuses an entry whose German no longer matches. Two templates are generated from live
 * apps, so the translation cannot live in their source.
 */
import { DEFAULT_LOCALE, localizeDeep } from '@morfira/token-resolver';
import { isProse, isText, textTokens, visibleTexts } from './sichtbare-texte.js';
import { contentTable, translateContent, type ContentTranslations } from './template-content.js';

export type TemplateTextKind = 'page' | 'model' | 'sample';

/** A translatable text of a template: where it is, what it is now (a string or an `$i18n` node). */
export interface TemplateText {
  pointer: string;
  value: unknown;
  kind: TemplateTextKind;
}

/** Translation of one template: JSON pointer → the German it was made from and the English. */
export type TemplateOverlay = Record<string, { de: string; en: string }>;

export type OverlayRefusalReason = 'stale' | 'bilingual' | 'not-a-text' | 'no-english' | 'tokens';

/** An overlay entry that was not applied, and why. */
export interface OverlayRefusal {
  pointer: string;
  reason: OverlayRefusalReason;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const isI18n = (v: unknown): boolean => isObj(v) && isObj(v['$i18n']);

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const esc = (k: string): string => k.replace(/~/g, '~0').replace(/\//g, '~1');

const segments = (pointer: string): string[] =>
  pointer
    .split('/')
    .slice(1)
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

/** The value at a JSON pointer (`undefined` if the path does not exist). */
export function readPointer(root: unknown, pointer: string): unknown {
  let node: unknown = root;
  for (const key of segments(pointer)) {
    if (Array.isArray(node)) node = node[Number(key)];
    else if (isObj(node)) node = node[key];
    else return undefined;
  }
  return node;
}

function writePointer(root: unknown, pointer: string, value: unknown): void {
  const keys = segments(pointer);
  const last = keys.pop();
  const parent = readPointer(root, keys.length ? `/${keys.map(esc).join('/')}` : '');
  if (last === undefined) return;
  if (Array.isArray(parent)) parent[Number(last)] = value;
  else if (isObj(parent)) parent[last] = value;
}

/** No lowercase letter: an abbreviation or a code (`EUR`, `K-1001`, `HACCP`), not prose. */
const isCode = (s: string): boolean => !/[a-zäöüß]/.test(s);

/** Texts of the data model: table description, field label, description, unit, value meanings. */
function modelTexts(bundle: Obj): TemplateText[] {
  const out: TemplateText[] = [];
  const push = (pointer: string, value: unknown, code = false) => {
    if (isI18n(value) || (isText(value) && !(code && isCode(value)))) {
      out.push({ pointer, value, kind: 'model' });
    }
  };
  list(bundle['recordSchemas']).forEach((rs, i) => {
    if (!isObj(rs)) return;
    push(`/recordSchemas/${i}/description`, rs['description']);
    list(rs['fields']).forEach((f, j) => {
      if (!isObj(f)) return;
      const p = `/recordSchemas/${i}/fields/${j}`;
      push(`${p}/label`, f['label']);
      push(`${p}/description`, f['description']);
      push(`${p}/unit`, f['unit'], true);
      const meanings = f['valueMeanings'];
      if (isObj(meanings)) {
        for (const [k, v] of Object.entries(meanings)) push(`${p}/valueMeanings/${esc(k)}`, v);
      }
    });
  });
  return out;
}

/**
 * Every string and key of the bundle outside the texts and the sample rows: data sources, queries,
 * rules, filters, formatter maps. A sample value found here is something the app matches against
 * (`WHERE grund = 'Bruch'`, a filter, a colour per value) — translating it would break the match.
 */
function dataStrings(bundle: Obj, textPointers: Set<string>): { exact: Set<string>; all: string } {
  const exact = new Set<string>();
  const walk = (node: unknown, ptr: string): void => {
    if (textPointers.has(ptr) || ptr === '/sampleRecords' || ptr === '/translations') return;
    if (typeof node === 'string') exact.add(node);
    else if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${ptr}/${i}`));
    else if (isObj(node)) {
      for (const [k, v] of Object.entries(node)) {
        exact.add(k);
        walk(v, `${ptr}/${esc(k)}`);
      }
    }
  };
  walk(bundle, '');
  return { exact, all: [...exact].join('\n') };
}

/**
 * Values of free-text fields in the sample rows. Only fields of type `text` that are no key
 * (`keyField`, `unique`) and no auto value; select values, references, numbers and dates are data.
 * Within such a field, values that are no prose stay out: codes, e-mail addresses, web addresses,
 * paths — and values the app matches against (`dataStrings`).
 */
function sampleTexts(bundle: Obj, textPointers: Set<string>): TemplateText[] {
  const out: TemplateText[] = [];
  const schemas = new Map<unknown, Obj>();
  for (const rs of list(bundle['recordSchemas'])) {
    if (isObj(rs)) schemas.set(rs['collection'], rs);
  }
  let corpus: { exact: Set<string>; all: string } | null = null;
  const matched = (s: string): boolean => {
    corpus ??= dataStrings(bundle, textPointers);
    return corpus.exact.has(s) || corpus.all.includes(`'${s}'`) || corpus.all.includes(`"${s}"`);
  };
  list(bundle['sampleRecords']).forEach((set, i) => {
    if (!isObj(set)) return;
    const rs = schemas.get(set['collection']);
    if (!rs) return;
    const free = new Set(
      list(rs['fields'])
        .filter(
          (f): f is Obj =>
            isObj(f) &&
            f['type'] === 'text' &&
            !f['unique'] &&
            !f['auto'] &&
            f['name'] !== rs['keyField'] &&
            f['name'] !== set['keyField']
        )
        .map((f) => f['name'])
    );
    list(set['rows']).forEach((row, r) => {
      if (!isObj(row)) return;
      for (const [k, v] of Object.entries(row)) {
        if (!free.has(k)) continue;
        if (isI18n(v) || (isProse(v) && !matched(v)))
          out.push({
            pointer: `/sampleRecords/${i}/rows/${r}/${esc(k)}`,
            value: v,
            kind: 'sample',
          });
      }
    });
  });
  return out;
}

/** Every translatable text of a template — page texts, data model, sample values. */
export function templateTexts(bundle: object): TemplateText[] {
  const b = bundle as Obj;
  const page: TemplateText[] = visibleTexts(b).map(([pointer, value]) => ({
    pointer,
    value,
    kind: 'page',
  }));
  const model = modelTexts(b);
  const textPointers = new Set([...page, ...model].map((t) => t.pointer));
  return [...page, ...model, ...sampleTexts(b, textPointers)];
}

/**
 * The template with its translation: each overlay entry turns the German string at its pointer into
 * `{ "$i18n": { "de", "en" } }`. Refused (and left as it is) when the German at the pointer is no
 * longer the one translated (`stale`), the text is already bilingual, the pointer names no translatable
 * text, the English is missing, or a token got lost. The input stays unchanged.
 */
export function applyTemplateOverlay<T extends object>(
  bundle: T,
  overlay: TemplateOverlay
): { bundle: T; refused: OverlayRefusal[] } {
  const texts = new Set(templateTexts(bundle).map((t) => t.pointer));
  const out = JSON.parse(JSON.stringify(bundle)) as T;
  const refused: OverlayRefusal[] = [];
  for (const [pointer, entry] of Object.entries(overlay)) {
    const current = readPointer(bundle, pointer);
    const reason: OverlayRefusalReason | null = isI18n(current)
      ? 'bilingual'
      : current !== entry.de
        ? 'stale'
        : !texts.has(pointer)
          ? 'not-a-text'
          : typeof entry.en !== 'string' || !entry.en.trim()
            ? 'no-english'
            : textTokens(entry.de).join() !== textTokens(entry.en).join()
              ? 'tokens'
              : null;
    if (reason) refused.push({ pointer, reason });
    else writePointer(out, pointer, { $i18n: { de: entry.de, en: entry.en } });
  }
  return { bundle: out, refused };
}

interface TemplateData {
  recordSchemas?: unknown;
  sampleRecords?: unknown;
  translations?: ContentTranslations | undefined;
}

/** Whether the template says anything in a second language that the app will carry in one only. */
export function hasTemplateDataTranslations(bundle: TemplateData): boolean {
  const find = (node: unknown): boolean =>
    isI18n(node) ||
    (Array.isArray(node) ? node.some(find) : isObj(node) && Object.values(node).some(find));
  return (
    bundle.translations !== undefined || find(bundle.recordSchemas) || find(bundle.sampleRecords)
  );
}

/**
 * Data model, sample rows and content (`translations`, ADR 0640) in one language — on instantiation the
 * language of the person who creates the app: they become the app's own. The pages keep their `$i18n`
 * (mixed teams read their language). A language the template does not carry gets `defaultLocale` (the
 * server passes the instance default, as `loadPage` does). The result is a plain app: without
 * `translations`.
 */
export function localizeTemplateData<T extends TemplateData>(
  bundle: T,
  locale: string,
  defaultLocale: string = DEFAULT_LOCALE
): T {
  const { translations, ...template } = bundle;
  const table = translations && contentTable(translations, locale, defaultLocale);
  // Content first: it needs the names of the model as they are, and leaves `$i18n` nodes alone.
  const app: TemplateData = table ? translateContent(template, table) : template;
  const flat = (v: unknown) => localizeDeep(v, locale, defaultLocale);
  return {
    ...app,
    ...(app.recordSchemas !== undefined ? { recordSchemas: flat(app.recordSchemas) } : {}),
    ...(app.sampleRecords !== undefined ? { sampleRecords: flat(app.sampleRecords) } : {}),
  } as T;
}
