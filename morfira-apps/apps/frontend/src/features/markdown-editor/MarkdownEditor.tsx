import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
// Deliberately obtain EditorView/keymap via @uiw/react-codemirror, NOT directly from
// @codemirror/view: a second direct import pulls in a CodeMirror instance of its own under pnpm,
// and two instances break the editor on the first keystroke (the state fields of the one do not
// know the document of the other).
import CodeMirror, {
  EditorView,
  keymap,
  Prec,
  runScopeHandlers,
  type ReactCodeMirrorRef,
} from '@uiw/react-codemirror';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { json } from '@codemirror/lang-json';
import { sql } from '@codemirror/lang-sql';
import { foldGutter, LanguageDescription } from '@codemirror/language';
import { calloutFolding } from './callout-fold.js';
import { autocompletion, startCompletion, type CompletionSource } from '@codemirror/autocomplete';
import type { Extension } from '@codemirror/state';

import { useThemeStore } from '../../stores/theme-store.js';
import { wikilinkCompletion } from './wikilink-complete.js';
import {
  jumpSupport,
  livePreview as livePreviewExtension,
  type LinkPreview,
  type LiveLabels,
} from './live-preview.js';
import { liveBlocks } from './live-blocks.js';
import { viewBlockTemplate, type ViewSpec } from './view-block.js';
import { focusTableCell, wrapInFocusedCell } from './table-widget.js';
import { quoteOf } from './comment-anchor.js';
import { codeMirrorPhrases } from '../shared/codemirror-phrases.js';
import {
  activeFormats,
  selectionToolbar,
  slashCompletion,
  smartPasteHandler,
  tagCompletion,
  type SlashItem,
} from './editor-extras.js';
import MarkdownToolbar, { type ToolbarCommand } from './MarkdownToolbar.js';
import {
  calloutBlock,
  clearHeading,
  CODE_BLOCK,
  CODE_CURSOR,
  insertBlock,
  insertLink,
  insertText,
  isoDate,
  RULE_BLOCK,
  startWikilink,
  TABLE_BLOCK,
  TABLE_CURSOR,
  toggleInline,
  toggleLineFormat,
  toggleTaskDone,
  type FormatInput,
  type FormatResult,
  type InlineMarker,
} from './format-commands.js';

const INLINE_MARKER: Partial<Record<ToolbarCommand, InlineMarker>> = {
  bold: '**',
  italic: '*',
  strike: '~~',
  code: '`',
};

/** Button → command (pure): the bar, the slash menu and the keyboard shortcuts take the same path. */
export function formatFor(command: ToolbarCommand, input: FormatInput): FormatResult {
  const marker = INLINE_MARKER[command];
  if (marker) return toggleInline(input, marker);
  switch (command) {
    case 'link':
      return startWikilink(input);
    case 'extlink':
      return insertLink(input);
    case 'table':
      return insertBlock(input, TABLE_BLOCK, TABLE_CURSOR);
    case 'rule':
      return insertBlock(input, RULE_BLOCK);
    case 'codeblock': {
      const text = input.doc.slice(input.from, input.to);
      // Selected text becomes the content of the block.
      if (text.trim()) {
        const insert = `\`\`\`\n${text.replace(/\n$/, '')}\n\`\`\``;
        return { changes: [{ from: input.from, to: input.to, insert }] };
      }
      return insertBlock(input, CODE_BLOCK, CODE_CURSOR);
    }
    case 'callout': {
      const { block, cursor } = calloutBlock('note');
      return insertBlock(input, block, cursor);
    }
    case 'date':
      return insertText(input, isoDate(new Date()));
    case 'due': {
      // Due date of a task: the date is selected so that one overwrites it right away.
      const heute = isoDate(new Date());
      const vor = input.from > 0 && !/\s/.test(input.doc[input.from - 1] ?? ' ') ? ' ' : '';
      const insert = `${vor}📅 ${heute}`;
      const start = input.from + vor.length + 3;
      return {
        changes: [{ from: input.from, to: input.to, insert }],
        selection: { anchor: start, head: start + heute.length },
      };
    }
    case 'text':
      return clearHeading(input);
    case 'taskdone':
      return toggleTaskDone(input);
    case 'undo':
    case 'redo':
      return { changes: [] };
    default:
      return toggleLineFormat(input, command as Parameters<typeof toggleLineFormat>[1]);
  }
}

const SLASH_COMMANDS: readonly ToolbarCommand[] = [
  'h1',
  'h2',
  'h3',
  'bullet',
  'ordered',
  'task',
  'quote',
  'table',
  'codeblock',
  'callout',
  'rule',
  'date',
  'due',
  'link',
  'extlink',
];

/** An entry from the caller in the slash menu (attachment, template, AI). */
export interface SlashExtra {
  id: string;
  label: string;
  keywords?: string;
  run: () => void;
}

/** What the live preview needs to know from the caller — all optional, all read via references. */
export interface LiveOptions {
  titleHeading?: string;
  /** Reading view: the same display, without cursor line and without input. */
  reading?: boolean;
  /** `false` uses the full width instead of the reading-friendly column. */
  readableWidth?: boolean;
  onOpenLink?: (title: string, section?: string) => void;
  linkExists?: (title: string) => boolean;
  previewLink?: (title: string) => Promise<LinkPreview | null>;
  canToggleTasks?: boolean;
  /** Titles of the other pages for link suggestions in the text. */
  mentionTitles?: () => readonly string[];
  /** Quotes of open comments — their places are stored in the text. */
  commentQuotes?: () => readonly string[];
  onOpenComment?: (quote: string) => void;
  /** Create a comment for the selection — the button in the small bar at the selection. */
  onComment?: (quote: string) => void;
  resolveAttachment?: (name: string) => Promise<string | null>;
  renderNote?: (into: HTMLElement, title: string, section: string) => () => void;
  /** Live data from an app (`view-block.ts`); without it the block stays a code block. */
  renderView?: (into: HTMLElement, spec: ViewSpec, pick: (view: string) => void) => () => void;
  propertySuggestions?: (key: string) => readonly string[];
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Titles for the `[[` completion; read fresh on every keystroke. */
  linkTitles?: () => readonly string[];
  /**
   * Headings of a note for `[[Title#` (empty title = this note). Without it the completion
   * suggests nothing after the `#`.
   */
  linkHeadings?: (title: string) => readonly string[];
  /** Tags for the completion after `#`. */
  tags?: () => readonly string[];
  /** Formatting bar above the text (Knowledge extension M12); never in read-only mode. */
  toolbar?: boolean;
  /** Further buttons on the right in the bar. */
  toolbarExtras?: ReactNode;
  /** Further entries in the slash menu. */
  slashExtras?: readonly SlashExtra[];
  /** Ctrl/Cmd+S — saves immediately instead of waiting for the debounce. */
  onSave?: () => void;
  height?: string;
  readOnly?: boolean;
  placeholder?: string;
  /**
   * If this value changes (e.g. to the identifier of a note just created), the editor gets the
   * focus, cursor at the end — one keeps typing after "Anlegen" (Create) instead of clicking in first.
   */
  focusKey?: string;
  /**
   * Files that are pasted (Ctrl+V) or dragged onto the editor (ADR 0226). Without this handler
   * the browser's behavior stays — an image from the clipboard would be lost.
   */
  onFiles?: (files: File[]) => void;
  /** Hands out the editor view so that the caller can insert at the cursor position. */
  onView?: (view: EditorView | null) => void;
  /**
   * Live preview (ADR 0381/0520): Markdown characters outside the cursor line hidden, tables as
   * a grid, images in the text, properties as a form; without line numbers. The text stays
   * character-exact.
   */
  livePreview?: LiveOptions;
}

const istMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Shared CodeMirror Markdown editor field — syntax highlighting, soft
 * line wrap and `[[` completion for note links.
 *
 * Deliberately editor-agnostic like `features/json-editor/JsonEditor`: a pure text-in/text-out
 * widget without storage or data logic, so that both the `note-editor` element and later
 * consumers (e.g. a Markdown field type in the form) can share it. Dark mode via the
 * theme store (rule 19b).
 */
export default function MarkdownEditor({
  value,
  onChange,
  linkTitles,
  linkHeadings,
  tags,
  toolbar = false,
  toolbarExtras,
  slashExtras,
  onSave,
  height = '400px',
  readOnly = false,
  placeholder,
  focusKey,
  onFiles,
  onView,
  livePreview,
}: Props) {
  const { t, i18n } = useTranslation();
  const theme = useThemeStore((s) => s.theme);
  const cm = useRef<ReactCodeMirrorRef | null>(null);
  const [aktiv, setAktiv] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (!focusKey) return;
    // An image later: the text of the new note arrives in the same pass as the key.
    const frame = requestAnimationFrame(() => {
      const view = cm.current?.view;
      if (!view) return;
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusKey]);

  const live = livePreview !== undefined;
  const reading = livePreview?.reading === true;
  const showToolbar = toolbar && !readOnly && !reading;

  const runCommand = useCallback(
    (command: ToolbarCommand, view?: EditorView): boolean => {
      const target = view ?? cm.current?.view;
      if (!target) return false;
      // In a table cell the character formatting acts on the cell, not on the text before it.
      const marker = INLINE_MARKER[command];
      if (marker && wrapInFocusedCell(marker)) return true;
      if (command === 'undo' || command === 'redo') {
        const mac = istMac();
        const ereignis = new KeyboardEvent('keydown', {
          key: command === 'undo' || mac ? 'z' : 'y',
          ctrlKey: !mac,
          metaKey: mac,
          shiftKey: command === 'redo' && mac,
        });
        runScopeHandlers(target, ereignis, 'editor');
        target.focus();
        return true;
      }
      const { from, to } = target.state.selection.main;
      const result = formatFor(command, { doc: target.state.doc.toString(), from, to });
      const tabelle = command === 'table' && live ? result.changes[0] : undefined;
      target.dispatch({
        changes: result.changes,
        // The table is about to become a grid: the cursor belongs after it, writing happens in the cell.
        ...(tabelle
          ? { selection: { anchor: tabelle.from + tabelle.insert.length } }
          : result.selection
            ? { selection: result.selection }
            : {}),
        scrollIntoView: true,
        userEvent: 'input',
      });
      target.focus();
      if (tabelle) {
        const start = tabelle.from + tabelle.insert.indexOf('|');
        requestAnimationFrame(() => focusTableCell(target, start, -1, 0));
      }
      // An empty link opens the suggestions right away — like after a typed `[[`.
      if (command === 'link' && from === to) startCompletion(target);
      return true;
    },
    [live]
  );

  // Read everything the caller supplies anew on every render via references: a new function in the
  // extensions would mean a rebuilt editor on every keystroke.
  const liveRef = useRef(livePreview);
  const slashRef = useRef(slashExtras);
  const tagsRef = useRef(tags);
  useEffect(() => {
    liveRef.current = livePreview;
    slashRef.current = slashExtras;
    tagsRef.current = tags;
  }, [livePreview, slashExtras, tags]);
  const titleHeading = livePreview?.titleHeading;
  const readable = livePreview?.readableWidth !== false;
  const kannAnhaenge = livePreview?.resolveAttachment !== undefined;
  const kannNotizen = livePreview?.renderNote !== undefined;
  const kannVorschau = livePreview?.previewLink !== undefined;
  const kannHaken = livePreview?.canToggleTasks === true;
  const kannErwaehnen = livePreview?.mentionTitles !== undefined;
  const kannAnsichten = livePreview?.renderView !== undefined;
  const kannKommentieren = livePreview?.onComment !== undefined;
  const hatTags = tags !== undefined;
  const sprache = i18n.language;

  const extensions = useMemo<Extension[]>(() => {
    const labels: LiveLabels = {
      copyCode: t('markdownEditor.copyCode'),
      copied: t('markdownEditor.copied'),
      code: t('markdownEditor.code'),
      missingLink: t('noteEditor.missingLink'),
      linkMention: t('markdownEditor.linkMention'),
      callout: {
        info: t('markdownEditor.callout.info'),
        tip: t('markdownEditor.callout.tip'),
        success: t('markdownEditor.callout.success'),
        question: t('markdownEditor.callout.question'),
        warning: t('markdownEditor.callout.warning'),
        danger: t('markdownEditor.callout.danger'),
        example: t('markdownEditor.callout.example'),
        quote: t('markdownEditor.callout.quote'),
      },
    };
    const openLink = (title: string, section?: string) =>
      liveRef.current?.onOpenLink?.(title, section);
    const kommentiere = (view: EditorView) => {
      const { from, to } = view.state.selection.main;
      const zitat = quoteOf(view.state.sliceDoc(from, to));
      if (zitat) liveRef.current?.onComment?.(zitat);
    };
    const codeLanguages = [
      LanguageDescription.of({ name: 'json', support: json() }),
      LanguageDescription.of({ name: 'sql', support: sql() }),
    ];
    const list: Extension[] = live
      ? [
          markdown({ base: markdownLanguage, codeLanguages }),
          EditorView.lineWrapping,
          livePreviewExtension({
            ...(titleHeading ? { titleHeading } : {}),
            reading,
            canToggleTasks: kannHaken,
            onOpenLink: openLink,
            linkExists: (title) => liveRef.current?.linkExists?.(title) ?? true,
            ...(kannErwaehnen
              ? { mentionTitles: () => liveRef.current?.mentionTitles?.() ?? [] }
              : {}),
            commentQuotes: () => liveRef.current?.commentQuotes?.() ?? [],
            onOpenComment: (quote) => liveRef.current?.onOpenComment?.(quote),
            ...(kannVorschau
              ? {
                  previewLink: (title) =>
                    liveRef.current?.previewLink?.(title) ?? Promise.resolve(null),
                }
              : {}),
            labels,
          }),
          liveBlocks({
            reading,
            onOpenLink: openLink,
            ...(kannAnhaenge
              ? {
                  resolveAttachment: (name) =>
                    liveRef.current?.resolveAttachment?.(name) ?? Promise.resolve(null),
                }
              : {}),
            ...(kannNotizen
              ? {
                  renderNote: (into, title, section) =>
                    liveRef.current?.renderNote?.(into, title, section) ?? (() => undefined),
                }
              : {}),
            ...(kannAnsichten
              ? {
                  renderView: (into, spec, pick) =>
                    liveRef.current?.renderView?.(into, spec, pick) ?? (() => undefined),
                }
              : {}),
            propertySuggestions: (key) => liveRef.current?.propertySuggestions?.(key) ?? [],
            labels: {
              table: {
                addRow: t('markdownEditor.table.addRow'),
                addColumn: t('markdownEditor.table.addColumn'),
                deleteRow: t('markdownEditor.table.deleteRow'),
                deleteColumn: t('markdownEditor.table.deleteColumn'),
                moveUp: t('markdownEditor.table.moveUp'),
                moveDown: t('markdownEditor.table.moveDown'),
                alignLeft: t('markdownEditor.table.alignLeft'),
                alignCenter: t('markdownEditor.table.alignCenter'),
                alignRight: t('markdownEditor.table.alignRight'),
                deleteTable: t('markdownEditor.table.deleteTable'),
              },
              properties: {
                add: t('markdownEditor.properties.add'),
                remove: t('markdownEditor.properties.remove'),
                name: t('markdownEditor.properties.name'),
                value: t('markdownEditor.properties.value'),
                addItem: t('markdownEditor.properties.addItem'),
                rawHint: t('markdownEditor.properties.rawHint'),
              },
              embed: {
                missing: t('markdownEditor.embedMissing'),
                resize: t('markdownEditor.embedResize'),
                openNote: t('markdownEditor.embedOpen'),
              },
            },
          }),
          EditorView.editorAttributes.of({ class: readable ? 'cm-lp-readable' : 'cm-lp-full' }),
          // Boxes with `-` stand collapsed, also when reading (ADR 0527).
          calloutFolding(),
          ...(reading
            ? []
            : [
                foldGutter({
                  markerDOM: (open) => {
                    const marke = document.createElement('span');
                    marke.textContent = open ? '▾' : '▸';
                    if (!open) marke.className = 'cm-lp-folded';
                    return marke;
                  },
                }),
              ]),
        ]
      : [markdown({ codeLanguages }), EditorView.lineWrapping, jumpSupport];
    // CodeMirror's own texts (search panel, fold markers) in the reader's language.
    list.push(codeMirrorPhrases(t));
    // Spell check of the browser: CodeMirror switches it off by default — for an editor in which
    // prose is written, that is the wrong default.
    list.push(
      EditorView.contentAttributes.of({
        spellcheck: 'true',
        autocapitalize: 'sentences',
        lang: sprache,
      })
    );
    if (!reading && !readOnly) {
      const quellen: CompletionSource[] = [];
      if (linkTitles) quellen.push(wikilinkCompletion(linkTitles, linkHeadings));
      if (hatTags) quellen.push(tagCompletion(() => tagsRef.current?.() ?? []));
      if (showToolbar) {
        quellen.push(
          slashCompletion((): SlashItem[] => [
            ...SLASH_COMMANDS.map((command) => ({
              id: command,
              label: t(`markdownToolbar.slash.${command}`),
              keywords: command,
              run: (view: EditorView) => void runCommand(command, view),
            })),
            ...(kannAnsichten
              ? [
                  {
                    id: 'view',
                    label: t('markdownToolbar.slash.view'),
                    keywords: 'view data app ansicht daten tabelle',
                    run: (view: EditorView) => {
                      const { from, to } = view.state.selection.main;
                      const r = insertBlock(
                        { doc: view.state.doc.toString(), from, to },
                        viewBlockTemplate()
                      );
                      const change = r.changes[0];
                      view.dispatch({
                        changes: r.changes,
                        // Behind it — the block is about to become the view's selection.
                        ...(change
                          ? { selection: { anchor: change.from + change.insert.length } }
                          : {}),
                        userEvent: 'input',
                      });
                    },
                  },
                ]
              : []),
            ...(slashRef.current ?? []).map((extra) => ({
              id: extra.id,
              label: extra.label,
              ...(extra.keywords ? { keywords: extra.keywords } : {}),
              run: () => extra.run(),
            })),
          ])
        );
      }
      if (quellen.length) list.push(autocompletion({ override: quellen, icons: false }));
      list.push(smartPasteHandler());
    }
    if (showToolbar) {
      const taste = (key: string, command: ToolbarCommand) => ({
        key,
        run: (view: EditorView) => runCommand(command, view),
      });
      // Priority over the default shortcuts: Ctrl+I otherwise selects the enclosing syntax node there.
      list.push(
        Prec.high(
          keymap.of([
            taste('Mod-b', 'bold'),
            taste('Mod-i', 'italic'),
            taste('Mod-Shift-x', 'strike'),
            taste('Mod-k', 'extlink'),
            taste('Mod-Shift-k', 'link'),
            taste('Mod-Alt-0', 'text'),
            taste('Mod-Alt-1', 'h1'),
            taste('Mod-Alt-2', 'h2'),
            taste('Mod-Alt-3', 'h3'),
            taste('Mod-Alt-4', 'h4'),
            taste('Mod-Shift-7', 'ordered'),
            taste('Mod-Shift-8', 'bullet'),
            taste('Mod-Shift-9', 'task'),
            taste('Mod-Enter', 'taskdone'),
          ])
        ),
        selectionToolbar(
          [
            { id: 'bold', glyph: 'B', title: t('markdownToolbar.bold'), cls: 'cm-md-b' },
            { id: 'italic', glyph: 'I', title: t('markdownToolbar.italic'), cls: 'cm-md-i' },
            { id: 'strike', glyph: 'S', title: t('markdownToolbar.strike'), cls: 'cm-md-s' },
            { id: 'code', glyph: '<>', title: t('markdownToolbar.code'), cls: 'cm-md-c' },
            { id: 'extlink', glyph: '🔗', title: t('markdownToolbar.extlink') },
            { id: 'link', glyph: '[[ ]]', title: t('markdownToolbar.link') },
            ...(kannKommentieren
              ? [{ id: 'comment', glyph: '💬', title: t('markdownEditor.comment') }]
              : []),
          ],
          (id, view) => {
            if (id === 'comment') kommentiere(view);
            else void runCommand(id as ToolbarCommand, view);
          }
        ),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged && !u.selectionSet) return;
          const next = activeFormats(u.state);
          setAktiv((alt) =>
            alt.size === next.size && [...next].every((f) => alt.has(f)) ? alt : next
          );
        })
      );
    }
    // In the reading view only the comment remains of the bar at the selection — it is the way in
    // which readers, too, can say something about the text.
    if (!showToolbar && reading && kannKommentieren) {
      list.push(
        selectionToolbar(
          [{ id: 'comment', glyph: '💬', title: t('markdownEditor.comment') }],
          (_id, view) => kommentiere(view)
        )
      );
    }
    if (onFiles && !reading) {
      const files = (data: DataTransfer | null): File[] =>
        data ? Array.from(data.files).filter((f) => f.size > 0) : [];
      list.push(
        EditorView.domEventHandlers({
          paste: (event) => {
            const found = files(event.clipboardData);
            if (found.length === 0) return false; // Insert text as usual
            event.preventDefault();
            onFiles(found);
            return true;
          },
          drop: (event, view) => {
            const found = files(event.dataTransfer);
            if (found.length === 0) return false;
            event.preventDefault();
            // Cursor to where it was dropped — the link lands there.
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos !== null) view.dispatch({ selection: { anchor: pos } });
            onFiles(found);
            return true;
          },
        })
      );
    }
    if (onSave) {
      list.push(
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSave();
              return true; // Suppress the browser's "Seite speichern" (save page)
            },
          },
        ])
      );
    }
    return list;
  }, [
    t,
    sprache,
    linkTitles,
    linkHeadings,
    hatTags,
    showToolbar,
    runCommand,
    onSave,
    onFiles,
    live,
    reading,
    readOnly,
    readable,
    titleHeading,
    kannAnhaenge,
    kannNotizen,
    kannVorschau,
    kannHaken,
    kannErwaehnen,
    kannAnsichten,
    kannKommentieren,
  ]);

  return (
    // With `height="100%"` the editor fills its area — otherwise an empty page was one line high,
    // and a click below it hit nothing (notebook, walkthrough phase 3).
    <div
      className={`rounded ${reading ? '' : 'border border-gray-200 dark:border-gray-700'} ${
        height === '100%' ? 'flex h-full flex-col' : ''
      } ${showToolbar ? '' : 'overflow-hidden'}`}
    >
      {showToolbar && (
        <MarkdownToolbar
          onCommand={(c) => void runCommand(c)}
          active={aktiv}
          extras={toolbarExtras}
        />
      )}
      <CodeMirror
        ref={cm}
        {...(height === '100%' ? { className: 'min-h-0 flex-1 overflow-hidden' } : {})}
        {...(onView ? { onCreateEditor: (view: EditorView) => onView(view) } : {})}
        value={value}
        onChange={onChange}
        extensions={extensions}
        height={height}
        theme={theme === 'dark' ? 'dark' : 'light'}
        editable={!readOnly && !reading}
        {...(live
          ? {
              basicSetup: {
                lineNumbers: false,
                foldGutter: false,
                highlightActiveLine: false,
                highlightActiveLineGutter: false,
              },
            }
          : {})}
        {...(placeholder !== undefined ? { placeholder } : {})}
      />
    </div>
  );
}
