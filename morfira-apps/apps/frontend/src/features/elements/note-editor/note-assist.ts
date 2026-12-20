/**
 * AI help in the note editor (Knowledge expansion M6, ADR 0343) — pure, testable.
 *
 * What is worked on is decided by the selection: if something is selected, only that; otherwise the whole
 * text **without** the YAML header (the properties are data, not running text — a model that
 * “smooths” them destroys them). What comes back replaces exactly this range, and only when the
 * human says “Übernehmen” (accept) in the comparison.
 */

import { currentFormatLocale } from '../../../lib/format-locale.js';

export const NOTE_ASSIST_MODES = ['smooth', 'structure', 'shorten', 'steps', 'gaps'] as const;
/** Since ADR 0520: actions that reshape, translate, continue writing or follow a request. */
export const NOTE_ASSIST_MORE = ['prose', 'table'] as const;
export const NOTE_ASSIST_LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'tr'] as const;
export type NoteAssistMode =
  | (typeof NOTE_ASSIST_MODES)[number]
  | (typeof NOTE_ASSIST_MORE)[number]
  | 'translate'
  | 'continue'
  | 'custom';

/** This much text before the caret is what “Weiterschreiben” (continue writing) gets as a run-up. */
export const CONTINUE_CONTEXT = 6000;

/** The range an action works on. */
export interface AssistTarget {
  from: number;
  to: number;
  text: string;
  /** Only the selection, not the whole note. */
  selection: boolean;
}

const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** Determine the range: selection, otherwise the text after the YAML header (pure). */
export function assistTarget(doc: string, from: number, to: number): AssistTarget | null {
  if (to > from && doc.slice(from, to).trim()) {
    return { from, to, text: doc.slice(from, to), selection: true };
  }
  const head = FRONTMATTER.exec(doc)?.[0].length ?? 0;
  const text = doc.slice(head);
  return text.trim() ? { from: head, to: doc.length, text, selection: false } : null;
}

/**
 * “Weiterschreiben”: the target is the caret (nothing is replaced), what is sent is the text
 * before it as a run-up — without the YAML header and at most `CONTINUE_CONTEXT` characters (pure).
 */
export function continueTarget(
  doc: string,
  cursor: number
): { target: AssistTarget; context: string } | null {
  const head = FRONTMATTER.exec(doc)?.[0].length ?? 0;
  const at = Math.max(head, Math.min(cursor, doc.length));
  const context = doc.slice(Math.max(head, at - CONTINUE_CONTEXT), at);
  if (!context.trim()) return null;
  return { target: { from: at, to: at, text: '', selection: true }, context };
}

/** The continuation with the spacing the spot needs: a space within a sentence, otherwise nothing (pure). */
export function continuationInsert(context: string, result: string): string {
  const text = result.trim();
  if (!text) return '';
  if (/\n\s*$/.test(context) || context === '') return `${text}\n`;
  // If the continuation begins with a block (list, heading), it belongs on a new line.
  if (/^(#{1,6} |[-*+] |\d+[.)] |\|)/.test(text)) return `\n${text}`;
  return /\s$/.test(context) ? text : ` ${text}`;
}

/** The questions from the answer to “Was fehlt?” — one per line, without bullet characters (pure). */
export function parseQuestionList(questions: string): string[] {
  return questions
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').trim())
    .filter(Boolean);
}

/** What “Was fehlt?” offers: the questions as a section with open tasks at the end (pure). */
export function openQuestionsSection(questions: string): string {
  const items = parseQuestionList(questions).map((q) => `- [ ] ${q}`);
  return items.length ? `\n\n## Offene Fragen\n\n${items.join('\n')}\n` : '';
}

/**
 * “Vervollständigen” (Knowledge expansion M8b, ADR 0351): the proposed text — the note as it
 * is, and below it each answered question with the answer in the person's words. Appended,
 * never woven in: what the model wrote is only the question; where the answer belongs is decided
 * in the proposal (M1) by the person responsible. Unanswered questions are dropped (pure).
 */
export function completedBody(
  doc: string,
  answers: ReadonlyArray<{ question: string; answer: string }>,
  date: Date
): string {
  const beantwortet = answers.filter((a) => a.answer.trim());
  if (beantwortet.length === 0) return doc;
  const tag = date.toLocaleDateString(currentFormatLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const teile = beantwortet.map((a) => `**${a.question.trim()}**\n${a.answer.trim()}`);
  return `${doc.replace(/\s*$/, '')}\n\n## Nachgefragt (${tag})\n\n${teile.join('\n\n')}\n`;
}

/**
 * The text of the range after accepting (pure). For “Was fehlt?” the range stays, and the
 * questions come after it; otherwise the result replaces the range. A range that ended with a
 * line break does so afterwards too — otherwise the next paragraph would stick to it.
 */
export function assistReplacement(mode: NoteAssistMode, target: AssistTarget, result: string) {
  if (mode === 'gaps') return target.text.replace(/\s*$/, '') + openQuestionsSection(result);
  if (mode === 'continue') return result;
  const trailing = /\n\s*$/.test(target.text) && !result.endsWith('\n') ? '\n' : '';
  return result + trailing;
}
