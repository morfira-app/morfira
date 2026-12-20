import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EditorView } from '@uiw/react-codemirror';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { jumpToLine, refreshLivePreview } from '../../markdown-editor/live-preview.js';
import { excerptOf, sectionText, textStats } from '../../markdown-editor/outline.js';
import { parseFrontmatter, setProperty } from '../../markdown-editor/frontmatter-model.js';
import { headingLineIndex, markdownHeadings } from '../../markdown-editor/wikilink-complete.js';
import { dictationInsert } from '../note-editor/note-dictation.js';
import {
  ATTACHMENT_ACCEPT,
  attachmentEmbed,
  attachmentFileName,
} from '../note-editor/NoteEditorElement.js';
import { useTranslation } from 'react-i18next';
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import {
  linkTargets,
  sectionTrail,
  type NotebookNote,
  type Sichtbarkeit,
} from './notebook-model.js';
import { headingsOf } from './notebook-restructure-model.js';
import { isMailFile } from './notebook-mail.js';
import { useSchliessenDaneben } from './use-schliessen-daneben.js';
import type { PendingMerge, SaveState } from './use-note-autosave.js';
import type { Draft } from './note-draft.js';

const MarkdownEditor = lazy(() => import('../../markdown-editor/MarkdownEditor.js'));
const MarkdownPreview = lazy(() => import('../note-editor/MarkdownPreview.js'));
const NoteAssist = lazy(() => import('../note-editor/NoteAssist.js'));
const NoteDictation = lazy(() => import('../note-editor/NoteDictation.js'));
const NotebookViewEmbed = lazy(() => import('./NotebookViewEmbed.js'));

interface Props {
  note: NotebookNote;
  text: string;
  onText: (value: string) => void;
  state: SaveState;
  readOnly: boolean;
  /** Titles of all pages — for `[[` and for links in the reading view. */
  titles: readonly { id: string; title: string; aliases?: readonly string[] }[];
  /** Newly created: title selected, so that you can type over it right away. */
  focusTitle: boolean;
  onSave: () => void;
  onOverwrite: () => void;
  onReload: () => void;
  onRename: (title: string) => Promise<void>;
  onMove: (folder: string) => Promise<void>;
  onVisibility: (v: Sichtbarkeit) => Promise<void>;
  /** Into the trash — with `true` including subpages (ADR 0524). */
  onDelete: (mitUnterseiten: boolean) => Promise<void>;
  /** Open a page — with `section` straight at the heading. */
  onOpen: (id: string, section?: string) => void;
  /** Create a page that a link points to which does not exist yet (ADR 0520). */
  onCreateLinked?: (title: string) => Promise<void>;
  /** Text of another page — for the preview card and embedded notes. */
  onPeek?: (id: string) => Promise<{ title: string; bodyMd: string } | null>;
  /** Tags of the notebook for `#` and the properties form. */
  tags?: readonly string[];
  /** Jumps to this heading as soon as the page is up; `key` triggers the same jump again. */
  /** With opening: jump to a heading or to a line (from 0). */
  jump?: { section?: string; line?: number; key: number } | null;
  /** Hands out what the sidebar can trigger in the editor. */
  onEditorApi?: (api: NotebookEditorApi | null) => void;
  /** Draft protection and merging (ADR 0520). */
  draft?: Draft | null;
  onRestoreDraft?: () => void;
  onDiscardDraft?: () => void;
  pendingMerge?: PendingMerge | null;
  onMerge?: () => void;
  mergedCount?: number;
  setApplier?: (f: ((value: string) => void) | null) => void;
  /** The page carries the mark “with AI help” (ADR 0619). */
  aiAssisted?: boolean;
  /** Text from the writing aid is about to go into the text — the next save marks the page. */
  onAiAssisted?: () => void;
  /** Who else has the page open at the moment (presence). */
  others?: readonly { username: string; editing: boolean }[];
  /** Comments on text passages (ADR 0521): deposited spots and the way to a new one. */
  commentQuotes?: readonly string[];
  onComment?: (quote: string) => void;
  onOpenComment?: (quote: string) => void;
  /** Favorite (ADR 0520) — without this entry there is no star. */
  favorite?: boolean;
  onFavorite?: () => void;
  sidebarOpen: boolean;
  /** Indent as a subpage (phase 3, ADR 0524: including subpages) — only if the notebook
   * may organize; `canIndent`/`canOutdent` say whether the step is possible. */
  canIndent?: boolean;
  canOutdent?: boolean;
  onIndent?: (delta: 1 | -1) => void;
  /** Subpages of the page (ADR 0524) — with them the trash asks first. */
  subpages?: number;
  /**
   * Mails dragged into the text (ADR 0525): they become notes of their own, and `insert`
   * then sets the links at the caret — the text of the mail does not land in this page.
   */
  onMailFiles?: (files: File[], insert: (text: string) => void) => void;
  onToggleSidebar: () => void;
  /**
   * Hide sections and pages so that the page has the width.
   * Only from `lg` — narrower, only one column stands there anyway.
   */
  navHidden?: boolean;
  onToggleNav?: () => void;
  appId: number;
  pageId: number;
  elementId: number;
  /** AI help in the text (ADR 0343/0385) — only with `aiAssist` on the element. */
  aiAssist?: boolean;
  /** Attachments through this connector (ADR 0226/0385); without it no uploading, embeds stay text. */
  attachmentConnector?: string;
  /** Responsibility and review deadline (Core ADR-061). */
  onStewardship?: (v: {
    stewardUser?: string;
    stewardGroup?: string;
    reviewIntervalDays?: number | null;
  }) => Promise<void>;
  onClaim?: () => Promise<void>;
  /** “Vervollständigen” (complete) of the AI help: the completed text as a proposal (Core ADR-057). */
  onPropose?: (body: string, reason: string) => Promise<true | string>;
  /** Merging and splitting out (ADR 0505) — only where the notebook may tidy up. */
  onRestructure?: (mode: 'merge' | 'extract') => void;
  /** Move into another area (ADR 0506) — only if the app names targets. */
  onMoveCollection?: () => void;
  /** Back and forward in the notebook (ADR 0523) — without this entry no buttons. */
  nav?: { canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void };
  /** Parent pages for the path in the page header, from outside in (ADR 0523). */
  parents?: readonly { id: string; title: string }[];
  /** A section in the path was clicked; `null` = top level. */
  onSection?: (path: string | null) => void;
}

type LiveViewRenderer = NonNullable<
  Parameters<typeof import('../../markdown-editor/MarkdownEditor.js').default>[0]['livePreview']
>['renderView'];

/** What the sidebar can trigger in the editor. */
export interface NotebookEditorApi {
  /** Jump to a line (from 0). */
  jumpToLine: (line: number) => void;
  /**
   * Rewrite the text of the open page (ADR 0529: icon from the context menu) — through the editor,
   * so that undo still works there and the caret stays in its place.
   */
  changeText: (change: (text: string) => string) => void;
}

type Modus = 'write' | 'read' | 'source';

const MODUS_KEY = 'morfira-notebook-mode';
const BREITE_KEY = 'morfira-notebook-width';

function gemerkteBreite(): boolean {
  try {
    return window.localStorage.getItem(BREITE_KEY) !== 'full';
  } catch {
    return true;
  }
}

function gemerkterModus(): Modus {
  try {
    const m = window.localStorage.getItem(MODUS_KEY);
    return m === 'read' || m === 'source' ? m : 'write';
  } catch {
    return 'write';
  }
}

const datum = (v: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/**
 * A page of the notebook (ADR 0380): the title is part of the page and is changed there, below it
 * section and state, all rarer controls behind “⋯”. Writing happens in the existing editor;
 * “Lesen” (read) shows the same page formatted — no longer both side by side.
 */
export default function NotebookPage(p: Props) {
  const { t } = useTranslation();
  const [titel, setTitel] = useState(p.note.title);
  const [modus, setModus] = useState<Modus>(gemerkterModus);
  const [menue, setMenue] = useState(false);
  const menueKnopf = useRef<HTMLButtonElement | null>(null);
  const menueFlaeche = useRef<HTMLDivElement | null>(null);
  const menueZu = useCallback(() => setMenue(false), []);
  useSchliessenDaneben(menue, menueZu, [menueKnopf, menueFlaeche]);
  const [verschieben, setVerschieben] = useState<string | null>(null);
  const [loeschen, setLoeschen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const titelFeld = useRef<HTMLInputElement | null>(null);
  const [zustaendig, setZustaendig] = useState<{
    user: string;
    group: string;
    tage: string;
  } | null>(null);
  const [laedtHoch, setLaedtHoch] = useState(false);
  const [lesebreite, setLesebreite] = useState(gemerkteBreite);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const dateiFeld = useRef<HTMLInputElement | null>(null);
  const confirm = useConfirm();

  useEffect(() => {
    setTitel(p.note.title);
    setMenue(false);
    setVerschieben(null);
    setLoeschen(false);
    setFehler(null);
    setHinweis(null);
  }, [p.note.id, p.note.title]);

  // A short hint (copied, merged in) disappears by itself.
  useEffect(() => {
    if (!hinweis) return;
    const timer = setTimeout(() => setHinweis(null), 4000);
    return () => clearTimeout(timer);
  }, [hinweis]);
  const eingearbeitet = p.mergedCount ?? 0;
  useEffect(() => {
    if (eingearbeitet > 0) setHinweis(t('notebook.mergedAuto'));
  }, [eingearbeitet, t]);

  useEffect(() => {
    if (p.focusTitle) titelFeld.current?.select();
  }, [p.focusTitle, p.note.id]);

  const wechselModus = (m: Modus) => {
    setModus(m);
    try {
      window.localStorage.setItem(MODUS_KEY, m);
    } catch {
      /* without storage it stays with the session value */
    }
  };

  // Titles and aliases (Core ADR-076): `[[KS]]` opens the page that carries `aliases: [KS]`.
  const nachTitel = useMemo(() => linkTargets(p.titles), [p.titles]);
  const titelListe = useMemo(() => p.titles.map((e) => e.title), [p.titles]);
  const linkTitles = useMemo(() => () => titelListe, [titelListe]);
  // Titles and aliases that an unlinked occurrence in the text could point to — a fixed list,
  // so that the search pattern is not rebuilt on every keystroke.
  const erwaehnbar = useMemo(
    () => p.titles.flatMap((e) => [e.title, ...(e.aliases ?? [])]),
    [p.titles]
  );
  const schreibt = (modus === 'write' || modus === 'source') && !p.readOnly;
  const { onOpen, onCreateLinked, onPeek, readOnly } = p;
  const eigenerTitel = p.note.title.trim().toLowerCase();

  const springe = useCallback((line: number) => {
    const view = viewRef.current;
    if (view) jumpToLine(view, line);
  }, []);
  const springeZu = useCallback((section: string) => {
    const view = viewRef.current;
    if (!view) return false;
    const line = headingLineIndex(view.state.doc.toString(), section);
    if (line === null) return false;
    jumpToLine(view, line);
    return true;
  }, []);

  const aendere = useCallback((change: (text: string) => string) => {
    const view = viewRef.current;
    const alt = view ? view.state.doc.toString() : textRef.current;
    const neu = change(alt);
    if (neu === alt) return;
    if (!view) {
      onTextRef.current(neu);
      return;
    }
    // Replace only the changed excerpt — otherwise the caret would land at the start of the text.
    let von = 0;
    while (von < alt.length && von < neu.length && alt[von] === neu[von]) von++;
    let ende = 0;
    while (
      ende < alt.length - von &&
      ende < neu.length - von &&
      alt[alt.length - 1 - ende] === neu[neu.length - 1 - ende]
    )
      ende++;
    view.dispatch({
      changes: { from: von, to: alt.length - ende, insert: neu.slice(von, neu.length - ende) },
      userEvent: 'input',
    });
  }, []);

  const { onEditorApi } = p;
  useEffect(() => {
    onEditorApi?.({ jumpToLine: springe, changeText: aendere });
    return () => onEditorApi?.(null);
  }, [onEditorApi, springe, aendere]);

  // A jump that came with opening: execute as soon as editor and text of the page are there.
  const sprungErledigt = useRef(0);
  const { jump } = p;
  const textDa = p.text !== '';
  useEffect(() => {
    if (!jump || sprungErledigt.current === jump.key || !textDa) return;
    // The editor is loaded later: if it is not there in the first frame, wait a few more frames
    // (about a second) — without that, a jump from the tasks would be lost on first opening.
    let frame = 0;
    let versuche = 60;
    const versuch = () => {
      let ok = false;
      if (jump.line !== undefined) {
        if (viewRef.current) {
          springe(jump.line);
          ok = true;
        }
      } else if (jump.section !== undefined) ok = springeZu(jump.section);
      if (ok) sprungErledigt.current = jump.key;
      else if (--versuche > 0 && !viewRef.current) frame = requestAnimationFrame(versuch);
    };
    frame = requestAnimationFrame(versuch);
    return () => cancelAnimationFrame(frame);
  }, [jump, textDa, modus, springe, springeZu, p.note.id]);

  const oeffneVerweis = useCallback(
    (title: string, section?: string) => {
      const key = title.trim().toLowerCase();
      // `[[#Section]]` and a link to the own page stay here.
      if (!key || key === eigenerTitel) {
        if (section) springeZu(section);
        return;
      }
      const id = nachTitel.get(key);
      if (id) {
        onOpen(id, section);
        return;
      }
      if (readOnly || !onCreateLinked) return;
      void (async () => {
        const ja = await confirm({
          title: t('notebook.createLinkedTitle'),
          text: t('notebook.createLinkedText', { title: title.trim() }),
          confirmLabel: t('notebook.createLinked'),
          tone: 'neutral',
        });
        if (!ja) return;
        try {
          await onCreateLinked(title.trim());
        } catch (err) {
          setFehler(apiErrorLine(err, t));
        }
      })();
    },
    [eigenerTitel, nachTitel, onOpen, onCreateLinked, readOnly, confirm, t, springeZu]
  );

  // Attachments as displayable addresses, fetched once per page and released on leaving.
  const anhaenge = useRef(new Map<string, Promise<string | null>>());
  const { appId, attachmentConnector } = p;
  const noteId = p.note.id;
  useEffect(() => {
    const karte = anhaenge.current;
    return () => {
      for (const eintrag of karte.values()) {
        void eintrag.then((url) => {
          if (url) URL.revokeObjectURL(url);
        });
      }
      karte.clear();
    };
  }, [noteId]);
  const resolveAttachment = useCallback(
    (name: string): Promise<string | null> => {
      if (!attachmentConnector) return Promise.resolve(null);
      const bekannt = anhaenge.current.get(name);
      if (bekannt) return bekannt;
      const lauf = api
        .getBlob(
          `/api/apps/${appId}/knowledge/notes/${encodeURIComponent(noteId)}/attachments/` +
            `${encodeURIComponent(name)}?connector=${encodeURIComponent(attachmentConnector)}`
        )
        .then(
          (blob) => URL.createObjectURL(blob),
          () => null
        );
      anhaenge.current.set(name, lauf);
      return lauf;
    },
    [appId, noteId, attachmentConnector]
  );

  const previewLink = useCallback(
    async (title: string) => {
      const id = nachTitel.get(title.trim().toLowerCase());
      const seite = id && onPeek ? await onPeek(id) : null;
      return seite ? { title: seite.title, excerpt: excerptOf(seite.bodyMd) } : null;
    },
    [nachTitel, onPeek]
  );

  // An embedded note (`![[Title]]`, `![[Title#Section]]`): its text, shown as read.
  const renderNote = useCallback(
    (into: HTMLElement, title: string, section: string) => {
      const id = nachTitel.get(title.trim().toLowerCase());
      if (!id || !onPeek) {
        into.textContent = t('noteEditor.missingLink');
        return () => undefined;
      }
      const root = createRoot(into);
      let offen = true;
      void onPeek(id).then((seite) => {
        if (!offen) return;
        if (!seite) {
          into.textContent = t('noteEditor.missingLink');
          return;
        }
        root.render(
          <Suspense fallback={null}>
            <MarkdownPreview
              plain
              text={section ? sectionText(seite.bodyMd, section) : seite.bodyMd}
            />
          </Suspense>
        );
      });
      return () => {
        offen = false;
        // Do not tear down in the middle of a render of the page.
        setTimeout(() => root.unmount(), 0);
      };
    },
    [nachTitel, onPeek, t]
  );

  // Live data from an app (`morfira-ansicht` block): a table at the place of the block.
  const renderView = useCallback(
    (
      into: HTMLElement,
      spec: Parameters<NonNullable<LiveViewRenderer>>[1],
      pick: (view: string) => void
    ) => {
      const root = createRoot(into);
      root.render(
        <Suspense fallback={null}>
          <NotebookViewEmbed appId={appId} spec={spec} {...(readOnly ? {} : { onPick: pick })} />
        </Suspense>
      );
      return () => {
        setTimeout(() => root.unmount(), 0);
      };
    },
    [appId, readOnly]
  );

  // Commented spots: read through a reference and redrawn on change — the editor
  // is not rebuilt for that.
  const { onComment, onOpenComment, commentQuotes } = p;
  const zitateRef = useRef<readonly string[]>(commentQuotes ?? []);
  const zitatSchluessel = (commentQuotes ?? []).join('\u0000');
  useEffect(() => {
    zitateRef.current = commentQuotes ?? [];
    const view = viewRef.current;
    if (view) refreshLivePreview(view);
    // The content is compared, not the identity of the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zitatSchluessel, modus]);

  const schlagworte = p.tags;
  const tagListe = useMemo(() => () => schlagworte ?? [], [schlagworte]);
  const eigeneUeberschriften = p.text;
  const linkHeadings = useMemo(
    () => (title: string) => (title.trim() === '' ? markdownHeadings(eigeneUeberschriften) : []),
    [eigeneUeberschriften]
  );
  const kannAnhaengeZeigen = Boolean(attachmentConnector);
  const livePreview = useMemo(
    () => ({
      titleHeading: p.note.title,
      // Whoever may not write, reads — even if “Schreiben” (write) was remembered last.
      reading: modus === 'read' || readOnly,
      readableWidth: lesebreite,
      canToggleTasks: !readOnly,
      ...(readOnly ? {} : { mentionTitles: () => erwaehnbar }),
      onOpenLink: oeffneVerweis,
      linkExists: (title: string) => {
        const key = title.trim().toLowerCase();
        return key === eigenerTitel || nachTitel.has(key);
      },
      ...(onPeek ? { previewLink, renderNote } : {}),
      renderView,
      commentQuotes: () => zitateRef.current,
      ...(onComment ? { onComment } : {}),
      ...(onOpenComment ? { onOpenComment } : {}),
      ...(kannAnhaengeZeigen ? { resolveAttachment } : {}),
      propertySuggestions: (key: string) =>
        /^(tags|schlagworte)$/i.test(key) ? (schlagworte ?? []) : [],
    }),
    [
      p.note.title,
      modus,
      lesebreite,
      readOnly,
      erwaehnbar,
      oeffneVerweis,
      eigenerTitel,
      nachTitel,
      onPeek,
      previewLink,
      renderNote,
      renderView,
      onComment,
      onOpenComment,
      kannAnhaengeZeigen,
      resolveAttachment,
      schlagworte,
    ]
  );

  // Text from outside (merged version, restored draft) enters the editor as the smallest change —
  // the caret stays where it was, and undo knows the step.
  const { setApplier } = p;
  const onTextRef = useRef(p.onText);
  const textRef = useRef(p.text);
  useEffect(() => {
    onTextRef.current = p.onText;
    textRef.current = p.text;
  }, [p.onText, p.text]);
  useEffect(() => {
    if (!setApplier) return;
    setApplier((value: string) => {
      const view = viewRef.current;
      if (!view) {
        onTextRef.current(value);
        return;
      }
      const alt = view.state.doc.toString();
      if (alt === value) return;
      let von = 0;
      const grenze = Math.min(alt.length, value.length);
      while (von < grenze && alt[von] === value[von]) von += 1;
      let hinten = 0;
      while (
        hinten < grenze - von &&
        alt[alt.length - 1 - hinten] === value[value.length - 1 - hinten]
      )
        hinten += 1;
      view.dispatch({
        changes: {
          from: von,
          to: alt.length - hinten,
          insert: value.slice(von, value.length - hinten),
        },
        userEvent: 'input',
      });
    });
    return () => setApplier(null);
  }, [setApplier]);

  const statistik = useMemo(() => textStats(p.text), [p.text]);
  const hatKopf = useMemo(() => parseFrontmatter(p.text) !== null, [p.text]);

  const versuche = async (f: () => Promise<void>) => {
    setFehler(null);
    try {
      await f();
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    }
  };

  // ── Attachments and AI help (phase 6, ADR 0385) — the same routes as the note editor ────────
  const kannAnhaengen = Boolean(p.attachmentConnector) && !p.readOnly;
  // Insert text at the caret, as if typed (links to filed mails, ADR 0525).
  const einfuegenAnMarke = useCallback(
    (text: string) => {
      if (!text) return;
      const view = viewRef.current;
      if (!view) {
        p.onText(`${p.text}${p.text.endsWith('\n') ? '' : '\n'}${text}\n`);
        return;
      }
      const at = view.state.selection.main.head;
      view.dispatch({
        changes: { from: at, insert: text },
        selection: { anchor: at + text.length },
        userEvent: 'input',
      });
      view.focus();
    },
    [p]
  );
  const hochladen = useCallback(
    async (alle: File[]) => {
      const mails = p.onMailFiles ? alle.filter(isMailFile) : [];
      if (mails.length > 0) p.onMailFiles?.(mails, einfuegenAnMarke);
      const dateien = alle.filter((f) => !mails.includes(f));
      if (!p.attachmentConnector || dateien.length === 0) return;
      setLaedtHoch(true);
      setFehler(null);
      const einbettungen: string[] = [];
      try {
        for (const datei of dateien) {
          const name = attachmentFileName(datei, new Date());
          const res = await api.postFile<{ data?: { filename?: string } | null }>(
            `/api/apps/${p.appId}/knowledge/notes/${encodeURIComponent(p.note.id)}/attachments` +
              `?connector=${encodeURIComponent(p.attachmentConnector)}` +
              `&filename=${encodeURIComponent(name)}`,
            datei
          );
          einbettungen.push(attachmentEmbed(res.data?.filename ?? name));
        }
      } catch (err) {
        setFehler(err instanceof Error ? apiErrorLine(err, t) : t('noteEditor.attachFailed'));
      } finally {
        setLaedtHoch(false);
      }
      if (einbettungen.length === 0) return;
      const view = viewRef.current;
      const einfuegen = `${einbettungen.join('\n')}\n`;
      if (view) {
        const at = view.state.selection.main.head;
        const vorher = at > 0 ? view.state.sliceDoc(at - 1, at) : '\n';
        const text = `${vorher === '\n' ? '' : '\n'}${einfuegen}`;
        view.dispatch({
          changes: { from: at, insert: text },
          selection: { anchor: at + text.length },
        });
        view.focus();
      } else {
        p.onText(`${p.text}${p.text.endsWith('\n') ? '' : '\n'}${einfuegen}`);
      }
    },
    [p, t, einfuegenAnMarke]
  );
  const hochladenRef = useRef(hochladen);
  useEffect(() => {
    hochladenRef.current = hochladen;
  }, [hochladen]);
  const onFiles = useCallback((dateien: File[]) => void hochladenRef.current(dateien), []);
  const getDoc = useCallback(() => {
    const view = viewRef.current;
    if (!view) return { doc: p.text, from: 0, to: 0 };
    const { from, to } = view.state.selection.main;
    return { doc: view.state.doc.toString(), from, to };
  }, [p.text]);
  const applyAssist = useCallback(
    (from: number, to: number, expected: string, insert: string): boolean => {
      const view = viewRef.current;
      const doc = view ? view.state.doc.toString() : p.text;
      if (doc.slice(from, to) !== expected) return false;
      // Before the text goes in: the save it triggers has to carry the mark (ADR 0619).
      p.onAiAssisted?.();
      if (view) {
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
        });
        view.focus();
      } else {
        p.onText(doc.slice(0, from) + insert + doc.slice(to));
      }
      return true;
    },
    [p]
  );

  // Passing on (ADR 0520): the building block for it is loaded only on the first use.
  const ausgabe = async (art: 'rich' | 'link' | 'md' | 'print') => {
    setMenue(false);
    setFehler(null);
    try {
      const out = await import('./note-output.js');
      if (art === 'md') out.downloadNote(p.text, p.note.title);
      else if (art === 'print') out.printNote(p.text, p.note.title);
      else {
        const ok =
          art === 'rich' ? await out.copyNoteRich(p.text, p.note.title) : await out.copyNoteLink();
        if (ok) setHinweis(t('notebook.copied'));
        else setFehler(t('notebook.copyFailed'));
      }
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    }
  };
  const breiteUmschalten = () => {
    setMenue(false);
    const next = !lesebreite;
    setLesebreite(next);
    try {
      window.localStorage.setItem(BREITE_KEY, next ? 'readable' : 'full');
    } catch {
      /* without storage it stays with the session value */
    }
  };
  const eigenschaftenAnlegen = () => {
    setMenue(false);
    if (hatKopf) return;
    const neu = setProperty(p.text, 'tags', []);
    const view = viewRef.current;
    if (view) {
      view.dispatch({
        changes: { from: 0, insert: neu.slice(0, neu.length - p.text.length) },
        userEvent: 'input',
      });
    } else p.onText(neu);
  };
  const slashExtras = useMemo(
    () => [
      ...(kannAnhaengen
        ? [
            {
              id: 'attach',
              label: t('noteEditor.attach'),
              keywords: 'attach file image bild datei',
              run: () => dateiFeld.current?.click(),
            },
          ]
        : []),
    ],
    [kannAnhaengen, t]
  );

  // Dictation (ADR 0522): the text arrives at the caret, as if typed — undo takes it back.
  const setzeDiktat = useCallback((text: string) => {
    const view = viewRef.current;
    if (!view) {
      const alt = onTextRef.current;
      alt(`${textRef.current}${dictationInsert(textRef.current, text)}`);
      return;
    }
    const { from, to } = view.state.selection.main;
    const insert = dictationInsert(view.state.sliceDoc(Math.max(0, from - 1), from), text);
    if (!insert) return;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      scrollIntoView: true,
      userEvent: 'input',
    });
    view.focus();
  }, []);

  const umbenennen = () => {
    const neu = titel.trim();
    if (!neu || neu === p.note.title) {
      setTitel(p.note.title);
      return;
    }
    void versuche(() => p.onRename(neu));
  };

  const status: Record<SaveState, string> = {
    idle: '',
    dirty: t('noteEditor.unsaved'),
    saving: t('noteEditor.saving'),
    saved: t('noteEditor.saved'),
    savedPending: t('noteEditor.savedPending'),
    conflict: t('noteEditor.conflict'),
    error: t('noteEditor.error'),
  };

  const menuePunkt = 'block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted';
  const navKnopf =
    'rounded px-1.5 py-1 text-base leading-none text-content-muted hover:bg-surface-muted hover:text-content disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent';
  const reiter = (aktiv: boolean) =>
    `rounded px-2 py-0.5 text-xs ${aktiv ? 'bg-surface-muted font-medium text-content' : 'text-content-muted hover:text-content'}`;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="notebook-page">
      <div className="border-b border-edge px-4 pb-2 pt-3">
        <div className="flex items-start gap-2">
          {p.onToggleNav && (
            <button
              type="button"
              data-testid="notebook-toggle-nav"
              aria-pressed={p.navHidden === true}
              onClick={p.onToggleNav}
              title={p.navHidden ? t('notebook.navShow') : t('notebook.navHide')}
              aria-label={p.navHidden ? t('notebook.navShow') : t('notebook.navHide')}
              className="mt-0.5 hidden shrink-0 rounded p-1 text-content-muted hover:bg-surface-muted hover:text-content md:mt-1 lg:inline-flex"
            >
              {p.navHidden ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
          {p.nav && (
            <span className="flex shrink-0 items-center pt-0.5 md:pt-1">
              <button
                type="button"
                data-testid="notebook-back"
                disabled={!p.nav.canBack}
                onClick={p.nav.onBack}
                title={t('notebook.back')}
                aria-label={t('notebook.back')}
                className={navKnopf}
              >
                ←
              </button>
              <button
                type="button"
                data-testid="notebook-forward"
                disabled={!p.nav.canForward}
                onClick={p.nav.onForward}
                title={t('notebook.forward')}
                aria-label={t('notebook.forward')}
                className={navKnopf}
              >
                →
              </button>
            </span>
          )}
          <input
            ref={titelFeld}
            value={titel}
            onChange={(e) => setTitel(e.target.value)}
            onBlur={umbenennen}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                setTitel(p.note.title);
                e.currentTarget.blur();
              }
            }}
            readOnly={p.readOnly}
            aria-label={t('notebook.title')}
            data-testid="notebook-title"
            className="min-w-0 flex-1 rounded bg-transparent px-1 text-lg font-semibold text-content outline-none focus:bg-surface-muted md:text-xl"
          />
          <div className="relative flex shrink-0 items-center gap-1">
            {p.onFavorite && (
              <button
                type="button"
                aria-pressed={p.favorite === true}
                data-testid="notebook-favorite"
                title={p.favorite ? t('notebook.favoriteRemove') : t('notebook.favoriteAdd')}
                aria-label={p.favorite ? t('notebook.favoriteRemove') : t('notebook.favoriteAdd')}
                onClick={p.onFavorite}
                className={`rounded px-1.5 py-1 text-base leading-none hover:bg-surface-muted ${
                  p.favorite ? 'text-amber-500' : 'text-content-muted'
                }`}
              >
                {p.favorite ? '★' : '☆'}
              </button>
            )}
            {/* Icon instead of label (ADR 0529): the text “Leiste ausblenden” (hide bar) took the width
            from the title. Open comments stand as a number on the icon, so that a closed bar does not
            hide them. */}
            <button
              type="button"
              onClick={p.onToggleSidebar}
              aria-pressed={p.sidebarOpen}
              data-testid="notebook-sidebar-toggle"
              aria-label={p.sidebarOpen ? t('notebook.sidebarHide') : t('notebook.sidebarShow')}
              title={`${p.sidebarOpen ? t('notebook.sidebarHide') : t('notebook.sidebarShow')} — ${t('notebook.sidebarHint')}`}
              className={`relative rounded px-1.5 py-1 hover:bg-surface-muted ${
                p.sidebarOpen ? 'text-content' : 'text-content-muted'
              }`}
            >
              {p.sidebarOpen ? (
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
              )}
              {!p.sidebarOpen && (p.note.openComments ?? 0) > 0 && (
                <span
                  data-testid="notebook-sidebar-comments"
                  className="absolute -right-0.5 -top-0.5 min-w-[1rem] rounded-full bg-accent px-1 text-[10px] font-medium leading-4 text-accent-contrast"
                >
                  {p.note.openComments}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-label={t('notebook.more')}
              aria-expanded={menue}
              data-testid="notebook-menu"
              ref={menueKnopf}
              onClick={() => setMenue((m) => !m)}
              className="rounded px-2 py-1 text-lg leading-none text-content-muted hover:bg-surface-muted"
            >
              ⋯
            </button>
            {menue && (
              <div
                ref={menueFlaeche}
                data-testid="notebook-menu-panel"
                className="absolute right-0 top-full z-20 mt-1 max-h-[70vh] w-60 overflow-y-auto rounded border border-edge bg-surface py-1 shadow-lg"
              >
                <button
                  type="button"
                  className={menuePunkt}
                  data-testid="notebook-menu-copy-link"
                  onClick={() => void ausgabe('link')}
                >
                  {t('notebook.copyLink')}
                </button>
                <button
                  type="button"
                  className={menuePunkt}
                  data-testid="notebook-menu-copy-rich"
                  onClick={() => void ausgabe('rich')}
                >
                  {t('notebook.copyRich')}
                </button>
                <button
                  type="button"
                  className={menuePunkt}
                  data-testid="notebook-menu-print"
                  onClick={() => void ausgabe('print')}
                >
                  {t('notebook.print')}
                </button>
                <button
                  type="button"
                  className={menuePunkt}
                  data-testid="notebook-menu-download"
                  onClick={() => void ausgabe('md')}
                >
                  {t('notebook.downloadMd')}
                </button>
                <button
                  type="button"
                  className={menuePunkt}
                  data-testid="notebook-menu-width"
                  onClick={breiteUmschalten}
                >
                  {lesebreite ? t('notebook.widthFull') : t('notebook.widthReadable')}
                </button>
                {!p.readOnly && <div className="my-1 border-t border-edge" />}
                {!p.readOnly && !hatKopf && (
                  <button
                    type="button"
                    className={menuePunkt}
                    data-testid="notebook-menu-properties"
                    onClick={eigenschaftenAnlegen}
                  >
                    {t('notebook.addProperties')}
                  </button>
                )}
                {!p.readOnly && (
                  <button
                    type="button"
                    className={menuePunkt}
                    onClick={() => {
                      setMenue(false);
                      setVerschieben(p.note.folder ?? '');
                    }}
                  >
                    {t('notebook.move')}
                  </button>
                )}
                {!p.readOnly && p.onStewardship && (
                  <button
                    type="button"
                    className={menuePunkt}
                    onClick={() => {
                      setMenue(false);
                      setZustaendig({
                        user: p.note.ownStewardUser ?? '',
                        group: p.note.ownStewardGroup ?? '',
                        tage: p.note.ownReviewIntervalDays
                          ? String(p.note.ownReviewIntervalDays)
                          : '',
                      });
                    }}
                  >
                    {t('notebook.stewardship')}
                  </button>
                )}
                {p.onIndent && p.canIndent && (
                  <button
                    type="button"
                    className={menuePunkt}
                    onClick={() => {
                      setMenue(false);
                      p.onIndent?.(1);
                    }}
                  >
                    {t('notebook.indent')}
                  </button>
                )}
                {p.onIndent && p.canOutdent && (
                  <button
                    type="button"
                    className={menuePunkt}
                    onClick={() => {
                      setMenue(false);
                      p.onIndent?.(-1);
                    }}
                  >
                    {t('notebook.outdent')}
                  </button>
                )}
                {!p.readOnly && (
                  <button
                    type="button"
                    className={menuePunkt}
                    onClick={() => {
                      setMenue(false);
                      void versuche(() =>
                        p.onVisibility(p.note.visibility === 'private' ? 'shared' : 'private')
                      );
                    }}
                  >
                    {p.note.visibility === 'private'
                      ? t('notebook.share')
                      : t('notebook.makePrivate')}
                  </button>
                )}
                {p.onMoveCollection && (
                  <button
                    type="button"
                    className={menuePunkt}
                    data-testid="notebook-menu-move-collection"
                    onClick={() => {
                      setMenue(false);
                      p.onMoveCollection?.();
                    }}
                  >
                    {t('notebook.moveAreaMenu')}
                  </button>
                )}
                {p.onRestructure && (
                  <button
                    type="button"
                    className={menuePunkt}
                    data-testid="notebook-menu-merge"
                    onClick={() => {
                      setMenue(false);
                      p.onRestructure?.('merge');
                    }}
                  >
                    {t('notebook.mergeMenu')}
                  </button>
                )}
                {p.onRestructure && headingsOf(p.text).length > 0 && (
                  <button
                    type="button"
                    className={menuePunkt}
                    data-testid="notebook-menu-extract"
                    onClick={() => {
                      setMenue(false);
                      p.onRestructure?.('extract');
                    }}
                  >
                    {t('notebook.extractMenu')}
                  </button>
                )}
                {!p.readOnly && (
                  <button
                    type="button"
                    className={`${menuePunkt} text-red-600 dark:text-red-400`}
                    onClick={() => {
                      setMenue(false);
                      setLoeschen(true);
                    }}
                  >
                    {t('notebook.delete')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-content-muted">
          <nav
            aria-label={t('notebook.breadcrumb')}
            data-testid="notebook-breadcrumb"
            className="flex min-w-0 flex-wrap items-center gap-x-1"
          >
            {(() => {
              const glieder: { key: string; name: string; los?: () => void }[] = [
                ...(p.note.folder
                  ? sectionTrail(p.note.folder).map((s) => ({
                      key: `s:${s.path}`,
                      name: s.name,
                      ...(p.onSection ? { los: () => p.onSection?.(s.path) } : {}),
                    }))
                  : [
                      {
                        key: 's:',
                        name: t('notebook.topLevel'),
                        ...(p.onSection ? { los: () => p.onSection?.(null) } : {}),
                      },
                    ]),
                ...(p.parents ?? []).map((e) => ({
                  key: `p:${e.id}`,
                  name: e.title,
                  los: () => p.onOpen(e.id),
                })),
              ];
              return glieder.map((g, i) => (
                <span key={g.key} className="flex min-w-0 items-center gap-x-1">
                  {i > 0 && <span aria-hidden="true">›</span>}
                  {g.los ? (
                    <button
                      type="button"
                      onClick={g.los}
                      className="truncate rounded hover:text-content hover:underline"
                    >
                      {g.name}
                    </button>
                  ) : (
                    <span className="truncate">{g.name}</span>
                  )}
                </span>
              ));
            })()}
          </nav>
          {p.note.updatedAt && (
            <span>{t('notebook.changed', { when: datum(p.note.updatedAt) })}</span>
          )}
          {p.note.owner && <span>{p.note.owner}</span>}
          {p.note.visibility === 'private' && <span>🔒 {t('noteEditor.private')}</span>}
          {p.note.stewardshipLabel && <span>{p.note.stewardshipLabel}</span>}
          {p.note.citationLabel && <span>{p.note.citationLabel}</span>}
          {(p.aiAssisted ?? p.note.aiAssisted) && (
            <span
              className="rounded bg-surface-muted px-1.5 py-0.5"
              title={t('noteEditor.aiAssistedTitle')}
              data-testid="note-ai-assisted"
            >
              {t('noteEditor.aiAssisted')}
            </span>
          )}
          <span className="ml-auto flex items-center gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={modus === 'write'}
              className={reiter(modus === 'write')}
              onClick={() => wechselModus('write')}
            >
              {t('notebook.write')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modus === 'read'}
              className={reiter(modus === 'read')}
              onClick={() => wechselModus('read')}
            >
              {t('notebook.read')}
            </button>
            {!p.readOnly && (
              <button
                type="button"
                role="tab"
                aria-selected={modus === 'source'}
                className={reiter(modus === 'source')}
                onClick={() => wechselModus('source')}
                title={t('notebook.sourceHint')}
              >
                {t('notebook.source')}
              </button>
            )}
          </span>
          {statistik.words > 0 && (
            <span data-testid="notebook-stats">
              {t('notebook.stats', { count: statistik.words, minutes: statistik.minutes })}
            </span>
          )}
          {(p.others ?? []).length > 0 && (
            <span
              data-testid="notebook-presence"
              className="rounded-full bg-surface-muted px-2 py-0.5 text-content"
            >
              {(p.others ?? []).some((o) => o.editing)
                ? t('notebook.presenceEditing', {
                    names: (p.others ?? [])
                      .filter((o) => o.editing)
                      .map((o) => o.username)
                      .join(', '),
                  })
                : t('notebook.presenceOpen', {
                    names: (p.others ?? []).map((o) => o.username).join(', '),
                  })}
            </span>
          )}
          {kannAnhaengen && (
            <input
              ref={dateiFeld}
              type="file"
              multiple
              accept={ATTACHMENT_ACCEPT}
              className="hidden"
              data-testid="notebook-file-input"
              onChange={(e) => {
                const dateien = Array.from(e.target.files ?? []);
                e.target.value = '';
                void hochladen(dateien);
              }}
            />
          )}
          {hinweis && (
            <span role="status" className="text-content" data-testid="notebook-hint">
              {hinweis}
            </span>
          )}
          <span
            role="status"
            className={
              p.state === 'conflict' || p.state === 'error' ? 'text-red-600 dark:text-red-400' : ''
            }
          >
            {status[p.state]}
          </span>
        </div>

        {zustaendig !== null && p.onStewardship && (
          <form
            className="mt-2 grid grid-cols-1 gap-2 rounded border border-edge p-2 text-sm sm:grid-cols-3"
            data-testid="notebook-stewardship"
            onSubmit={(e) => {
              e.preventDefault();
              const z = zustaendig;
              setZustaendig(null);
              const tage = z.tage.trim() ? Number(z.tage) : null;
              void versuche(() =>
                p.onStewardship!({
                  ...(z.user.trim() ? { stewardUser: z.user.trim() } : {}),
                  ...(z.group.trim() ? { stewardGroup: z.group.trim() } : {}),
                  reviewIntervalDays:
                    tage !== null && Number.isFinite(tage) && tage > 0 ? tage : null,
                })
              );
            }}
          >
            <label className="flex flex-col text-xs text-content-muted">
              {t('notebook.stewardUser')}
              <input
                value={zustaendig.user}
                onChange={(e) => setZustaendig({ ...zustaendig, user: e.target.value })}
                className="rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
              />
            </label>
            <label className="flex flex-col text-xs text-content-muted">
              {t('notebook.stewardGroup')}
              <input
                value={zustaendig.group}
                onChange={(e) => setZustaendig({ ...zustaendig, group: e.target.value })}
                className="rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
              />
            </label>
            <label className="flex flex-col text-xs text-content-muted">
              {t('notebook.reviewDays')}
              <input
                type="number"
                min={1}
                value={zustaendig.tage}
                onChange={(e) => setZustaendig({ ...zustaendig, tage: e.target.value })}
                className="rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
              />
            </label>
            <div className="flex flex-wrap gap-2 sm:col-span-3">
              <button
                type="submit"
                className="rounded bg-accent px-2 py-1 text-xs text-accent-contrast"
              >
                {t('notebook.apply')}
              </button>
              {p.onClaim && (
                <button
                  type="button"
                  className="rounded px-2 py-1 text-xs hover:bg-surface-muted"
                  onClick={() => {
                    setZustaendig(null);
                    void versuche(p.onClaim!);
                  }}
                >
                  {t('notebook.claim')}
                </button>
              )}
              <button
                type="button"
                className="rounded px-2 py-1 text-xs"
                onClick={() => setZustaendig(null)}
              >
                {t('notebook.cancel')}
              </button>
            </div>
            <p className="text-xs text-content-muted sm:col-span-3">
              {t('notebook.stewardshipHint')}
            </p>
          </form>
        )}

        {verschieben !== null && (
          <form
            className="mt-2 flex flex-wrap items-center gap-2 px-1"
            onSubmit={(e) => {
              e.preventDefault();
              const ziel = verschieben;
              setVerschieben(null);
              void versuche(() => p.onMove(ziel));
            }}
          >
            <label className="text-xs text-content-muted" htmlFor={`nb-move-${p.note.id}`}>
              {t('notebook.moveTo')}
            </label>
            <input
              id={`nb-move-${p.note.id}`}
              autoFocus
              value={verschieben}
              placeholder={t('notebook.movePlaceholder')}
              onChange={(e) => setVerschieben(e.target.value)}
              className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-accent px-2 py-1 text-xs text-accent-contrast"
            >
              {t('notebook.apply')}
            </button>
            <button
              type="button"
              className="rounded px-2 py-1 text-xs"
              onClick={() => setVerschieben(null)}
            >
              {t('notebook.cancel')}
            </button>
          </form>
        )}
        {loeschen && (
          <div
            className="mt-2 flex flex-wrap items-center gap-2 rounded border border-red-300 bg-red-50 px-2 py-1 text-sm dark:border-red-800 dark:bg-red-950"
            role="alert"
          >
            <span className="flex-1">
              {(p.subpages ?? 0) > 0
                ? t('notebook.deleteConfirmBlock', { title: p.note.title, count: p.subpages })
                : t('notebook.deleteConfirm', { title: p.note.title })}
            </span>
            <button
              type="button"
              data-testid="notebook-delete-confirm"
              className="rounded bg-red-600 px-2 py-1 text-xs text-white"
              onClick={() => {
                setLoeschen(false);
                void versuche(() => p.onDelete(true));
              }}
            >
              {(p.subpages ?? 0) > 0
                ? t('notebook.deleteWithSubpages', { count: p.subpages })
                : t('notebook.delete')}
            </button>
            {(p.subpages ?? 0) > 0 && (
              <button
                type="button"
                data-testid="notebook-delete-only-page"
                className="rounded border border-red-600 px-2 py-1 text-xs text-red-700 dark:text-red-300"
                onClick={() => {
                  setLoeschen(false);
                  void versuche(() => p.onDelete(false));
                }}
              >
                {t('notebook.deleteOnlyPage')}
              </button>
            )}
            <button
              type="button"
              className="rounded px-2 py-1 text-xs"
              onClick={() => setLoeschen(false)}
            >
              {t('notebook.cancel')}
            </button>
          </div>
        )}
        {p.draft && !p.readOnly && (
          <div
            className="mt-2 flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-sm dark:border-amber-800 dark:bg-amber-950"
            role="alert"
            data-testid="notebook-draft"
          >
            <span className="flex-1">
              {t('notebook.draftFound', { when: datum(new Date(p.draft.at).toISOString()) })}
            </span>
            <button
              type="button"
              className="rounded bg-accent px-2 py-1 text-xs text-accent-contrast"
              onClick={p.onRestoreDraft}
            >
              {t('notebook.draftRestore')}
            </button>
            <button
              type="button"
              className="rounded px-2 py-1 text-xs hover:bg-surface-muted"
              onClick={p.onDiscardDraft}
            >
              {t('notebook.draftDiscard')}
            </button>
          </div>
        )}
        {p.state === 'conflict' && (
          <div
            className="mt-2 flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-sm dark:border-amber-800 dark:bg-amber-950"
            role="alert"
            data-testid="notebook-conflict"
          >
            <span className="flex-1">
              {p.pendingMerge
                ? t('notebook.conflictMergeText', { count: p.pendingMerge.conflicts })
                : t('notebook.conflictText')}
            </span>
            {p.onMerge && (
              <button
                type="button"
                className="rounded bg-accent px-2 py-1 text-xs text-accent-contrast"
                data-testid="notebook-merge"
                onClick={p.onMerge}
              >
                {t('notebook.mergeVersions')}
              </button>
            )}
            <button
              type="button"
              className="rounded px-2 py-1 text-xs hover:bg-surface-muted"
              onClick={p.onOverwrite}
            >
              {t('notebook.keepMine')}
            </button>
            <button
              type="button"
              className="rounded px-2 py-1 text-xs hover:bg-surface-muted"
              onClick={p.onReload}
            >
              {t('notebook.reload')}
            </button>
          </div>
        )}
        {fehler && (
          <p className="mt-2 px-1 text-xs text-red-600 dark:text-red-400" role="alert">
            {fehler}
          </p>
        )}
      </div>

      {/* Writing and reading are the same editor (ADR 0520) — it scrolls itself (height = surface). */}
      <div className="min-h-0 flex-1 overflow-hidden px-4 py-3">
        <Suspense fallback={<div className="text-sm text-content-muted">…</div>}>
          <MarkdownEditor
            // A switch between writing, reading and Markdown rebuilds the editor.
            key={modus}
            value={p.text}
            onChange={p.onText}
            height="100%"
            readOnly={p.readOnly}
            linkTitles={linkTitles}
            linkHeadings={linkHeadings}
            tags={tagListe}
            toolbar={schreibt}
            slashExtras={slashExtras}
            toolbarExtras={
              schreibt ? (
                <>
                  {kannAnhaengen && (
                    <button
                      type="button"
                      disabled={laedtHoch}
                      title={t('noteEditor.attachHint')}
                      data-testid="notebook-attach"
                      className="shrink-0 rounded px-2 py-0.5 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => dateiFeld.current?.click()}
                    >
                      📎 {laedtHoch ? t('noteEditor.attaching') : t('noteEditor.attach')}
                    </button>
                  )}
                  {p.aiAssist && (
                    <Suspense fallback={null}>
                      <NoteDictation
                        appId={p.appId}
                        pageId={p.pageId}
                        elementId={p.elementId}
                        onText={setzeDiktat}
                      />
                    </Suspense>
                  )}
                  {p.aiAssist && (
                    <Suspense fallback={null}>
                      <NoteAssist
                        appId={p.appId}
                        pageId={p.pageId}
                        elementId={p.elementId}
                        getDoc={getDoc}
                        onApply={applyAssist}
                        {...(p.onPropose ? { onPropose: p.onPropose } : {})}
                      />
                    </Suspense>
                  )}
                </>
              ) : undefined
            }
            onSave={p.onSave}
            placeholder={t('notebook.placeholder')}
            onView={(view) => {
              viewRef.current = view;
            }}
            {...((kannAnhaengen || p.onMailFiles) && schreibt ? { onFiles } : {})}
            {...(modus === 'source' ? {} : { livePreview })}
          />
        </Suspense>
      </div>
    </div>
  );
}
