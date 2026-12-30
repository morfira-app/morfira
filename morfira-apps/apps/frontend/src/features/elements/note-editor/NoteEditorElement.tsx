import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useNavigate } from '@tanstack/react-router';

import { usePageContext } from '../../page-context/use-page-context.js';
import { useElementValue, useResolvedTemplate } from '../../page-context/use-element-value.js';
import { executeElementAction, runElementServerActionDetailed } from '../element-action.js';
import { resolveRowTemplate } from '../table/formatters.js';
import type { ElementProps } from '../registry.js';
import { api } from '../../../lib/api-client.js';
import { useWarnBeforeUnload } from '../../../lib/use-warn-before-unload.js';
import type { EditorView } from '@uiw/react-codemirror';
import { headingLineIndex, markdownHeadings } from '../../markdown-editor/wikilink-complete.js';

const MarkdownEditor = lazy(() => import('../../markdown-editor/MarkdownEditor.js'));
const MarkdownPreview = lazy(() => import('./MarkdownPreview.js'));
const NoteAssist = lazy(() => import('./NoteAssist.js'));

interface NoteEditorConfig {
  /** Column of the data source with the Markdown text. */
  valueField?: string;
  /** Column with the record id — travels as `id` to the save action. */
  idField?: string;
  /** Column with the version state — travels along as `base_version` (conflict detection). */
  versionField?: string;
  /** Action that saves the text. Without it the editor is a pure view. */
  saveActionId?: number;
  /** Wait after the last keystroke before saving (0 = manual only). */
  saveDebounceMs?: number;
  /** Live preview next to the text. */
  preview?: boolean;
  height?: string;
  /** Titles for the `[[` completion, comma-separated (token-capable). */
  linkTitles?: string;
  /**
   * Name of the HTTP connector through which embedded attachments (`![[bild.png]]`) are fetched (K8).
   * Without it an embed stays text — the element does not guess a connector for itself.
   */
  attachmentConnector?: string;
  /** Alternatively: element whose rows supply the titles (e.g. a note list). */
  linkTitlesRef?: string;
  /** Field of the rows from `linkTitlesRef` that holds the title. */
  linkTitleField?: string;
  /**
   * Field of the rows from `linkTitlesRef` with the headings of a note (list) — carries the
   * suggestions for `[[Title#` (Knowledge expansion M12). Without a value, `headings`.
   */
  linkHeadingsField?: string;
  /** Formatting bar above the text; visible by default. */
  toolbar?: boolean;
  /**
   * Hint while the data source delivers no record — e.g. “Links eine Notiz wählen” (choose a note on the left)
   * (ADR 0197). Before, an empty editor with line number 1 stood there and a “Speichern” (save) that had
   * nothing to save.
   */
  emptyText?: string;
  /** Read-only page (ADR 0335): the note can be seen, not edited. */
  readOnly?: boolean;
  /**
   * AI help above the text (ADR 0343): smooth, structure, shorten, into steps, “Was fehlt?” (what is missing?) —
   * result always as a comparison to accept. Only with a save action and not in read mode.
   */
  aiAssist?: boolean;
  /** Model of the AI help (token-capable); empty = default model of the function “generate”. Read only
   *  by the server. */
  aiModel?: string;
  /**
   * Action that submits a change proposal (ADR 0351, M8b). If set, the AI help offers
   * “Vervollständigen …” (complete): the AI's questions, the person's answers, all as a proposal (M1).
   */
  proposeActionId?: number;
  /**
   * Address of a `[[link]]` in the preview, as a row template over the rows from
   * `linkTitlesRef` (e.g. `?note_id=${row.id}`). Without it, links stay highlighted text.
   */
  linkUrl?: string;
  /** Column with the record's title — stands above the editor (ADR 0225). */
  titleField?: string;
  /** Further columns that stand muted next to the title (comma-separated, e.g. `folder`). */
  metaFields?: string;
  /** Column with the visibility; if it has the value `privateValue`, the header shows “Nur für mich” (only for me). */
  privateField?: string;
  privateValue?: string;
}

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'savedPending' | 'conflict' | 'error';

/** State of an attachment upload — separate from saving, both can run at the same time. */
type UploadState = { kind: 'idle' } | { kind: 'uploading' } | { kind: 'error'; message: string };

/** Rows of another element → title list for the completion (pure, testable). */
export function titlesFromRows(rows: unknown, field: string): string[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => (row && typeof row === 'object' ? (row as Record<string, unknown>)[field] : null))
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

/** Rows of another element → headings per title, key in lowercase (pure, testable). */
export function headingsFromRows(
  rows: unknown,
  titleField: string,
  headingsField: string
): Map<string, string[]> {
  const byTitle = new Map<string, string[]>();
  if (!Array.isArray(rows)) return byTitle;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const title = (row as Record<string, unknown>)[titleField];
    const headings = (row as Record<string, unknown>)[headingsField];
    if (typeof title !== 'string' || !Array.isArray(headings)) continue;
    byTitle.set(
      title.trim().toLowerCase(),
      headings.filter((h): h is string => typeof h === 'string' && h.trim() !== '')
    );
  }
  return byTitle;
}

/**
 * New version number from the variables of the save run (pure, testable).
 *
 * The action stores the answer of its step under its `resultKey` — for `http_request` as
 * `{ status, body }`. So the version field is looked for directly in the variables, in one
 * variable or in its `body`. If no number is found, the answer is `null`: then the
 * editor does not know the new version and sends none along on the next save (last
 * saver wins) — a guessed number would make it collide with itself.
 */
export function versionFromVars(
  vars: Record<string, unknown> | undefined,
  field: string
): number | null {
  const asNumber = (v: unknown): number | null => {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  };
  return findInVars(vars, field, asNumber);
}

/**
 * Has Core saved the note, but not prepared it for search and questions (`index_error`,
 * Core ADR-046)? Then saving succeeded — the hint only says that the embedding
 * will be caught up. Before, this case ended as “Speichern fehlgeschlagen” (saving failed) (pure, testable).
 */
export function indexPendingFromVars(vars: Record<string, unknown> | undefined): boolean {
  return (
    findInVars(vars, 'index_error', (v) =>
      typeof v === 'string' && v.trim() !== '' ? v : null
    ) !== null
  );
}

/** Look for a field directly in the variables, in one variable or in its `body`. */
function findInVars<T>(
  vars: Record<string, unknown> | undefined,
  field: string,
  accept: (v: unknown) => T | null
): T | null {
  if (!vars) return null;
  const direct = accept(vars[field]);
  if (direct !== null) return direct;
  for (const value of Object.values(vars)) {
    if (!value || typeof value !== 'object') continue;
    const obj = value as Record<string, unknown>;
    const inner = accept(obj[field]);
    if (inner !== null) return inner;
    const body = obj['body'];
    if (body && typeof body === 'object') {
      const inBody = accept((body as Record<string, unknown>)[field]);
      if (inBody !== null) return inBody;
    }
  }
  return null;
}

/** Header line above the editor: title, muted details, private? (pure, testable). */
export function noteHeader(
  row: Record<string, unknown>,
  config: Pick<NoteEditorConfig, 'titleField' | 'metaFields' | 'privateField' | 'privateValue'>
): { title: string; meta: string[]; isPrivate: boolean } {
  const text = (v: unknown) =>
    typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  const title = config.titleField ? text(row[config.titleField]) : '';
  const meta = (config.metaFields ?? '')
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => text(row[f]))
    .filter(Boolean);
  const isPrivate =
    !!config.privateField && text(row[config.privateField]) === (config.privateValue || 'private');
  return { title, meta, isPrivate };
}

/** Does the error text of a save run report a concurrent state (409)? */
export function isConflictError(error: string | undefined): boolean {
  return /conflict|\b409\b/i.test(error ?? '');
}

/** What a note attachment accepts — the same list as Core's `ALLOWED_MIME` (ADR 0226). */
export const ATTACHMENT_ACCEPT =
  'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,application/pdf,text/plain,text/markdown,text/csv,.md';

/**
 * The name under which a file hangs on the note (pure, testable).
 *
 * The same name means “replace” at Core — the same embed `![[name]]`. An image from the
 * clipboard, however, is always called `image.png` in the browser; without a name of its own every
 * pasted image would overwrite the previous one. Characters that break a wikilink (`[ ] | # ^`) or form
 * a path (`/ \`) are replaced.
 */
export function attachmentFileName(file: { name: string; type: string }, now: Date): string {
  const extension = (file.type.split('/')[1] ?? 'bin')
    .replace('jpeg', 'jpg')
    .replace('svg+xml', 'svg');
  const generic = !file.name || /^(image|blob|unnamed)\.[a-z0-9]+$/i.test(file.name);
  if (generic) {
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
      `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    return `bild-${stamp}.${extension}`;
  }
  return file.name.replace(/[[\]|#^/\\]/g, '-').trim();
}

/** The link that goes into the text for an attachment (pure). */
export function attachmentEmbed(filename: string): string {
  return `![[${filename}]]`;
}

/**
 * Markdown editor for notes: write, see live, save automatically.
 *
 * The element is deliberately **not** wired to Morfira Core's note API — it reads its text
 * from the configured data source and writes back through a configured action. That way
 * it stays a general Markdown workspace (rule 15: new element type = data), and the
 * Core connection is a matter for the app bundle.
 *
 * Automatic saving is only viable since Core re-embeds only changed sections
 * (K7a) — before, every keystroke interval would have re-vectorized the whole note.
 */
export default function NoteEditorElement({ element, initialData, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as unknown as NoteEditorConfig;
  const ctx = usePageContext();
  const navigate = useNavigate();

  // A memo step of its own: without it the object identity changes on every render and drags the
  // hooks that depend on it along (react-hooks/exhaustive-deps).
  const row = useMemo(() => (initialData[0] ?? {}) as Record<string, unknown>, [initialData]);
  const valueField = config.valueField || 'body_md';
  // The note identifier for embedded attachments — the same column the save action also uses.
  const idField = config.idField || 'id';
  const noteId = row[idField] != null ? String(row[idField]) : undefined;
  const loaded = typeof row[valueField] === 'string' ? (row[valueField] as string) : '';

  const [text, setText] = useState(loaded);
  const [state, setState] = useState<SaveState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(text);
  latest.current = text;
  // “With AI help” (ADR 0619): the note came with the mark, or text from the writing aid was just
  // taken over. `kiHilfe` stays set until a save has carried it — also through a failed one.
  const kiHilfe = useRef(false);
  const [uebernommen, setUebernommen] = useState(false);
  useEffect(() => {
    kiHilfe.current = false;
    setUebernommen(false);
  }, [noteId]);
  const mitKiHilfe = row['ai_assisted'] === true || uebernommen;

  // If the data source reloads (another record chosen), the editor adopts the new text —
  // but only if nothing unsaved stands in the field, otherwise typing work would be lost.
  const baseline = useRef(loaded);
  useEffect(() => {
    if (loaded !== baseline.current) {
      baseline.current = loaded;
      setText(loaded);
      setState('idle');
    }
  }, [loaded]);

  // The state the editing builds on. It comes from the data source on load and after every
  // save from its answer — otherwise the second automatic save would send the version from
  // before the first, and the remote system would report a conflict with the own state.
  const loadedVersion =
    config.versionField && row[config.versionField] != null
      ? String(row[config.versionField])
      : undefined;
  const version = useRef<string | undefined>(loadedVersion);
  useEffect(() => {
    version.current = loadedVersion;
  }, [loadedVersion]);

  const titleRows = useElementValue(config.linkTitlesRef ?? null);
  const titles = useMemo(() => {
    const fromConfig = (config.linkTitles ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    // Prefers the **existing data** of the referenced element (all loaded rows) — suggestions
    // should offer all notes, not only the currently marked one.
    const fromRef = titlesFromRows(
      titleRows?.rows ?? titleRows?.selectedRows ?? titleRows?.value,
      config.linkTitleField || 'title'
    );
    return [...fromConfig, ...fromRef];
  }, [config.linkTitles, config.linkTitleField, titleRows]);

  const save = useCallback(async () => {
    if (!config.saveActionId) return;
    // Ctrl+S and the button replace the pending automatic save instead of triggering it
    // additionally — otherwise two versions arose per keystroke, and if the first was still running, the
    // second came back with an outdated version (conflict with the own state).
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setState('saving');
    const params: Record<string, string> = { [valueField]: latest.current };
    if (config.idField && row[config.idField] != null) params['id'] = String(row[config.idField]);
    if (version.current !== undefined) params['base_version'] = version.current;
    const mitHilfe = kiHilfe.current;
    if (mitHilfe) params['ai_assisted'] = 'true';
    const outcome = await runElementServerActionDetailed(config.saveActionId, {
      ctx,
      navigate,
      ...(element.ref_name ? { source: element.ref_name } : {}),
      extraParams: params,
      // The editor shows “Gespeichert” (saved) itself — without that, every autosave additionally produced an
      // “Aktion abgeschlossen” (action completed) (ADR 0227). A failure still reports itself.
      quiet: true,
      showsFailure: true,
    });
    if (outcome.ok) {
      // Core keeps the mark from now on — later saves need not repeat it.
      if (mitHilfe) kiHilfe.current = false;
      if (config.versionField) {
        const next = versionFromVars(outcome.vars, config.versionField);
        version.current = next === null ? undefined : String(next);
      }
      setState(indexPendingFromVars(outcome.vars) ? 'savedPending' : 'saved');
      return;
    }
    // Core reports a concurrent save as a conflict — the text stays in the field so that nobody
    // loses their work; reloading fetches the foreign state.
    setState(isConflictError(outcome.error) ? 'conflict' : 'error');
  }, [
    config.saveActionId,
    config.idField,
    config.versionField,
    valueField,
    row,
    ctx,
    navigate,
    element.ref_name,
  ]);

  const onChange = useCallback(
    (next: string) => {
      setText(next);
      setState('dirty');
      const delay = config.saveDebounceMs ?? 2000;
      if (!config.saveActionId || delay <= 0) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), delay);
    },
    [config.saveDebounceMs, config.saveActionId, save]
  );

  // When leaving the page, still write out what is unsaved: a pending automatic save runs now
  // instead of being dropped (until 2026-12 the cleanup only cleared the timer, and the last
  // seconds of text were lost). Closing the tab asks first while something is unsaved.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    return () => {
      if (!timer.current) return;
      clearTimeout(timer.current);
      timer.current = null;
      void saveRef.current();
    };
  }, []);
  useWarnBeforeUnload(state === 'dirty' || state === 'saving' || state === 'error');

  // Links in the preview: title → row of the existing data → address (ADR 0225).
  const linkRows = titleRows?.rows ?? titleRows?.selectedRows ?? titleRows?.value;

  // `[[Title#` suggests the headings of the target note, `[[#` those of the own note.
  const headingsByTitle = useMemo(
    () =>
      headingsFromRows(
        linkRows,
        config.linkTitleField || 'title',
        config.linkHeadingsField || 'headings'
      ),
    [linkRows, config.linkTitleField, config.linkHeadingsField]
  );
  // Read via refs: the completion asks on every keystroke, and a new function per
  // render rebuilt the editor extensions every time.
  const completionData = useRef({ titles, headingsByTitle, text });
  completionData.current = { titles, headingsByTitle, text };
  const linkTitles = useCallback(() => completionData.current.titles, []);
  const linkHeadings = useCallback((title: string): readonly string[] => {
    const data = completionData.current;
    return title === ''
      ? markdownHeadings(data.text)
      : (data.headingsByTitle.get(title.toLowerCase()) ?? []);
  }, []);
  const resolveLink = useMemo(() => {
    if (!config.linkUrl || !Array.isArray(linkRows)) return undefined;
    const field = config.linkTitleField || 'title';
    const byTitle = new Map<string, Record<string, unknown>>();
    for (const r of linkRows) {
      if (!r || typeof r !== 'object') continue;
      const title = (r as Record<string, unknown>)[field];
      if (typeof title === 'string')
        byTitle.set(title.trim().toLowerCase(), r as Record<string, unknown>);
    }
    const template = config.linkUrl;
    return (title: string): string | null => {
      const target = byTitle.get(title.trim().toLowerCase());
      return target ? resolveRowTemplate(template, target) : null;
    };
  }, [config.linkUrl, config.linkTitleField, linkRows]);
  const openLink = useCallback(
    (url: string) =>
      void executeElementAction(
        { type: 'navigate', url },
        {
          ctx,
          navigate: (o) => navigate(o as never),
          ...(element.ref_name ? { source: element.ref_name } : {}),
        }
      ),
    [ctx, navigate, element.ref_name]
  );

  // Attachments (ADR 0226): upload, then insert `![[name]]` at the cursor position. The insertion
  // runs through the editor view so that it acts like typed text — onChange, autosave, undo.
  const viewRef = useRef<EditorView | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [upload, setUpload] = useState<UploadState>({ kind: 'idle' });
  const canAttach = Boolean(config.attachmentConnector && noteId && config.saveActionId);
  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!config.attachmentConnector || !noteId || files.length === 0) return;
      setUpload({ kind: 'uploading' });
      const embeds: string[] = [];
      try {
        for (const file of files) {
          const name = attachmentFileName(file, new Date());
          const result = await api.postFile<{ data?: { filename?: string } | null }>(
            `/api/apps/${appId}/knowledge/notes/${encodeURIComponent(noteId)}/attachments` +
              `?connector=${encodeURIComponent(config.attachmentConnector)}` +
              `&filename=${encodeURIComponent(name)}`,
            file
          );
          embeds.push(attachmentEmbed(result.data?.filename ?? name));
        }
        setUpload({ kind: 'idle' });
      } catch (err) {
        setUpload({
          kind: 'error',
          message: err instanceof Error ? apiErrorLine(err, t) : t('noteEditor.attachFailed'),
        });
      }
      if (embeds.length === 0) return;
      const view = viewRef.current;
      if (view) {
        const at = view.state.selection.main.head;
        // Each embed on a line of its own — two in a row otherwise stuck together.
        const vorher = at > 0 ? view.state.sliceDoc(at - 1, at) : '\n';
        const insert = `${vorher === '\n' ? '' : '\n'}${embeds.join('\n')}\n`;
        view.dispatch({
          changes: { from: at, insert },
          selection: { anchor: at + insert.length },
        });
        view.focus();
      } else {
        const insert = embeds.join('\n');
        onChange(`${latest.current}${latest.current.endsWith('\n') ? '' : '\n'}${insert}\n`);
      }
    },
    [appId, noteId, config.attachmentConnector, onChange, t]
  );
  // Stable for the editor extensions: a new handler per render rebuilt CodeMirror every time.
  const uploadRef = useRef(uploadFiles);
  uploadRef.current = uploadFiles;
  const onFiles = useCallback((files: File[]) => void uploadRef.current(files), []);
  const [viewReady, setViewReady] = useState(false);
  const onView = useCallback((view: EditorView | null) => {
    viewRef.current = view;
    setViewReady(view !== null);
  }, []);

  // `?section=<heading>` jumps to the section (Knowledge expansion M2): coming from a citation,
  // you used to land at the top of the note and had to search for the cited paragraph. Once per
  // note and section — otherwise every keystroke would pull the cursor back to the heading.
  const sectionParam = useResolvedTemplate('${params.section}');
  const section = sectionParam && !sectionParam.includes('${') ? sectionParam : '';
  const jumped = useRef('');
  useEffect(() => {
    const view = viewRef.current;
    if (!section || !noteId || !view) return;
    const key = `${noteId}|${section}`;
    if (jumped.current === key) return;
    const line = headingLineIndex(view.state.doc.toString(), section);
    if (line === null || line + 1 > view.state.doc.lines) return;
    jumped.current = key;
    const pos = view.state.doc.line(line + 1).from;
    view.dispatch({ selection: { anchor: pos } });
    // The heading to the top edge, not just somewhere into view.
    view.scrollDOM.scrollTop = view.lineBlockAt(pos).top;
  }, [section, noteId, text, viewReady]);

  // AI help (ADR 0343): text and selection at the moment of the click, accept as if typed.
  const getDoc = useCallback(() => {
    const view = viewRef.current;
    if (!view) return { doc: latest.current, from: 0, to: 0 };
    const { from, to } = view.state.selection.main;
    return { doc: view.state.doc.toString(), from, to };
  }, []);
  // “Vervollständigen” (complete, ADR 0351): first save what stands in the field — the proposal builds on the
  // saved version, and an unsaved remainder would otherwise stand only in the proposal.
  const propose = useCallback(
    async (body: string, reason: string): Promise<true | string> => {
      if (!config.proposeActionId || !noteId) return t('noteEditor.completeNoNote');
      if (state === 'dirty' || timer.current) await save();
      const params: Record<string, string> = { id: noteId, body_md: body, reason };
      if (version.current !== undefined) params['base_version'] = version.current;
      const outcome = await runElementServerActionDetailed(config.proposeActionId, {
        ctx,
        navigate,
        ...(element.ref_name ? { source: element.ref_name } : {}),
        extraParams: params,
        quiet: true,
        showsFailure: true,
      });
      return outcome.ok ? true : outcome.error || t('noteEditor.completeFailed');
    },
    [config.proposeActionId, noteId, state, save, ctx, navigate, element.ref_name, t]
  );
  const applyAssist = useCallback(
    (from: number, to: number, expected: string, insert: string): boolean => {
      const view = viewRef.current;
      const doc = view ? view.state.doc.toString() : latest.current;
      if (doc.slice(from, to) !== expected) return false;
      // Before the text goes in: the save it triggers has to carry the mark (ADR 0619).
      kiHilfe.current = true;
      setUebernommen(true);
      if (view) {
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
        });
        view.focus();
      } else {
        onChange(doc.slice(0, from) + insert + doc.slice(to));
      }
      return true;
    },
    [onChange]
  );

  // Phone: write and preview as tabs instead of two tall boxes on top of each other, and when
  // opening a note jump to the editor — before, the whole tree stood in front of it (visual check
  // 2026-10-04). From `md` on, everything stays side by side.
  const [mobileTab, setMobileTab] = useState<'write' | 'preview'>('write');
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!noteId) return;
    setMobileTab('write');
    if (typeof window === 'undefined' || !window.matchMedia?.('(max-width: 767px)').matches) return;
    // Only when the grid is settled: tree and buttons above still change their height on reloading,
    // an immediate scroll landed halfway (measured: 183 of ~550 px).
    const wartezeit = setTimeout(() => rootRef.current?.scrollIntoView({ block: 'start' }), 300);
    return () => clearTimeout(wartezeit);
  }, [noteId]);

  // `?focus=<ref_name>` (e.g. after “Anlegen” (create)) puts the cursor at the end of the opened note.
  const focusParam = useResolvedTemplate('${params.focus}');
  const focusKey = element.ref_name && focusParam === element.ref_name ? noteId : undefined;

  const status: Record<SaveState, string> = {
    idle: '',
    dirty: t('noteEditor.unsaved'),
    saving: t('noteEditor.saving'),
    saved: t('noteEditor.saved'),
    savedPending: t('noteEditor.savedPending'),
    conflict: t('noteEditor.conflict'),
    error: t('noteEditor.error'),
  };

  const height = config.height || '400px';
  const header = noteHeader(row, config);

  if (initialData.length === 0) {
    return (
      <div className="flex h-full min-h-[8rem] items-center justify-center rounded border border-dashed border-edge p-6 text-center text-sm text-content-muted">
        {config.emptyText || t('noteEditor.nothingSelected')}
      </div>
    );
  }

  const tabClass = (active: boolean) =>
    `px-3 py-1 rounded text-xs ${
      active ? 'bg-surface-muted text-content font-medium' : 'text-content-muted'
    }`;

  return (
    <div ref={rootRef} className="h-full flex flex-col gap-2 scroll-mt-16">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {(header.title || header.meta.length > 0 || header.isPrivate) && (
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            {header.title && (
              <span className="truncate text-sm font-semibold text-content">{header.title}</span>
            )}
            {header.meta.map((m) => (
              <span key={m} className="truncate text-content-muted">
                {m}
              </span>
            ))}
            {header.isPrivate && (
              <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-content-muted">
                🔒 {t('noteEditor.private')}
              </span>
            )}
          </div>
        )}
        {mitKiHilfe && (
          <span
            className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-content-muted"
            title={t('noteEditor.aiAssistedTitle')}
            data-testid="note-ai-assisted"
          >
            {t('noteEditor.aiAssisted')}
          </span>
        )}
        <span
          className={`ml-auto ${
            state === 'conflict' || state === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-gray-500 dark:text-gray-400'
          }`}
          role="status"
        >
          {status[state]}
        </span>
        {config.aiAssist && config.saveActionId && !config.readOnly && (
          <Suspense fallback={null}>
            <NoteAssist
              appId={appId}
              pageId={pageId}
              elementId={element.id}
              getDoc={getDoc}
              onApply={applyAssist}
              {...(config.proposeActionId && noteId ? { onPropose: propose } : {})}
            />
          </Suspense>
        )}
        {canAttach && (
          <>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={ATTACHMENT_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = ''; // the same file may be chosen once more
                void uploadFiles(files);
              }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={upload.kind === 'uploading'}
              title={t('noteEditor.attachHint')}
              className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
            >
              {upload.kind === 'uploading' ? t('noteEditor.attaching') : t('noteEditor.attach')}
            </button>
          </>
        )}
        {config.saveActionId && (
          <button
            type="button"
            onClick={() => void save()}
            disabled={state === 'saving'}
            className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            {t('noteEditor.save')}
          </button>
        )}
      </div>

      {upload.kind === 'error' && (
        <p className="text-xs text-red-600 dark:text-red-400" role="alert">
          {t('noteEditor.attachFailed')}: {upload.message}
        </p>
      )}

      {config.preview && (
        <div className="flex gap-1 md:hidden" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'write'}
            className={tabClass(mobileTab === 'write')}
            onClick={() => setMobileTab('write')}
          >
            {t('noteEditor.tabWrite')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'preview'}
            className={tabClass(mobileTab === 'preview')}
            onClick={() => setMobileTab('preview')}
          >
            {t('noteEditor.tabPreview')}
          </button>
        </div>
      )}

      <div
        className={
          config.preview ? 'grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 min-h-0' : 'flex-1 min-h-0'
        }
      >
        <div className={config.preview && mobileTab !== 'write' ? 'hidden md:block' : 'min-w-0'}>
          <Suspense fallback={<div className="text-sm text-gray-500">…</div>}>
            <MarkdownEditor
              value={text}
              onChange={onChange}
              height={height}
              linkTitles={linkTitles}
              linkHeadings={linkHeadings}
              toolbar={config.toolbar !== false}
              onSave={() => void save()}
              readOnly={config.readOnly === true}
              {...(focusKey ? { focusKey } : {})}
              {...(canAttach ? { onFiles } : {})}
              onView={onView}
            />
          </Suspense>
        </div>
        {config.preview && (
          <Suspense fallback={<div className="text-sm text-gray-500">…</div>}>
            {/* As tall as the editor and scrolling inside it — otherwise the preview grew with the note
                and dragged the whole grid row along (tree and list drifted out of view). */}
            <div
              className={`min-h-0 min-w-0 ${mobileTab !== 'preview' ? 'hidden md:block' : ''}`}
              style={{ height }}
            >
              <MarkdownPreview
                text={text}
                appId={appId}
                {...(section && noteId ? { section, sectionKey: noteId } : {})}
                {...(resolveLink ? { resolveLink, onOpenLink: openLink } : {})}
                {...(noteId ? { noteId } : {})}
                {...(config.attachmentConnector
                  ? { attachmentConnector: config.attachmentConnector }
                  : {})}
              />
            </div>
          </Suspense>
        )}
      </div>
    </div>
  );
}
