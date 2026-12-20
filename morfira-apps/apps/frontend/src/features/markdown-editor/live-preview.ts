import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension, Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  StateEffect,
  StateField,
  ViewPlugin,
  WidgetType,
  hoverTooltip,
  type DecorationSet,
  type ViewUpdate,
} from '@uiw/react-codemirror';

import { copyToClipboard } from '../../lib/clipboard.js';
import { isoDate } from './format-commands.js';
import { quoteRanges } from './comment-anchor.js';
import { mentionLink, unlinkedMentions } from './mention-suggest.js';
import { DUE, PERSON, dueState } from './task-meta.js';

/**
 * Live preview in the Markdown editor (ADR
 * 0381 — extended with the notebook editor, ADR 0520).
 *
 * Writing continues in Markdown — the text stays **character-exact** as it is. Only the view
 * changes: outside the line with the cursor the Markdown characters disappear, headings are
 * large, bold is bold, lists carry bullets and levels, tasks a checkmark to click, `[[links]]`
 * are links, code blocks and callout boxes look like such. If the cursor is in a line, it shows
 * its characters again — so every spot stays editable. A WYSIWYG editor would have reshaped the
 * text on saving and thereby disturbed versions, line matching of the suggestions and section
 * links (decision E2).
 *
 * This file carries everything that happens **within** a line. What replaces whole lines
 * (tables, images, the properties header) is in `live-blocks.ts` — CodeMirror demands a state
 * field for that instead of a view plugin.
 */

export interface LinkPreview {
  title: string;
  excerpt: string;
}

/** Labels that the display itself shows — the caller supplies them translated. */
export interface LiveLabels {
  copyCode?: string;
  copied?: string;
  code?: string;
  missingLink?: string;
  /** Button of the card on an unlinked mention (`{{title}}` is replaced). */
  linkMention?: string;
  /** Default title of a callout box per kind (`info`, `warning` …). */
  callout?: Partial<Record<CalloutTone, string>>;
}

export interface LivePreviewOptions {
  /** Title of the page: a first heading that merely repeats it is collapsed outside the cursor. */
  titleHeading?: string;
  /** A click on a `[[link]]` (outside the cursor line) opens it — including `#Section`. */
  onOpenLink?: (title: string, section?: string) => void;
  /**
   * Reading view: no cursor line, nothing shows its characters; links open with a single click.
   * The same display as when writing — there is no second chain that could look different.
   */
  reading?: boolean;
  /** Whether the target page exists — a link into nothing appears dashed. Without it: all exist. */
  linkExists?: (title: string) => boolean;
  /** Start of the target page for the preview card on hover. */
  previewLink?: (title: string) => Promise<LinkPreview | null>;
  /** Checkmarks can also be set in the reading view (whoever may write, checks off). */
  canToggleTasks?: boolean;
  /**
   * Titles of the other pages: if one stands unlinked in the text, the editor offers to link it.
   * Without it (and in the reading view) there are no suggestions.
   */
  mentionTitles?: () => readonly string[];
  /** Quotes of open comments — their places in the text are stored (ADR 0521). */
  commentQuotes?: () => readonly string[];
  /** A click on a commented spot (outside the cursor line or in the reading view). */
  onOpenComment?: (quote: string) => void;
  labels?: LiveLabels;
}

export type CalloutTone =
  | 'info'
  | 'tip'
  | 'success'
  | 'question'
  | 'warning'
  | 'danger'
  | 'example'
  | 'quote';

/** What is displayed at a spot — pure, so that the rules are testable without a browser. */
export type Deko =
  | { kind: 'hide'; from: number; to: number }
  | {
      kind: 'mark';
      from: number;
      to: number;
      cls: string;
      /** Target of a link (`data-wikilink`). */
      title?: string;
      section?: string;
      /** Quote of the comment at this spot (`data-comment`). */
      comment?: string;
      /** Address of an ordinary link (`data-href`). */
      href?: string;
    }
  | { kind: 'line'; at: number; cls: string }
  | { kind: 'bullet'; from: number; to: number }
  | { kind: 'ordinal'; from: number; to: number; text: string }
  | { kind: 'task'; from: number; to: number; checked: boolean }
  | { kind: 'callout'; from: number; to: number; tone: CalloutTone; label: string }
  | { kind: 'codehead'; from: number; to: number; lang: string };

export const WIKILINK = /\[\[([^\]\n|#]*)(#[^\]\n|]*)?(?:\|([^\]\n]+))?\]\]/g;
const FRONTMATTER = /^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/;
/** `#tag` in the text — the same rule as Core's `_INLINE_TAG` (ADR-076). */
const TAG = /(^|\s)#([\p{L}\p{N}_/-]+)/gu;
const HEX_COLOR = /^(?:(?:[0-9a-f]{3}){1,2}|[0-9a-f]{8})$/i;
const CALLOUT = /^(\s*>\s*)\[!([\p{L}-]+)\][+-]?[ \t]*(.*)$/u;
const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

const TONES: Record<string, CalloutTone> = {
  note: 'info',
  hinweis: 'info',
  info: 'info',
  abstract: 'info',
  summary: 'info',
  zusammenfassung: 'info',
  todo: 'info',
  tip: 'tip',
  tipp: 'tip',
  hint: 'tip',
  important: 'tip',
  wichtig: 'tip',
  success: 'success',
  check: 'success',
  done: 'success',
  erledigt: 'success',
  question: 'question',
  frage: 'question',
  help: 'question',
  faq: 'question',
  warning: 'warning',
  warnung: 'warning',
  caution: 'warning',
  attention: 'warning',
  achtung: 'warning',
  danger: 'danger',
  gefahr: 'danger',
  error: 'danger',
  fehler: 'danger',
  failure: 'danger',
  bug: 'danger',
  example: 'example',
  beispiel: 'example',
  quote: 'quote',
  zitat: 'quote',
  cite: 'quote',
};

/** The kind of a callout box from its keyword — unknown ones are an ordinary callout. */
export function calloutTone(kind: string): CalloutTone {
  return TONES[kind.toLowerCase()] ?? 'info';
}

const TONE_ICON: Record<CalloutTone, string> = {
  info: 'ℹ',
  tip: '💡',
  success: '✔',
  question: '?',
  warning: '⚠',
  danger: '⛔',
  example: '▤',
  quote: '❝',
};

/** Line numbers in which a selection lies — there the characters stay visible. */
function aktiveZeilen(state: EditorState): Set<number> {
  const zeilen = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) zeilen.add(n);
  }
  return zeilen;
}

/**
 * The display for the visible ranges `ranges` (pure). Needs a parsed Markdown tree with GFM
 * (`markdownLanguage`) for tasks and strikethrough.
 */
export function liveDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  opts: LivePreviewOptions = {}
): Deko[] {
  const out: Deko[] = [];
  const doc = state.doc;
  const aktiv = opts.reading ? new Set<number>() : aktiveZeilen(state);
  const inaktiv = (pos: number) => !aktiv.has(doc.lineAt(pos).number);
  const zeilenKlassen = new Map<number, Set<string>>();
  const zeile = (pos: number, cls: string) => {
    const at = doc.lineAt(pos).from;
    const set = zeilenKlassen.get(at) ?? new Set<string>();
    set.add(cls);
    zeilenKlassen.set(at, set);
  };
  const jedeZeile = (from: number, to: number, cls: string) => {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++)
      zeile(doc.line(n).from, cls);
  };
  /** Hide, including following spaces (after `#`, `>`). */
  const verbergeMitLeer = (from: number, to: number) => {
    let ende = to;
    while (ende < doc.length && doc.sliceString(ende, ende + 1) === ' ') ende++;
    out.push({ kind: 'hide', from, to: ende });
  };

  // YAML header: technical details, muted — not hidden, it is content (views, anchors).
  const kopf = FRONTMATTER.exec(doc.sliceString(0, Math.min(doc.length, 20_000)));
  const kopfEnde = kopf ? kopf[0].length : 0;
  if (kopf) jedeZeile(0, Math.max(0, kopfEnde - 1), 'cm-lp-meta');

  // The first heading that only repeats the title — that is already above the page.
  if (opts.titleHeading) {
    const erste = doc.lineAt(Math.min(kopfEnde, doc.length));
    const m = /^#\s+(.+?)\s*$/.exec(erste.text);
    if (m && m[1] === opts.titleHeading.trim() && inaktiv(erste.from) && erste.length > 0) {
      out.push({ kind: 'hide', from: erste.from, to: erste.to });
      zeile(erste.from, 'cm-lp-collapsed');
    }
  }

  const baum = syntaxTree(state);
  const heute = isoDate(new Date());
  const andereSeiten = opts.reading ? undefined : opts.mentionTitles?.();
  for (const { from, to } of ranges) {
    // `[[links]]` first: the inner `[Title]` is interpreted by the GFM parser as a link of its own —
    // without these ranges it would be marked and hidden twice.
    const verweise: { from: number; to: number }[] = [];
    const sichtbar = doc.sliceString(from, to);
    for (const m of sichtbar.matchAll(WIKILINK)) {
      if (!(m[1] ?? '').trim() && !(m[2] ?? '').slice(1).trim()) continue;
      const start = from + (m.index ?? 0);
      verweise.push({ from: start, to: start + m[0].length });
    }
    const imVerweis = (a: number, b: number) => verweise.some((v) => a >= v.from && b <= v.to);
    // Ranges in which `#word` is not a tag (code, links, addresses).
    const gesperrt: { from: number; to: number }[] = [...verweise];
    baum.iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const eltern = node.node.parent?.name ?? '';
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) {
          zeile(node.from, `cm-lp-h${h[1]}`);
          return;
        }
        switch (name) {
          case 'HeaderMark':
            if (/^ATXHeading/.test(eltern) && inaktiv(node.from))
              verbergeMitLeer(node.from, node.to);
            return;
          case 'Emphasis':
            out.push({ kind: 'mark', from: node.from, to: node.to, cls: 'cm-lp-em' });
            return;
          case 'StrongEmphasis':
            out.push({ kind: 'mark', from: node.from, to: node.to, cls: 'cm-lp-strong' });
            return;
          case 'Strikethrough':
            out.push({ kind: 'mark', from: node.from, to: node.to, cls: 'cm-lp-strike' });
            return;
          case 'InlineCode':
            gesperrt.push({ from: node.from, to: node.to });
            out.push({ kind: 'mark', from: node.from, to: node.to, cls: 'cm-lp-code' });
            return;
          case 'EmphasisMark':
          case 'StrikethroughMark':
            if (inaktiv(node.from)) out.push({ kind: 'hide', from: node.from, to: node.to });
            return;
          case 'CodeMark':
            if (eltern === 'InlineCode' && inaktiv(node.from)) {
              out.push({ kind: 'hide', from: node.from, to: node.to });
            }
            return;
          case 'Escape':
            // `\*` — the backslash only escapes; outside the cursor line the character stands alone.
            if (inaktiv(node.from)) out.push({ kind: 'hide', from: node.from, to: node.from + 1 });
            return;
          case 'Image':
            gesperrt.push({ from: node.from, to: node.to });
            out.push({ kind: 'mark', from: node.from, to: node.to, cls: 'cm-lp-embed' });
            return false;
          case 'Link': {
            if (imVerweis(node.from, node.to)) return false;
            gesperrt.push({ from: node.from, to: node.to });
            const url = node.node.getChild('URL');
            const href = url ? doc.sliceString(url.from, url.to) : '';
            out.push({
              kind: 'mark',
              from: node.from,
              to: node.to,
              cls: 'cm-lp-link',
              ...(SAFE_HREF.test(href) ? { href } : {}),
            });
            return;
          }
          case 'URL':
            if (eltern !== 'Link' && eltern !== 'Image' && !imVerweis(node.from, node.to)) {
              // A bare address in the text is itself the link.
              const href = doc.sliceString(node.from, node.to);
              gesperrt.push({ from: node.from, to: node.to });
              if (SAFE_HREF.test(href))
                out.push({ kind: 'mark', from: node.from, to: node.to, cls: 'cm-lp-link', href });
              return;
            }
            if (eltern === 'Link' && inaktiv(node.from) && !imVerweis(node.from, node.to)) {
              out.push({ kind: 'hide', from: node.from, to: node.to });
            }
            return;
          case 'LinkMark':
          case 'LinkTitle':
            if (eltern === 'Link' && inaktiv(node.from) && !imVerweis(node.from, node.to)) {
              out.push({ kind: 'hide', from: node.from, to: node.to });
            }
            return;
          case 'ListItem': {
            // Level from the nesting, not from the spaces: the indentation becomes a line class,
            // so that wrapped lines continue under the text instead of at the edge.
            let tiefe = 0;
            for (let p = node.node.parent; p; p = p.parent) {
              if (p.name === 'BulletList' || p.name === 'OrderedList') tiefe += 1;
            }
            const z = doc.lineAt(node.from);
            zeile(z.from, 'cm-lp-li');
            zeile(z.from, `cm-lp-li-${Math.min(Math.max(tiefe, 1), 8)}`);
            if (node.from > z.from && /^\s+$/.test(doc.sliceString(z.from, node.from))) {
              out.push({ kind: 'hide', from: z.from, to: node.from });
            }
            return;
          }
          case 'ListMark': {
            const liste = node.node.parent?.parent?.name;
            const aufgabe = node.node.nextSibling?.name === 'Task';
            if (aufgabe) {
              if (inaktiv(node.from)) verbergeMitLeer(node.from, node.to);
              return;
            }
            // The space after the character belongs to the marker: it is as wide as the indent,
            // and the text begins exactly where wrapped lines continue.
            const bis = doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            if (liste === 'BulletList') {
              if (inaktiv(node.from)) out.push({ kind: 'bullet', from: node.from, to: bis });
              else out.push({ kind: 'mark', from: node.from, to: bis, cls: 'cm-lp-marker' });
              return;
            }
            if (liste === 'OrderedList') {
              // Markdown counts on from the first number, whatever follows — the display does
              // the same, the text stays as it is.
              const punkt = node.node.parent;
              const erste = punkt?.parent?.getChild('ListItem')?.getChild('ListMark');
              const start = erste ? parseInt(doc.sliceString(erste.from, erste.to), 10) || 1 : 1;
              let index = 0;
              for (let c = punkt?.parent?.firstChild; c && c.from < node.from; c = c.nextSibling) {
                if (c.name === 'ListItem') index += 1;
              }
              const roh = doc.sliceString(node.from, node.to);
              const soll = `${start + index}${roh.replace(/^\d+/, '') || '.'}`;
              if (inaktiv(node.from) && soll !== roh) {
                out.push({ kind: 'ordinal', from: node.from, to: bis, text: soll });
              } else {
                out.push({ kind: 'mark', from: node.from, to: bis, cls: 'cm-lp-marker' });
              }
            }
            return;
          }
          case 'TaskMarker':
            if (inaktiv(node.from)) {
              const text = doc.sliceString(node.from, node.to);
              out.push({ kind: 'task', from: node.from, to: node.to, checked: /x/i.test(text) });
            }
            return;
          case 'Task': {
            const erledigt = /^\[[xX]\]/.test(doc.sliceString(node.from, node.from + 3));
            if (erledigt) {
              out.push({ kind: 'mark', from: node.from + 3, to: node.to, cls: 'cm-lp-done' });
            }
            // Due date and person are in the line (`📅 2026-12-01 @anna`) — as marks, an open
            // appointment in the past stands out.
            const zeilenEnde = Math.min(node.to, doc.lineAt(node.from).to);
            const text = doc.sliceString(node.from, zeilenEnde);
            const termin = DUE.exec(text);
            if (termin) {
              const stand = erledigt ? 'later' : dueState(termin[1] ?? '', heute);
              out.push({
                kind: 'mark',
                from: node.from + termin.index,
                to: node.from + termin.index + termin[0].length,
                cls: `cm-lp-due cm-lp-due-${stand}`,
              });
            }
            const person = PERSON.exec(text);
            if (person) {
              const von = node.from + person.index + (person[1] ?? '').length;
              out.push({
                kind: 'mark',
                from: von,
                to: von + 1 + (person[2] ?? '').length,
                cls: 'cm-lp-person',
              });
            }
            return;
          }
          case 'Blockquote': {
            const erste = doc.lineAt(node.from);
            const kasten = eltern === 'Document' ? CALLOUT.exec(erste.text) : null;
            if (!kasten) {
              jedeZeile(node.from, node.to, 'cm-lp-quote');
              return;
            }
            const tone = calloutTone(kasten[2] ?? '');
            jedeZeile(node.from, node.to, 'cm-lp-callout');
            jedeZeile(node.from, node.to, `cm-lp-callout-${tone}`);
            zeile(erste.from, 'cm-lp-callout-head');
            if (inaktiv(erste.from)) {
              const von = erste.from + (kasten[1] ?? '').length;
              const titel = (kasten[3] ?? '').trim();
              const bis = erste.to - (kasten[3] ?? '').length;
              out.push({
                kind: 'callout',
                from: von,
                to: bis,
                tone,
                // Without a title of its own the name of the kind is there.
                label: titel ? '' : (opts.labels?.callout?.[tone] ?? kasten[2] ?? ''),
              });
            }
            return;
          }
          case 'QuoteMark':
            if (inaktiv(node.from)) verbergeMitLeer(node.from, node.to);
            return;
          case 'HorizontalRule':
            if (node.from < kopfEnde) return;
            zeile(node.from, 'cm-lp-hr');
            if (inaktiv(node.from)) out.push({ kind: 'hide', from: node.from, to: node.to });
            return;
          case 'Table':
            // Raw only while the cursor is in it (otherwise it replaces the grid from
            // `live-blocks.ts`) — then in fixed character width so that the lines align.
            jedeZeile(node.from, node.to, 'cm-lp-tableraw');
            return;
          case 'FencedCode': {
            gesperrt.push({ from: node.from, to: node.to });
            jedeZeile(node.from, node.to, 'cm-lp-codeblock');
            const kopfZeile = doc.lineAt(node.from);
            const fussZeile = doc.lineAt(node.to);
            const marken = node.node.getChildren('CodeMark');
            const info = node.node.getChild('CodeInfo');
            zeile(kopfZeile.from, 'cm-lp-codehead');
            if (inaktiv(kopfZeile.from) && kopfZeile.to > node.from) {
              out.push({
                kind: 'codehead',
                from: node.from,
                to: kopfZeile.to,
                lang: info ? doc.sliceString(info.from, info.to).trim() : '',
              });
            }
            const zu = marken.length > 1 ? marken[marken.length - 1] : undefined;
            if (zu && fussZeile.number > kopfZeile.number && zu.from >= fussZeile.from) {
              zeile(fussZeile.from, 'cm-lp-codeend');
              if (inaktiv(fussZeile.from)) {
                out.push({ kind: 'hide', from: zu.from, to: zu.to });
                zeile(fussZeile.from, 'cm-lp-codeend-closed');
              }
            }
            return false; // do not interpret anything further in code
          }
          case 'CodeBlock':
            gesperrt.push({ from: node.from, to: node.to });
            jedeZeile(node.from, node.to, 'cm-lp-codeblock');
            return false;
          default:
            return;
        }
      },
    });

    // The Markdown parser does not know `[[links]]` — a separate pass over the visible text.
    for (const m of sichtbar.matchAll(WIKILINK)) {
      const start = from + (m.index ?? 0);
      const ende = start + m[0].length;
      if (start < kopfEnde) continue;
      const ziel = (m[1] ?? '').trim();
      const abschnitt = (m[2] ?? '').slice(1).replace(/^\^/, '').trim();
      if (!ziel && !abschnitt) continue;
      // `![[datei.png]]` is an embed, not a link: `live-blocks.ts` takes over the whole line;
      // in the middle of text it stays a file hint.
      if (start > 0 && doc.sliceString(start - 1, start) === '!') {
        out.push({ kind: 'mark', from: start - 1, to: ende, cls: 'cm-lp-embed' });
        continue;
      }
      const fehlt = ziel !== '' && opts.linkExists ? !opts.linkExists(ziel) : false;
      const cls = fehlt ? 'cm-lp-wikilink cm-lp-wikilink-missing' : 'cm-lp-wikilink';
      if (!inaktiv(start)) {
        // In the cursor line a click sets the cursor — hence no jump target.
        out.push({ kind: 'mark', from: start, to: ende, cls });
        continue;
      }
      // What stays visible is the alias, otherwise the title (including `#Section`).
      const sichtbarAb = m[3] !== undefined ? ende - 2 - m[3].length : start + 2;
      out.push({ kind: 'hide', from: start, to: sichtbarAb });
      out.push({
        kind: 'mark',
        from: sichtbarAb,
        to: ende - 2,
        cls,
        title: ziel,
        ...(abschnitt ? { section: abschnitt } : {}),
      });
      out.push({ kind: 'hide', from: ende - 2, to: ende });
    }

    // `#tag` — not in code, links and addresses, not in the YAML header.
    for (const m of sichtbar.matchAll(TAG)) {
      const wort = m[2] ?? '';
      const start = from + (m.index ?? 0) + (m[1] ?? '').length;
      const ende = start + 1 + wort.length;
      if (start < kopfEnde || HEX_COLOR.test(wort)) continue;
      if (gesperrt.some((g) => start < g.to && ende > g.from)) continue;
      out.push({ kind: 'mark', from: start, to: ende, cls: 'cm-lp-tag' });
    }

    // Unlinked mentions of other pages — line by line, never in code or in the YAML header.
    if (andereSeiten && andereSeiten.length > 0) {
      const erste = doc.lineAt(from).number;
      const letzte = doc.lineAt(to).number;
      for (let n = erste; n <= letzte; n++) {
        const z = doc.line(n);
        if (z.from < kopfEnde || z.length === 0) continue;
        for (const m of unlinkedMentions(z.text, andereSeiten, opts.titleHeading ?? '')) {
          const a = z.from + m.from;
          const b = z.from + m.to;
          if (gesperrt.some((g) => a < g.to && b > g.from)) continue;
          out.push({ kind: 'mark', from: a, to: b, cls: 'cm-lp-mention' });
        }
      }
    }
  }

  // Commented spots: the comment lies beside the text, here only the anchoring is.
  const zitate = opts.commentQuotes?.() ?? [];
  if (zitate.length > 0) {
    const text = doc.toString();
    for (const stelle of quoteRanges(text, zitate)) {
      if (!ranges.some((r) => stelle.from < r.to && stelle.to > r.from)) continue;
      out.push({
        kind: 'mark',
        from: stelle.from,
        to: stelle.to,
        cls: 'cm-lp-comment',
        comment: stelle.quote,
      });
    }
  }

  for (const [at, klassen] of zeilenKlassen) {
    for (const cls of klassen) out.push({ kind: 'line', at, cls });
  }
  return out;
}

class Punkt extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-lp-bullet';
    span.textContent = '•';
    return span;
  }
}

class Nummer extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override eq(other: Nummer) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-lp-marker';
    span.textContent = this.text;
    return span;
  }
}

class Haekchen extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly pos: number,
    readonly immer: boolean
  ) {
    super();
  }
  override eq(other: Haekchen) {
    return other.checked === this.checked && other.pos === this.pos && other.immer === this.immer;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-lp-task';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Erledigt' : 'Offen');
    box.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (!this.immer && !view.state.facet(EditorView.editable)) return;
      // `[ ]` ↔ `[x]` — a change of one character, otherwise the text stays as it is.
      view.dispatch({
        changes: { from: this.pos + 1, to: this.pos + 2, insert: this.checked ? ' ' : 'x' },
        userEvent: 'input',
      });
    });
    return box;
  }
  override ignoreEvent() {
    return false;
  }
}

class Kastenkopf extends WidgetType {
  constructor(
    readonly tone: CalloutTone,
    readonly label: string
  ) {
    super();
  }
  override eq(other: Kastenkopf) {
    return other.tone === this.tone && other.label === this.label;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-lp-callout-icon';
    span.textContent = this.label
      ? `${TONE_ICON[this.tone]} ${this.label}`
      : `${TONE_ICON[this.tone]} `;
    return span;
  }
}

class Codekopf extends WidgetType {
  constructor(
    readonly lang: string,
    readonly labels: LiveLabels
  ) {
    super();
  }
  override eq(other: Codekopf) {
    return other.lang === this.lang;
  }
  toDOM(view: EditorView) {
    const kopf = document.createElement('span');
    kopf.className = 'cm-lp-codebar';
    const name = document.createElement('span');
    name.className = 'cm-lp-codelang';
    name.textContent = this.lang || (this.labels.code ?? 'Code');
    const knopf = document.createElement('button');
    knopf.type = 'button';
    knopf.className = 'cm-lp-codecopy';
    const ruhe = this.labels.copyCode ?? 'Copy';
    knopf.textContent = ruhe;
    knopf.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // The content between the fences, read at the moment of the click.
      const pos = view.posAtDOM(kopf);
      let knoten = syntaxTree(view.state).resolveInner(pos, 1);
      while (knoten.name !== 'FencedCode' && knoten.parent) knoten = knoten.parent;
      if (knoten.name !== 'FencedCode') return;
      const text = knoten.getChild('CodeText');
      const code = text ? view.state.doc.sliceString(text.from, text.to) : '';
      void copyToClipboard(code).then((ok) => {
        if (!ok) return;
        knopf.textContent = this.labels.copied ?? '✓';
        setTimeout(() => {
          knopf.textContent = ruhe;
        }, 1500);
      });
    });
    kopf.append(name, knopf);
    return kopf;
  }
  override ignoreEvent() {
    return true;
  }
}

function alsDekorationen(dekos: Deko[], opts: LivePreviewOptions): DecorationSet {
  const alle: Range<Decoration>[] = [];
  // Replacements must not overlap — one that falls into an already replaced range (say a character
  // in the collapsed title line) is dropped, instead of letting CodeMirror throw.
  const ersetzt: { from: number; to: number }[] = [];
  const frei = (from: number, to: number) => {
    if (ersetzt.some((e) => from < e.to && to > e.from)) return false;
    ersetzt.push({ from, to });
    return true;
  };
  const sortiert = [...dekos].sort(
    (a, b) => (a.kind === 'line' ? a.at : a.from) - (b.kind === 'line' ? b.at : b.from)
  );
  const widgetFuer = (d: Deko): WidgetType | undefined => {
    switch (d.kind) {
      case 'bullet':
        return new Punkt();
      case 'ordinal':
        return new Nummer(d.text);
      case 'task':
        return new Haekchen(d.checked, d.from, opts.canToggleTasks === true);
      case 'callout':
        return new Kastenkopf(d.tone, d.label);
      case 'codehead':
        return new Codekopf(d.lang, opts.labels ?? {});
      default:
        return undefined;
    }
  };
  for (const d of sortiert) {
    if (d.kind === 'line') {
      alle.push(Decoration.line({ class: d.cls }).range(d.at));
    } else if (d.kind === 'mark') {
      if (d.from < d.to) {
        const attributes: Record<string, string> = {};
        if (d.title !== undefined) attributes['data-wikilink'] = d.title;
        if (d.section) attributes['data-section'] = d.section;
        if (d.href) attributes['data-href'] = d.href;
        if (d.comment) attributes['data-comment'] = d.comment;
        if (d.cls.includes('cm-lp-wikilink-missing') && opts.labels?.missingLink) {
          attributes['title'] = opts.labels.missingLink;
        }
        alle.push(
          Decoration.mark({
            class: d.cls,
            ...(Object.keys(attributes).length ? { attributes } : {}),
          }).range(d.from, d.to)
        );
      }
    } else if (d.from < d.to && frei(d.from, d.to)) {
      const widget = widgetFuer(d);
      alle.push(Decoration.replace(widget ? { widget } : {}).range(d.from, d.to));
    }
  }
  return Decoration.set(alle, true);
}

/** Hint ↗ on links to the web, as a CSS string — with U+FE0E (text, not emoji presentation). */
export const EXTERN_HINWEIS = '"\\2197\\FE0E"';

const EINZUG = 1.6;
const ebenen: Record<string, Record<string, string>> = {};
for (let n = 1; n <= 8; n++) {
  ebenen[`.cm-lp-li-${n}`] = {
    paddingLeft: `${(n * EINZUG).toFixed(1)}em !important`,
    textIndent: `-${EINZUG}em`,
  };
}

const ton = (name: CalloutTone, hell: string, dunkel: string) => ({
  [`&light .cm-lp-callout-${name}`]: { borderLeftColor: hell, backgroundColor: `${hell}14` },
  [`&dark .cm-lp-callout-${name}`]: { borderLeftColor: dunkel, backgroundColor: `${dunkel}1f` },
  [`&light .cm-lp-callout-${name} .cm-lp-callout-icon`]: { color: hell },
  [`&dark .cm-lp-callout-${name} .cm-lp-callout-icon`]: { color: dunkel },
});

const thema = EditorView.baseTheme({
  // CodeMirror sets the font on the scroll container (monospace) — override it there, otherwise
  // the content inherits it again.
  '&.cm-lp .cm-scroller': { fontFamily: 'inherit' },
  '&.cm-lp .cm-content': { fontSize: '0.95rem', lineHeight: '1.65' },
  // Reading-friendly line width: across the full area a line runs past 150 characters on wide
  // screens. Whoever needs the width (large tables) switches it on the notebook.
  '&.cm-lp-readable .cm-content': { maxWidth: '48rem', marginLeft: 'auto', marginRight: 'auto' },
  '&.cm-lp-reading .cm-cursor': { display: 'none !important' },
  // The default syntax style underlines headings — in the live preview they are large enough.
  '.cm-lp-h1, .cm-lp-h2, .cm-lp-h3, .cm-lp-h4, .cm-lp-h5, .cm-lp-h6, .cm-lp-h1 span, .cm-lp-h2 span, .cm-lp-h3 span, .cm-lp-h4 span, .cm-lp-h5 span, .cm-lp-h6 span':
    { textDecoration: 'none' },
  '&.cm-lp .cm-line': { padding: '0 2px' },
  '.cm-lp-h1': { fontSize: '1.6em', fontWeight: '700', lineHeight: '1.3', paddingTop: '0.4em' },
  '.cm-lp-h2': { fontSize: '1.35em', fontWeight: '700', lineHeight: '1.3', paddingTop: '0.35em' },
  '.cm-lp-h3': { fontSize: '1.15em', fontWeight: '600', paddingTop: '0.3em' },
  '.cm-lp-h4, .cm-lp-h5, .cm-lp-h6': { fontWeight: '600' },
  '.cm-lp-strong': { fontWeight: '700' },
  '.cm-lp-em': { fontStyle: 'italic' },
  '.cm-lp-strike': { textDecoration: 'line-through', opacity: '0.7' },
  '.cm-lp-done': { textDecoration: 'line-through', opacity: '0.6' },
  '.cm-lp-code': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.9em',
    backgroundColor: 'rgba(127,127,127,0.15)',
    borderRadius: '3px',
  },
  '.cm-lp-codeblock': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.88em',
    backgroundColor: 'rgba(127,127,127,0.08)',
    paddingLeft: '0.75em !important',
    paddingRight: '0.75em !important',
  },
  '.cm-lp-codehead': { borderRadius: '6px 6px 0 0', paddingTop: '0.25em' },
  '.cm-lp-codeend': { borderRadius: '0 0 6px 6px' },
  // The closed fence is only the lower edge of the box.
  '.cm-lp-codeend-closed': { lineHeight: '0.5', fontSize: '0.6em' },
  '.cm-lp-codebar': {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontFamily: 'inherit',
    fontSize: '0.85em',
    opacity: '0.75',
    userSelect: 'none',
  },
  '.cm-lp-codelang': { textTransform: 'uppercase', letterSpacing: '0.04em' },
  '.cm-lp-codecopy': {
    border: '0',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    padding: '0 0.4em',
    borderRadius: '4px',
    font: 'inherit',
  },
  '.cm-lp-codecopy:hover': { backgroundColor: 'rgba(127,127,127,0.25)' },
  '.cm-lp-tableraw': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.88em',
    whiteSpace: 'pre',
  },
  '.cm-lp-link, .cm-lp-wikilink': { textDecoration: 'underline', textUnderlineOffset: '2px' },
  '&light .cm-lp-link, &light .cm-lp-wikilink': { color: '#1d4ed8' },
  '&dark .cm-lp-link, &dark .cm-lp-wikilink': { color: '#93c5fd' },
  '.cm-lp-wikilink': { cursor: 'pointer' },
  '&.cm-lp-reading .cm-lp-link': { cursor: 'pointer' },
  // A link to the web opens a new window — in the installed app another app (ADR 0523).
  // U+FE0E demands the text presentation: without it Chrome on Linux falls back via the font list
  // to "Noto Color Emoji" and draws a colorful box instead of an arrow.
  '.cm-lp-link[data-href^="http"]::after': {
    content: EXTERN_HINWEIS,
    fontSize: '0.75em',
    marginLeft: '0.15em',
    opacity: '0.7',
    textDecoration: 'none',
    display: 'inline-block',
  },
  '.cm-lp-wikilink-missing': { textDecorationStyle: 'dashed', opacity: '0.75' },
  '.cm-lp-tag': {
    borderRadius: '999px',
    padding: '0 0.45em',
    fontSize: '0.9em',
    backgroundColor: 'rgba(127,127,127,0.18)',
  },
  '.cm-lp-due, .cm-lp-person': {
    borderRadius: '999px',
    padding: '0 0.45em',
    fontSize: '0.88em',
    backgroundColor: 'rgba(127,127,127,0.18)',
    textDecoration: 'none',
    display: 'inline-block',
    textIndent: '0',
  },
  '&light .cm-lp-due-overdue': { backgroundColor: '#fee2e2', color: '#b91c1c' },
  '&dark .cm-lp-due-overdue': { backgroundColor: 'rgba(248,113,113,0.25)', color: '#fca5a5' },
  '&light .cm-lp-due-today': { backgroundColor: '#fef3c7', color: '#92400e' },
  '&dark .cm-lp-due-today': { backgroundColor: 'rgba(251,191,36,0.25)', color: '#fcd34d' },
  '&light .cm-lp-comment': { backgroundColor: '#fef08a', borderBottom: '2px solid #eab308' },
  '&dark .cm-lp-comment': {
    backgroundColor: 'rgba(234,179,8,0.25)',
    borderBottom: '2px solid rgba(234,179,8,0.8)',
  },
  '.cm-lp-comment': { cursor: 'pointer' },
  '.cm-lp-mention': {
    textDecoration: 'underline dotted',
    textDecorationColor: 'rgba(127,127,127,0.7)',
    textUnderlineOffset: '3px',
  },
  '.cm-lp-card button': {
    border: '1px solid rgba(127,127,127,0.4)',
    background: 'transparent',
    color: 'inherit',
    borderRadius: '4px',
    padding: '0.1em 0.5em',
    cursor: 'pointer',
    font: 'inherit',
  },
  '.cm-lp-card button:hover': { backgroundColor: 'rgba(127,127,127,0.2)' },
  '.cm-lp-embed': { opacity: '0.7', fontSize: '0.9em' },
  '.cm-lp-quote': {
    borderLeft: '3px solid rgba(127,127,127,0.45)',
    paddingLeft: '0.75em !important',
    opacity: '0.85',
  },
  '.cm-lp-callout': {
    borderLeft: '3px solid rgba(127,127,127,0.6)',
    paddingLeft: '0.75em !important',
    paddingRight: '0.75em !important',
  },
  '.cm-lp-callout-head': { fontWeight: '600', paddingTop: '0.3em', borderTopRightRadius: '6px' },
  '.cm-lp-callout-icon': { userSelect: 'none' },
  ...ton('info', '#2563eb', '#60a5fa'),
  ...ton('tip', '#0d9488', '#2dd4bf'),
  ...ton('success', '#16a34a', '#4ade80'),
  ...ton('question', '#ca8a04', '#facc15'),
  ...ton('warning', '#d97706', '#fbbf24'),
  ...ton('danger', '#dc2626', '#f87171'),
  ...ton('example', '#7c3aed', '#a78bfa'),
  ...ton('quote', '#6b7280', '#9ca3af'),
  '.cm-lp-hr': { borderBottom: '1px solid rgba(127,127,127,0.45)' },
  '.cm-lp-meta': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.8em',
    opacity: '0.6',
  },
  '.cm-lp-collapsed': { height: '0', overflow: 'hidden', padding: '0 !important' },
  ...ebenen,
  '.cm-lp-bullet, .cm-lp-marker': {
    display: 'inline-block',
    minWidth: `${EINZUG}em`,
    textIndent: '0',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-lp-bullet': { fontWeight: '700' },
  '.cm-lp-marker': { opacity: '0.75' },
  '.cm-lp-task': {
    margin: '0 0.55em 0 0.1em',
    verticalAlign: 'middle',
    cursor: 'pointer',
    textIndent: '0',
  },
  // Fold arrows at the edge: unobtrusive until one hovers — a collapsed section stays visible.
  '&.cm-lp .cm-gutters': { backgroundColor: 'transparent', border: '0', color: 'inherit' },
  '&.cm-lp .cm-foldGutter .cm-gutterElement': { opacity: '0', cursor: 'pointer', padding: '0 2px' },
  '&.cm-lp .cm-gutters:hover .cm-gutterElement, &.cm-lp .cm-foldGutter .cm-gutterElement:has(.cm-lp-folded)':
    { opacity: '0.6' },
  '.cm-lp-card': {
    maxWidth: '22rem',
    padding: '0.5em 0.7em',
    fontSize: '0.85rem',
    lineHeight: '1.45',
  },
  '.cm-lp-card-title': { fontWeight: '600', marginBottom: '0.2em' },
  '.cm-lp-card-text': { opacity: '0.8', whiteSpace: 'pre-wrap' },
});

const neuZeichnen = StateEffect.define<null>();

/**
 * Recompute the display without text or selection having changed — when something that it shows
 * has changed outside the editor (comments, list of pages).
 */
export function refreshLivePreview(view: EditorView): void {
  view.dispatch({ effects: neuZeichnen.of(null) });
}

const blitz = StateEffect.define<number | null>();
const blitzFeld = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deko, tr) {
    let next = deko.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(blitz)) continue;
      next =
        e.value === null
          ? Decoration.none
          : Decoration.set([Decoration.line({ class: 'cm-lp-flash' }).range(e.value)]);
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const blitzThema = EditorView.baseTheme({
  '.cm-lp-flash': {
    backgroundColor: 'rgba(250, 204, 21, 0.3)',
    transition: 'background-color 0.6s',
  },
});

/** Makes jumps visible (`jumpToLine`) — in the live preview as in Markdown mode. */
export const jumpSupport: Extension = [blitzFeld, blitzThema];

/**
 * Jump to a line (from 0): scroll to the top edge and briefly highlight it. When writing, the
 * caret is there afterward — otherwise the next keystroke would scroll back.
 */
export function jumpToLine(view: EditorView, line: number): void {
  const doc = view.state.doc;
  const ziel = doc.line(Math.min(Math.max(1, line + 1), doc.lines));
  const schreibt = view.state.facet(EditorView.editable);
  view.dispatch({
    effects: [
      EditorView.scrollIntoView(ziel.from, { y: 'start', yMargin: 12 }),
      blitz.of(ziel.from),
    ],
    ...(schreibt ? { selection: { anchor: ziel.to } } : {}),
  });
  if (schreibt) view.focus();
  setTimeout(() => view.dispatch({ effects: blitz.of(null) }), 1800);
}

/** The link under a position: title, section and range — or `null`. */
export function wikilinkAt(
  text: string,
  offset: number
): { from: number; to: number; title: string; section: string } | null {
  for (const m of text.matchAll(WIKILINK)) {
    const from = m.index ?? 0;
    const to = from + m[0].length;
    if (offset < from || offset > to) continue;
    if (from > 0 && text[from - 1] === '!') return null;
    const title = (m[1] ?? '').trim();
    const section = (m[2] ?? '').slice(1).replace(/^\^/, '').trim();
    return title || section ? { from, to, title, section } : null;
  }
  return null;
}

/** The extension for CodeMirror — presupposes a Markdown mode with GFM. */
export function livePreview(opts: LivePreviewOptions = {}): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = alsDekorationen(
          liveDecorations(view.state, view.visibleRanges, opts),
          opts
        );
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.viewportChanged ||
          syntaxTree(u.startState) !== syntaxTree(u.state) ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(neuZeichnen)))
        ) {
          this.decorations = alsDekorationen(
            liveDecorations(u.state, u.view.visibleRanges, opts),
            opts
          );
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
  const klick = EditorView.domEventHandlers({
    mousedown: (event) => {
      const ziel = event.target as HTMLElement | null;
      const kommentar = ziel?.closest?.('[data-comment]')?.getAttribute('data-comment');
      if (kommentar && opts.onOpenComment && !ziel?.closest?.('[data-wikilink],[data-href]')) {
        // When writing, the click sets the cursor at the same time — so do not intercept it.
        opts.onOpenComment(kommentar);
        if (opts.reading) {
          event.preventDefault();
          return true;
        }
      }
      const verweis = ziel?.closest?.('[data-wikilink]');
      if (verweis && opts.onOpenLink) {
        event.preventDefault();
        const abschnitt = verweis.getAttribute('data-section') ?? '';
        opts.onOpenLink(verweis.getAttribute('data-wikilink') ?? '', abschnitt || undefined);
        return true;
      }
      // An ordinary link: in the reading view with a click, when writing with Ctrl/Cmd —
      // there the simple click sets the cursor.
      const href = ziel?.closest?.('[data-href]')?.getAttribute('data-href');
      if (href && SAFE_HREF.test(href) && (opts.reading || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        window.open(href, '_blank', 'noopener,noreferrer');
        return true;
      }
      return false;
    },
  });
  // Card on an unlinked mention: a button that turns the spot into a link.
  const erwaehnung =
    opts.mentionTitles && !opts.reading
      ? hoverTooltip(
          (view, pos) => {
            const line = view.state.doc.lineAt(pos);
            const titel = opts.mentionTitles?.() ?? [];
            const hit = unlinkedMentions(line.text, titel, opts.titleHeading ?? '').find(
              (m) => pos >= line.from + m.from && pos <= line.from + m.to
            );
            if (!hit) return null;
            const von = line.from + hit.from;
            const bis = line.from + hit.to;
            return {
              pos: von,
              end: bis,
              above: true,
              create: () => {
                const dom = document.createElement('div');
                dom.className = 'cm-lp-card';
                const knopf = document.createElement('button');
                knopf.type = 'button';
                knopf.textContent = (opts.labels?.linkMention ?? '[[{{title}}]]').replace(
                  '{{title}}',
                  hit.title
                );
                knopf.addEventListener('mousedown', (e) => {
                  e.preventDefault();
                  const jetzt = view.state.doc.sliceString(von, bis);
                  // Only if the same thing still stands there — otherwise the link would hit foreign text.
                  if (jetzt.toLowerCase() !== hit.title.toLowerCase()) return;
                  view.dispatch({
                    changes: { from: von, to: bis, insert: mentionLink(jetzt, hit.title) },
                    userEvent: 'input',
                  });
                });
                dom.appendChild(knopf);
                return { dom };
              },
            };
          },
          { hoverTime: 350 }
        )
      : [];
  const karte = opts.previewLink
    ? hoverTooltip(
        (view, pos) => {
          const line = view.state.doc.lineAt(pos);
          const link = wikilinkAt(line.text, pos - line.from);
          if (!link || !link.title) return null;
          return {
            pos: line.from + link.from,
            end: line.from + link.to,
            above: true,
            create: () => {
              const dom = document.createElement('div');
              dom.className = 'cm-lp-card';
              const titel = document.createElement('div');
              titel.className = 'cm-lp-card-title';
              titel.textContent = link.title;
              const text = document.createElement('div');
              text.className = 'cm-lp-card-text';
              text.textContent = '…';
              dom.append(titel, text);
              void opts.previewLink?.(link.title).then(
                (vorschau) => {
                  text.textContent = vorschau ? vorschau.excerpt : (opts.labels?.missingLink ?? '');
                  if (vorschau) titel.textContent = vorschau.title;
                },
                () => {
                  text.textContent = '';
                }
              );
              return { dom };
            },
          };
        },
        { hoverTime: 450 }
      )
    : [];
  const klassen = ['cm-lp', ...(opts.reading ? ['cm-lp-reading'] : [])].join(' ');
  return [
    plugin,
    klick,
    karte,
    erwaehnung,
    thema,
    jumpSupport,
    EditorView.editorAttributes.of({ class: klassen }),
  ];
}
