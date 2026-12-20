import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { HelpSpec } from './render.js';

/**
 * The builder help in two languages (Mehrsprachigkeit AP6, ADR 0060) — one place for the generator
 * `db/generate-help-docs.ts`, the translators' tool `db/help-texte.ts` and the guard
 * `help-zweisprachig.test.ts`.
 *
 * The specs in `db/help-content/*.ts` stay German. The translation lies next to them as an
 * **overlay** per spec module, `i18n/<module>.json` =
 * `{ "<category>/<type>/<json pointer into the spec>": { "de": "…", "en": "…" } }` — the same shape
 * and the same staleness rule as the template overlays (AP5d): an entry is applied only while its
 * `de` is still exactly the text of the spec. A topic gets an English file only when every text of
 * its spec has a current entry; otherwise readers get the German one (the API falls back).
 */

/** Translation of one spec module: overlay key → the German it was made from and the English. */
export type HelpOverlay = Record<string, { de: string; en: string }>;

export type HelpOverlayRefusalReason = 'stale' | 'not-a-text' | 'no-english' | 'tokens';

/** An overlay entry that was not applied, and why. */
export interface HelpOverlayRefusal {
  key: string;
  reason: HelpOverlayRefusalReason;
}

/** A translatable text of a spec: overlay key, JSON pointer into the spec, current German. */
export interface HelpText {
  key: string;
  pointer: string;
  value: string;
}

/** The spec modules and the help category each one fills (file name of the overlay = module). */
export const HELP_MODULES = {
  elements: 'element',
  actions: 'action_step',
  reports: 'report_block',
  workflows: 'workflow_step',
  design: 'design',
  branche: 'branche',
  anleitung: 'anleitung',
} as const;
export type HelpModule = keyof typeof HELP_MODULES;

export const OVERLAY_DIR = join(import.meta.dirname, 'i18n');

export function overlayPath(module: HelpModule): string {
  return join(OVERLAY_DIR, `${module}.json`);
}

/** The overlay of a module; a missing file is an empty overlay. */
export function readHelpOverlay(module: HelpModule): HelpOverlay {
  const path = overlayPath(module);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as HelpOverlay) : {};
}

export function writeHelpOverlay(module: HelpModule, overlay: HelpOverlay): void {
  writeFileSync(overlayPath(module), JSON.stringify(overlay, null, 2) + '\n', 'utf8');
}

/**
 * Every German text of a spec, in the order of the rendered document. Keys and defaults of
 * parameters are code, not text; `params[i].type` counts (`Objekt`, `Liste von …`).
 */
export function specTexts(category: string, typeKey: string, spec: HelpSpec): HelpText[] {
  const out: HelpText[] = [];
  const push = (pointer: string, value: string | undefined) => {
    if (typeof value === 'string' && value !== '') {
      out.push({ key: `${category}/${typeKey}${pointer}`, pointer, value });
    }
  };
  push('/label', spec.label);
  push('/summary', spec.summary);
  push('/overview', spec.overview);
  spec.constraints?.forEach((c, i) => push(`/constraints/${i}`, c));
  spec.params?.forEach((p, i) => {
    push(`/params/${i}/label`, p.label);
    push(`/params/${i}/type`, p.type);
    push(`/params/${i}/desc`, p.desc);
  });
  push('/paramsNote', spec.paramsNote);
  spec.sections?.forEach((sec, i) => {
    push(`/sections/${i}/title`, sec.title);
    push(`/sections/${i}/body`, sec.body);
  });
  spec.examples.forEach((e, i) => {
    push(`/examples/${i}/title`, e.title);
    push(`/examples/${i}/body`, e.body);
  });
  spec.tips?.forEach((t, i) => push(`/tips/${i}`, t));
  spec.details?.forEach((d, i) => {
    push(`/details/${i}/title`, d.title);
    push(`/details/${i}/body`, d.body);
  });
  spec.related?.forEach((r, i) => push(`/related/${i}`, r));
  push('/relatedTitle', spec.relatedTitle);
  return out;
}

/**
 * What a translation must keep unchanged: the tokens (`${…}`, `{{…}}`), the inline code spans outside
 * code blocks (keys, values, identifiers) and the number of code fences. Sorted, so a translation may
 * reorder a sentence.
 */
export function helpTokenSignature(text: string): {
  tokens: string[];
  codeSpans: string[];
  fences: number;
} {
  const tokens = [...text.matchAll(/\$\{[^}]*\}|\{\{[^}]*\}\}/g)].map((m) => m[0]).sort();
  const prose = text.replace(/```[\s\S]*?```/g, ' ');
  const codeSpans = [...prose.matchAll(/`[^`\n]+`/g)].map((m) => m[0]).sort();
  const fences = (text.match(/```/g) ?? []).length;
  return { tokens, codeSpans, fences };
}

function sameSignature(a: string, b: string): boolean {
  return JSON.stringify(helpTokenSignature(a)) === JSON.stringify(helpTokenSignature(b));
}

function setAt(root: unknown, pointer: string, value: string): void {
  const keys = pointer.split('/').slice(1);
  const last = keys.pop();
  let node = root as Record<string, unknown>;
  for (const k of keys) node = node[k] as Record<string, unknown>;
  if (last !== undefined) node[last] = value;
}

export interface AppliedHelpOverlay {
  /** The English spec — `null` while a text has no current entry. */
  spec: HelpSpec | null;
  /** Keys of the texts without an applied entry. */
  missing: string[];
  refused: HelpOverlayRefusal[];
}

/**
 * The overlay laid over one spec. Considers only the entries of this topic; refuses an entry whose
 * German no longer matches the spec (`stale`), that points at no text (`not-a-text`), whose English is
 * empty (`no-english`) or that lost or changed a token, code span or code fence (`tokens`).
 */
export function applyHelpOverlay(
  category: string,
  typeKey: string,
  spec: HelpSpec,
  overlay: HelpOverlay
): AppliedHelpOverlay {
  const prefix = `${category}/${typeKey}/`;
  const texts = specTexts(category, typeKey, spec);
  const byKey = new Map(texts.map((t) => [t.key, t]));
  const en = structuredClone(spec);
  const applied = new Set<string>();
  const refused: HelpOverlayRefusal[] = [];
  for (const [key, entry] of Object.entries(overlay)) {
    if (!key.startsWith(prefix)) continue;
    const text = byKey.get(key);
    const reason: HelpOverlayRefusalReason | null = !text
      ? 'not-a-text'
      : entry.de !== text.value
        ? 'stale'
        : typeof entry.en !== 'string' || !entry.en.trim()
          ? 'no-english'
          : !sameSignature(entry.de, entry.en)
            ? 'tokens'
            : null;
    if (reason || !text) {
      refused.push({ key, reason: reason ?? 'not-a-text' });
      continue;
    }
    setAt(en, text.pointer, entry.en);
    applied.add(key);
  }
  const missing = texts.filter((t) => !applied.has(t.key)).map((t) => t.key);
  return { spec: missing.length === 0 ? en : null, missing, refused };
}
