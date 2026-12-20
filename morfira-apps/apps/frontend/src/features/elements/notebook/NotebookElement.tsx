import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ChevronsDownUp, ChevronsUpDown, MoreHorizontal, Plus, X } from 'lucide-react';
import { NOTEBOOK_BLOCK_MAX, type NotebookSectionColor } from '@morfira/zod-schemas';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { removeProperty, setProperty } from '../../markdown-editor/frontmatter-model.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import {
  bulkNotes,
  claimStewardship,
  createFolder,
  createFromTemplate,
  createNote,
  dailyNote,
  listTemplates,
  deleteFolder,
  deleteNote,
  listComments,
  listNotes,
  listTags,
  moveBlock,
  moveTargets,
  orderFolders,
  orderNotes,
  proposeChange,
  readNote,
  renameFolder,
  setStewardship,
  styleFolder,
  updateNote,
  type NotebookRef,
} from './notebook-api.js';
import {
  cleanSectionName,
  freeTitle,
  pagesIn,
  parentsOf,
  sectionsOf,
  type NotebookEntry,
  type Sichtbarkeit,
} from './notebook-model.js';
import {
  ancestorPaths,
  blockOf,
  collapsiblePages,
  collapsibleSections,
  gleicheAblage,
  indentBlock,
  isEmptySection,
  ordnungVon,
  parentPath,
  placeBlock,
  sectionDrop,
  stepBlock,
  stepSection,
  withoutPage,
  type Ablage,
  type Gezogen,
  type Ordnung,
  type Wo,
} from './notebook-tree.js';
import { useCollapsed } from './use-collapsed.js';
import { useSchliessenDaneben } from './use-schliessen-daneben.js';
import { isMailFile, mailLinks } from './notebook-mail.js';
import NotebookSectionList from './NotebookSectionList.js';
import NotebookPageList from './NotebookPageList.js';
import { useNoteAutosave } from './use-note-autosave.js';
import { useNotePresence } from './use-note-presence.js';
import { useNotebookHistory } from './use-notebook-history.js';
import { commentsKey } from './NotebookComments.js';
import { toggle } from './notebook-tidy-model.js';
import {
  pushRecent,
  readPersonal,
  rememberSection,
  savePersonal,
  flushPersonal,
  hasPendingPersonal,
  loadPersonal,
  setNavHidden,
  setQuickView,
  toggleFavorite,
  type QuickList,
} from './notebook-personal.js';
import { QuickLists, QuickSuggest } from './NotebookQuick.js';
import { ALLE_REITER } from './NotebookSidebar.js';
import type { NotebookEditorApi } from './NotebookPage.js';
import NotebookContextMenu, { type MenuePunkt } from './NotebookContextMenu.js';
import NotebookUndo, { type Rueckweg } from './NotebookUndo.js';
import { FarbWahl, IconWahl } from './NotebookStyleChoice.js';
import { abschnittBefehle, notizbuchBefehle, seitenBefehle } from './notebook-menu-model.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

const NotebookPage = lazy(() => import('./NotebookPage.js'));
const NotebookSidebar = lazy(() => import('./NotebookSidebar.js'));
const NotebookFinder = lazy(() => import('./NotebookFinder.js'));
const NotebookTasks = lazy(() => import('./NotebookTasks.js'));
const NotebookImport = lazy(() => import('./NotebookImport.js'));
const NotebookTags = lazy(() => import('./NotebookTags.js'));
const NotebookBulkBar = lazy(() => import('./NotebookBulkBar.js'));
const NotebookRestructure = lazy(() => import('./NotebookRestructure.js'));
const NotebookMoveCollection = lazy(() => import('./NotebookMoveCollection.js'));
const NotebookStructure = lazy(() => import('./NotebookStructure.js'));
const NotebookMailDialog = lazy(() => import('./NotebookMailDialog.js'));

interface NotebookConfig {
  /** Folder the notebook is limited to (e.g. “Kunden”) — empty = all of Knowledge. */
  scope?: string;
  /** At the place of work (ADR 0384): table whose record carries the pages (fixed). */
  collection?: string;
  /** Optionally a field of the table — pages on this field. */
  field?: string;
  /** Token for the record, e.g. `${params.nr}`; empty = the table. */
  recordKey?: string;
  /** Fixed visibility; empty = choice in the element. */
  visibility?: '' | Sichtbarkeit;
  /** Tabs of the sidebar, comma-separated; empty = all. */
  panels?: string;
  /** Name of the address parameter holding the open page. */
  noteParam?: string;
  saveDebounceMs?: number;
  allowCreate?: boolean;
  readOnly?: boolean;
  emptyText?: string;
  /** AI help in the text (ADR 0343/0385). */
  aiAssist?: boolean;
  /** Attachments through this HTTP connector (ADR 0226/0385), e.g. the Knowledge connector. */
  attachmentConnector?: string;
}

type Ansicht = 'sections' | 'pages' | 'page';

const SIDEBAR_KEY = 'morfira-notebook-sidebar';
const lies = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const schreib = (k: string, v: string) => {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    /* without storage: only for this session */
  }
};

/**
 * notebook (ADR 0380): sections → pages → page →
 * sidebar in **one** element. Replaces the notes page made of 26 building blocks that knew of
 * each other only through `?note_id=`. Reading and writing go through the facade
 * `/api/apps/:appId/knowledge/notebook` — it knows the area (`scope`) of the element, Core
 * decides the person's rights.
 *
 * The open page stands in the address (`?note=`), so that back, bookmarks and sharing work;
 * the page stays mounted in the process (ADR 0097/0379), the element only loads the note.
 */
export default function NotebookElement({ element, appId, pageId, layout }: ElementProps) {
  const cfg = (element.config ?? {}) as unknown as NotebookConfig;
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  // At the place of work: the record comes from a token; an unresolved `${…}` is not a key.
  const amArbeitsort = (cfg.collection ?? '').trim() !== '';
  const schluesselRoh = useResolvedTemplate(cfg.recordKey ?? '');
  const recordKey = amArbeitsort && !schluesselRoh.includes('${') ? schluesselRoh.trim() : '';
  const nbRef: NotebookRef = useMemo(
    () => ({ appId, pageId, elementId: element.id, ...(recordKey ? { recordKey } : {}) }),
    [appId, pageId, element.id, recordKey]
  );
  const readOnly = cfg.readOnly === true;
  const allowCreate = !readOnly && cfg.allowCreate !== false;
  const param = (cfg.noteParam ?? '').trim() || 'note';
  const debounce = typeof cfg.saveDebounceMs === 'number' ? cfg.saveDebounceMs : 1500;
  const panels = useMemo(
    () =>
      (cfg.panels ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is (typeof ALLE_REITER)[number] =>
          (ALLE_REITER as readonly string[]).includes(s)
        ),
    [cfg.panels]
  );

  const rohId = useResolvedTemplate(`\${params.${param}}`);
  const noteId = /^[0-9a-f-]{36}$/i.test(rohId) ? rohId : null;

  const [filter, setFilter] = useState<'' | Sichtbarkeit>(cfg.visibility ?? '');
  const [abschnitt, setAbschnitt] = useState<string | null | undefined>(undefined);
  const [ansicht, setAnsicht] = useState<Ansicht>(noteId ? 'page' : 'sections');
  // From 1536 px next to the page, remembered per person — below that the editor next to sections,
  // pages and bar would have under 400 px (visual check 1440 px). Narrower: as a drawer, closed at first.
  // Closed at first on wide screens too (ADR 0529): open only for whoever opened it themselves.
  const [sidebar, setSidebar] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(min-width: 1536px)').matches
      ? lies(SIDEBAR_KEY) === 'open'
      : false
  );
  const [neuerAbschnitt, setNeuerAbschnitt] = useState<string | null>(null);
  const [importOffen, setImportOffen] = useState(false);
  // Filing mail (ADR 0525): the files, where to, and — from the editor — where the links go.
  const [mailAblage, setMailAblage] = useState<{
    files: File[];
    folder: string | null;
    insert?: (text: string) => void;
  } | null>(null);
  const mailFeld = useRef<HTMLInputElement | null>(null);
  // Tidying up (ADR 0504): selection of several pages (`null` = off) and the tag view.
  const [auswahl, setAuswahl] = useState<Set<string> | null>(null);
  const [schlagworte, setSchlagworte] = useState(false);
  // Restructuring the open page (ADR 0505).
  const [umbau, setUmbau] = useState<'merge' | 'extract' | null>(null);
  // Into another area (ADR 0506).
  // The page is held fast when the dialog opens: after the move it has disappeared from this
  // notebook, and the dialog should still be able to say where to.
  const [umzug, setUmzug] = useState<{ id: string; title: string } | null>(null);
  // Structure proposal (ADR 0507): the section being organized; `undefined` = closed.
  const [ordnen, setOrdnen] = useState<string | null | undefined>(undefined);
  // Drag and drop (phase 3, ADR 0524): what is dragged and where it would land.
  const [ziehe, setZiehe] = useState<Gezogen | null>(null);
  const [ziel, setZielRoh] = useState<Ablage | null>(null);
  // `dragover` fires constantly — only redraw when the position changes.
  const setZiel = useCallback(
    (neu: Ablage | null) => setZielRoh((alt) => (gleicheAblage(alt, neu) ? alt : neu)),
    []
  );
  const [abschnittName, setAbschnittName] = useState<string | null>(null);
  // “+ Unterabschnitt” (+ subsection, ADR 0524): the name that arises under the chosen section.
  const [unterabschnitt, setUnterabschnitt] = useState<string | null>(null);
  // Collapsed sections and pages (ADR 0524), per person in this browser.
  const [abschnitteZu, abschnittKlappen, abschnitteOeffnen, abschnitteNurDiese] = useCollapsed(
    `morfira-notebook-sections-collapsed:${appId}:${element.id}`
  );
  const [seitenZu, seiteKlappen, , seitenNurDiese] = useCollapsed(
    `morfira-notebook-pages-collapsed:${appId}:${element.id}`
  );
  // Convenience (phase 4): search, tasks, templates.
  const [suche, setSuche] = useState('');
  // The hits stand only while the search is meant to be shown: whoever chooses a section wants
  // its pages — the text stays in the field, Enter brings them back.
  const [sucheZeigen, setSucheZeigen] = useState(true);
  // The empty search field has focus: below it stand favorites and Recent (L2).
  const [sucheFokus, setSucheFokus] = useState(false);
  const [aufgaben, setAufgaben] = useState(false);
  const [vorlagenOffen, setVorlagenOffen] = useState(false);
  const sucheRef = useRef<HTMLInputElement | null>(null);
  const vorlagenHuelle = useRef<HTMLSpanElement | null>(null);
  const vorlagenZu = useCallback(() => setVorlagenOffen(false), []);
  useSchliessenDaneben(vorlagenOffen, vorlagenZu, [vorlagenHuelle]);
  // Only the search stands in the page column; tasks and tags in the content area (A1).
  const findet = sucheZeigen && suche.trim() !== '';
  const [frischAngelegt, setFrischAngelegt] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Context menu (ADR 0529): what for, and where it opens; `id: null` = the top level.
  const [kontext, setKontext] = useState<{
    art: 'page' | 'section' | 'notebook';
    id: string | null;
    at: { x: number; y: number };
  } | null>(null);
  const kontextZu = useCallback(() => setKontext(null), []);
  // Undo after moving and dragging (E1, ADR 0529) — always only the last step.
  const [rueckweg, setRueckweg] = useState<Rueckweg | null>(null);
  const rueckwegZu = useCallback(() => setRueckweg(null), []);
  const confirm = useConfirm();

  const listKey = ['notebook-list', appId, element.id, filter, recordKey];
  const liste = useQuery({
    queryKey: listKey,
    queryFn: () => listNotes(nbRef, filter || undefined),
  });
  const eintraege = useMemo(() => liste.data?.notes ?? [], [liste.data]);
  // Where this app may move pages to (WISSEN_ZIELBEREICHE) — empty = no menu item.
  const zielbereiche = useQuery({
    queryKey: ['notebook-move-targets', appId, element.id],
    queryFn: () => moveTargets(nbRef),
    enabled: allowCreate && !amArbeitsort,
    staleTime: 5 * 60_000,
  });

  const noteKey = ['notebook-note', appId, element.id, noteId];
  const seite = useQuery({
    queryKey: noteKey,
    queryFn: () => readNote(nbRef, noteId!),
    enabled: noteId !== null,
    retry: false,
  });
  const note = noteId && seite.data?.id === noteId ? seite.data : undefined;
  // Spots that could not unite by themselves when merging two versions.
  const markers = useMemo(
    () => ({
      mine: t('notebook.conflictMine'),
      theirs: t('notebook.conflictTheirs'),
      end: t('notebook.conflictEnd'),
    }),
    [t]
  );
  const autosave = useNoteAutosave(nbRef, note, debounce, { markers });
  // A way back runs later: it needs the page open then, not the one at the time of moving.
  const jetzt = useRef({ noteId, autosave });
  useEffect(() => {
    jetzt.current = { noteId, autosave };
  });
  // Favorites and “Zuletzt geöffnet” (recently opened) — per person, server-side (personal element layout).
  const [persoenlich, setPersoenlich] = useState(() => readPersonal(layout));
  const merkePersoenlich = useCallback(
    (f: (alt: ReturnType<typeof readPersonal>) => ReturnType<typeof readPersonal>) => {
      setPersoenlich((alt) => {
        const neu = f(alt);
        if (neu !== alt) savePersonal({ appId, pageId, elementId: element.id }, alt, neu);
        return neu;
      });
    },
    [appId, pageId, element.id]
  );
  // Several tabs of the same person (Apps ADR 0535): whoever goes to the background sends at once what
  // is still pending; whoever returns fetches the state from the server — otherwise a tab kept working with the
  // favorites and switches from before. If something of its own is pending, the own state wins.
  useEffect(() => {
    const ziel = { appId, pageId, elementId: element.id };
    const wechsel = () => {
      if (document.visibilityState === 'hidden') {
        flushPersonal(element.id);
        return;
      }
      if (hasPendingPersonal(element.id)) return;
      loadPersonal(ziel)
        .then((frisch) => {
          if (hasPendingPersonal(element.id)) return;
          setPersoenlich((alt) => (JSON.stringify(alt) === JSON.stringify(frisch) ? alt : frisch));
        })
        .catch(() => {
          /* without network: carry on with the own state */
        });
    };
    const gehen = () => flushPersonal(element.id);
    document.addEventListener('visibilitychange', wechsel);
    window.addEventListener('pagehide', gehen);
    return () => {
      document.removeEventListener('visibilitychange', wechsel);
      window.removeEventListener('pagehide', gehen);
      flushPersonal(element.id);
    };
  }, [appId, pageId, element.id]);
  const offeneSeite = note?.id;
  useEffect(() => {
    if (offeneSeite) merkePersoenlich((alt) => pushRecent(alt, offeneSeite));
  }, [offeneSeite, merkePersoenlich]);
  // The pages of the quick access — the same above the sections and below the empty search field.
  const schnell = useMemo(() => {
    const seitenVon = (art: QuickList) =>
      persoenlich[art]
        .map((id) => eintraege.find((e) => e.id === id))
        .filter((e): e is NotebookEntry => e !== undefined)
        // “Zuletzt” (recent) without the open page — it stands in front of you anyway.
        .filter((e) => art === 'favorites' || e.id !== noteId)
        .slice(0, art === 'favorites' ? 12 : 5);
    return { favorites: seitenVon('favorites'), recent: seitenVon('recent') };
  }, [persoenlich, eintraege, noteId]);
  // Presence: who still has the page open. “Writing” applies as long as something unsaved stands in the field
  // — that is the moment in which a second writer would cause a conflict.
  const schreibtGerade =
    autosave.state === 'dirty' || autosave.state === 'saving' || autosave.state === 'conflict';
  const andere = useNotePresence(nbRef, note?.id ?? null, schreibtGerade);
  // Comments (ADR 0521): the open ones deposit their spot in the text. They are fetched only if the
  // page has any — the sidebar shares the same existing data.
  const kommentare = useQuery({
    queryKey: commentsKey(nbRef, note?.id ?? ''),
    queryFn: () => listComments(nbRef, note!.id),
    enabled: note !== undefined && (note.openComments ?? 0) > 0,
    staleTime: 30_000,
  });
  const kommentarZitate = useMemo(
    () =>
      (kommentare.data ?? [])
        .filter((c) => !c.resolvedAt && !c.parentId && c.quote)
        .map((c) => c.quote as string),
    [kommentare.data]
  );
  const [leistenWunsch, setLeistenWunsch] = useState<{
    tab: 'comments';
    quote?: string;
    focusQuote?: string;
    key: number;
  } | null>(null);
  // Jump to a heading that comes with opening (`[[Title#Section]]`).
  // Where the page just opened jumps to: to a heading or to a line (task, A3).
  const [sprung, setSprung] = useState<{ section?: string; line?: number; key: number } | null>(
    null
  );
  // What the sidebar can trigger in the editor (outline → jump).
  const editorApi = useRef<NotebookEditorApi | null>(null);
  const merkeEditorApi = useCallback((api: NotebookEditorApi | null) => {
    editorApi.current = api;
  }, []);
  // Tags for `#` and the properties form — only once a page is open.
  const schlagwortListe = useQuery({
    queryKey: ['notebook-tags', appId, element.id, recordKey],
    queryFn: () => listTags(nbRef),
    enabled: noteId !== null && !readOnly,
    staleTime: 5 * 60_000,
  });
  const tagNamen = useMemo(
    () => (schlagwortListe.data ?? []).map((x) => x.tag),
    [schlagwortListe.data]
  );

  // The section follows the opened page as long as nobody has chosen one themselves.
  useEffect(() => {
    if (note && abschnitt === undefined) setAbschnitt(note.folder);
  }, [note, abschnitt]);
  const ordner = useMemo(() => liste.data?.folders ?? [], [liste.data]);
  const abschnitte = useMemo(() => sectionsOf(eintraege, ordner), [eintraege, ordner]);
  const obenSeiten = useMemo(() => pagesIn(eintraege, null).length > 0, [eintraege]);
  // Without an open page and without a choice of its own (L8): the last chosen section, if it still
  // exists — otherwise the top level if pages lie there, otherwise the first section with pages. Before, you
  // stood on an empty “Oberste Ebene” (top level) in front of “Hier gibt es noch keine Seite” (there is no page here yet).
  const startAbschnitt = useMemo(() => {
    const gemerkt = persoenlich.section;
    if (gemerkt === null) return null;
    if (gemerkt !== undefined && abschnitte.some((x) => x.path === gemerkt)) return gemerkt;
    if (obenSeiten) return null;
    return (abschnitte.find((x) => x.count > 0) ?? abschnitte[0])?.path ?? null;
  }, [persoenlich.section, abschnitte, obenSeiten]);
  const aktuellerAbschnitt =
    abschnitt === undefined ? (note ? note.folder : noteId ? null : startAbschnitt) : abschnitt;
  // The chosen section is visible: the way to it opens, even if it was collapsed.
  useEffect(() => {
    abschnitteOeffnen(ancestorPaths(aktuellerAbschnitt));
  }, [aktuellerAbschnitt, abschnitteOeffnen]);
  const seiten = useMemo(
    () => pagesIn(eintraege, aktuellerAbschnitt),
    [eintraege, aktuellerAbschnitt]
  );
  const titel = useMemo(
    () => eintraege.map((e) => ({ id: e.id, title: e.title, aliases: e.aliases ?? [] })),
    [eintraege]
  );
  // Path in the page header (ADR 0523): parent pages exist only if the page stands in the shown section
  // — subpages are indentation in this list.
  const eltern = useMemo(
    () => (noteId ? parentsOf(pagesIn(eintraege, note?.folder ?? null), noteId) : []),
    [eintraege, noteId, note?.folder]
  );
  // Back and forward (ADR 0523): if the person returns to an entry, the page comes from the
  // address — the element restores section and view itself.
  const verlauf = useNotebookHistory({
    elementId: element.id,
    param,
    note: noteId,
    section: aktuellerAbschnitt,
    onReturn: (e) => {
      setAbschnitt(e.section);
      setAnsicht(e.note ? 'page' : 'pages');
      setAuswahl(null);
      setSchlagworte(false);
    },
  });

  const neuLaden = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['notebook-list', appId, element.id] });
    void qc.invalidateQueries({ queryKey: ['notebook-note', appId, element.id] });
  }, [qc, appId, element.id]);

  const oeffnen = useCallback(
    async (id: string | null, section?: string, line?: number, ersetzen = false) => {
      await autosave.flush();
      setSprung(
        section || line !== undefined
          ? {
              ...(section ? { section } : {}),
              ...(line !== undefined ? { line } : {}),
              key: Date.now(),
            }
          : null
      );
      // Opening a page means seeing it: tasks and tags make room for it.
      setAufgaben(false);
      setSchlagworte(false);
      const such = new URLSearchParams(window.location.search);
      if (id) such.set(param, id);
      else such.delete(param);
      const q = such.toString();
      setAnsicht(id ? 'page' : 'pages');
      await navigate({
        to: `${window.location.pathname}${q ? `?${q}` : ''}`,
        resetScroll: false,
        ...(ersetzen ? { replace: true } : {}),
      });
    },
    [autosave, navigate, param]
  );

  // When opening the notebook without a page in the address, show the last open one again (L8) —
  // once per call, without an entry in the history (otherwise back would lead to the empty version). The
  // last chosen section comes along, even if the page lies in another.
  const wiederhergestellt = useRef(false);
  useEffect(() => {
    if (wiederhergestellt.current || !liste.data) return;
    wiederhergestellt.current = true;
    if (noteId) return;
    if (persoenlich.section !== undefined && startAbschnitt === persoenlich.section)
      setAbschnitt(persoenlich.section);
    const letzte = persoenlich.recent.find((id) => eintraege.some((e) => e.id === id));
    if (letzte) void oeffnen(letzte, undefined, undefined, true);
  }, [liste.data, noteId, persoenlich, startAbschnitt, eintraege, oeffnen]);

  // What the content area shows instead of the page (A1) — at most one of the two.
  const inhaltSicht: 'tasks' | 'tags' | null = schlagworte ? 'tags' : aufgaben ? 'tasks' : null;
  // Sections and pages hidden (L9) — only while a page is visible; without it there
  // would be no button to bring them back.
  const navZu = persoenlich.navHidden && note !== undefined && !inhaltSicht;
  // A `[[link]]` outside the editor (task text): title or alias, case-insensitive.
  const perTitelOeffnen = (title: string, section?: string) => {
    const t0 = title.trim().toLowerCase();
    const e = eintraege.find(
      (x) => x.title.toLowerCase() === t0 || (x.aliases ?? []).some((a) => a.toLowerCase() === t0)
    );
    if (e) void oeffnen(e.id, section);
  };

  const versuche = async (f: () => Promise<void>) => {
    setFehler(null);
    try {
      await f();
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    }
  };

  // The free title knows only what this notebook shows. If “Neue Seite” (new page) already exists invisibly
  // (trash, someone else's private page, outside the area), Core reports 409 — then try the
  // next one instead of stopping at an error message.
  const freiAnlegen = async (folder: string | null, privat: boolean): Promise<NotebookEntry> => {
    const belegt = [...eintraege];
    let neu: NotebookEntry | null = null;
    for (let versuch = 0; versuch < 8 && !neu; versuch++) {
      const titel = freeTitle(belegt, t('notebook.untitled'));
      try {
        neu = await createNote(nbRef, {
          title: titel,
          folder: folder ?? '',
          ...(privat ? { visibility: 'private' as const } : {}),
        });
      } catch (err) {
        if (!(err instanceof ApiClientError) || err.status !== 409) throw err;
        belegt.push({
          id: '',
          title: titel,
          folder: null,
          visibility: 'shared',
          owner: null,
          updatedAt: null,
        });
      }
    }
    if (!neu) throw new Error(t('notebook.noFreeTitle'));
    return neu;
  };

  const anlegen = (folder: string | null) =>
    versuche(async () => {
      const neu = await freiAnlegen(folder, filter === 'private');
      qc.setQueryData(
        listKey,
        (alt: { configured: boolean; notes: NotebookEntry[] } | undefined) =>
          alt && neu ? { ...alt, notes: [...alt.notes, neu] } : alt
      );
      setAbschnitt(folder);
      setFrischAngelegt(neu.id);
      await oeffnen(neu.id);
    });

  // Text of another page (preview card, embedded note) — through the query store, so that
  // hovering over the same link does not fetch every time.
  const blick = useCallback(
    async (id: string) => {
      try {
        const n = await qc.fetchQuery({
          queryKey: ['notebook-note', appId, element.id, id],
          queryFn: () => readNote(nbRef, id),
          staleTime: 60_000,
        });
        return { title: n.title, bodyMd: n.bodyMd };
      } catch {
        // Not readable (permissions, deleted): the card stays empty instead of showing an error.
        return null;
      }
    },
    [qc, appId, element.id, nbRef]
  );

  // Do not lose unsaved work when the element disappears (another page of the app) — only on
  // teardown, not on every render: `autosave` is a new object on each render.
  const flushRef = useRef(autosave.flush);
  useEffect(() => {
    flushRef.current = autosave.flush;
  }, [autosave.flush]);
  useEffect(() => () => void flushRef.current(), []);

  // Before the early return: hooks in a fixed order (rules-of-hooks).
  const vorlagen = useQuery({
    queryKey: ['notebook-templates', appId, element.id],
    queryFn: () => listTemplates(nbRef),
    enabled: vorlagenOffen,
  });

  // Create the page for an open link — from the text (click on the link) and from the
  // network (ADR 0530). It goes into the section of the page the link comes from.
  const anlegenAusVerweis =
    allowCreate && note
      ? async (titel: string) => {
          const neu = await createNote(nbRef, {
            title: titel,
            folder: note.folder ?? '',
            ...(note.visibility === 'private' ? { visibility: 'private' as const } : {}),
          });
          neuLaden();
          setFrischAngelegt(null);
          await oeffnen(neu.id);
        }
      : undefined;

  if (liste.data && !liste.data.configured) {
    return (
      <div className="rounded border border-dashed border-edge p-6 text-center text-sm text-content-muted">
        {t('notebook.notConfigured')}
      </div>
    );
  }

  const spalte = 'flex min-h-0 flex-col border-edge';
  const kopfKnopf =
    'shrink-0 rounded p-1 leading-none text-content-muted hover:bg-surface-muted hover:text-content';
  const zurueck = (ziel: Ansicht) => (
    <button
      type="button"
      className="mb-1 px-2 text-xs text-accent lg:hidden"
      onClick={() => setAnsicht(ziel)}
    >
      ← {t(ziel === 'sections' ? 'notebook.sections' : 'notebook.pages')}
    </button>
  );

  const abschnittWaehlen = (pfad: string | null) => {
    setAbschnitt(pfad);
    merkePersoenlich((alt) => rememberSection(alt, pfad));
    setAnsicht('pages');
    // Another section shows other pages — a selection would otherwise apply to the invisible.
    setAuswahl(null);
    // Search hits replace the page list — if they stayed, you would never see the pages of the chosen
    // section. Tasks and tags stand in the content area
    // and may stay: you browse through the sections next to them.
    setSucheZeigen(false);
  };

  // ── Convenience (phase 4, Core ADR-068) ──────────────────────────────────────────────────
  const ausVorlage = (vorlage: string) =>
    versuche(async () => {
      setVorlagenOffen(false);
      const neu = await createFromTemplate(nbRef, {
        template: vorlage,
        title: freeTitle(eintraege, vorlage),
        folder: aktuellerAbschnitt ?? '',
        ...(filter === 'private' ? { visibility: 'private' as const } : {}),
      });
      neuLaden();
      setFrischAngelegt(neu.id);
      await oeffnen(neu.id);
    });
  const heute = () =>
    versuche(async () => {
      const tag = await dailyNote(nbRef);
      neuLaden();
      setAbschnitt(tag.folder);
      await oeffnen(tag.id);
    });
  const findenSchliessen = () => setSuche('');
  // Tidying up only where writing is allowed, and not at the place of work (no folder as area).
  const darfAufraeumen = allowCreate && !amArbeitsort;

  // ── Order (phase 3, Core ADR-067) ────────────────────────────────────────────────────────
  const darfOrdnen = allowCreate;
  const merkeRueckweg = (text: string, undo?: () => Promise<void>) =>
    setRueckweg({ text, ...(undo ? { undo } : {}), key: Date.now() });
  /** New order in the shown section — with a way back (E1, ADR 0529). */
  const seitenOrdnen = (items: Ordnung, text = t('notebook.undoOrder')) =>
    versuche(async () => {
      const ordner = aktuellerAbschnitt;
      const vorher = ordnungVon(seiten);
      await orderNotes(nbRef, ordner, items);
      neuLaden();
      merkeRueckweg(text, async () => {
        await orderNotes(nbRef, ordner, vorher);
        neuLaden();
      });
    });
  /**
   * A page into another section (ADR 0524) — with its subpages, to the end of the target.
   * Without subpages it stays with the usual route; with them a Core call that moves and
   * arranges, so that the block does not arrive flat in the target. Returns the section it lies in.
   */
  const mitUnterseitenVerschieben = async (id: string, nach: string | null) => {
    const von = eintraege.find((e) => e.id === id)?.folder ?? null;
    const block = blockOf(pagesIn(eintraege, von), id);
    if (von === nach) return nach;
    if (block.length <= 1) {
      if (id === noteId) await autosave.flush();
      const res = await updateNote(nbRef, id, { folder: nach ?? '' });
      if (id === noteId) autosave.adoptVersion(res.version);
      return res.folder;
    }
    if (block.length > NOTEBOOK_BLOCK_MAX)
      throw new Error(t('notebook.blockTooLarge', { max: NOTEBOOK_BLOCK_MAX }));
    const items = placeBlock(pagesIn(eintraege, nach), block, null);
    if (!items) throw new Error(t('notebook.blockTooDeep'));
    const offenImBlock = noteId !== null && block.some((b) => b.id === noteId);
    if (offenImBlock) await autosave.flush();
    const res = await moveBlock(
      nbRef,
      nach,
      block.map((b) => b.id),
      items
    );
    const fassung = noteId ? res.versions[noteId] : undefined;
    if (offenImBlock && fassung !== undefined) autosave.adoptVersion(fassung);
    return nach;
  };
  /**
   * Moving with a way back (E1, ADR 0529): going back, the block returns in one Core call to its
   * old place — with the order the section had before.
   */
  const verschiebenMitRueckweg = async (id: string, nach: string | null) => {
    const von = eintraege.find((e) => e.id === id)?.folder ?? null;
    if (von === nach) return nach;
    const liste = pagesIn(eintraege, von);
    const vorher = ordnungVon(liste);
    const ids = blockOf(liste, id).map((b) => b.id);
    const titel = eintraege.find((e) => e.id === id)?.title ?? '';
    const ergebnis = await mitUnterseitenVerschieben(id, nach);
    merkeRueckweg(t('notebook.undoMoved', { name: titel }), async () => {
      const { noteId: offen, autosave: speicher } = jetzt.current;
      const betroffen = offen !== null && ids.includes(offen);
      if (betroffen) await speicher.flush();
      const res = await moveBlock(nbRef, von, ids, vorher);
      const fassung = offen ? res.versions[offen] : undefined;
      if (betroffen && fassung !== undefined) speicher.adoptVersion(fassung);
      neuLaden();
    });
    return ergebnis;
  };
  const seiteVerschieben = (id: string, nach: string | null) =>
    versuche(async () => {
      await verschiebenMitRueckweg(id, nach);
      neuLaden();
    });
  /** One section onto another: before, after or into (ADR 0524). */
  const abschnittAblegen = (von: string, auf: string, wo: Wo) =>
    abschnittBewegen(von, sectionDrop(abschnitte, von, auf, wo), wo === 'inside' ? auf : null);
  /** A section to its new place — with a way back (E1, ADR 0529). */
  const abschnittBewegen = (
    von: string,
    plan: { to: string; order: string[] } | null,
    aufklappen: string | null
  ) => {
    if (!plan) return;
    const eltern = parentPath(von);
    const vorher = abschnitte.filter((s) => parentPath(s.path) === eltern).map((s) => s.path);
    const umzug = (a: string | null | undefined, alt: string, neu: string) =>
      a != null && (a === alt || a.startsWith(`${alt}/`)) ? `${neu}${a.slice(alt.length)}` : a;
    void versuche(async () => {
      if (plan.to !== von) {
        // Into means renaming: Core moves pages and subsections along — only if each
        // of them may be changed (otherwise 403, nothing moves).
        await autosave.flush();
        await renameFolder(nbRef, von, plan.to);
        setAbschnitt((a) => umzug(a, von, plan.to));
        if (aufklappen) abschnittKlappen(aufklappen, false);
      }
      await orderFolders(nbRef, plan.order);
      neuLaden();
      const name = von.slice(von.lastIndexOf('/') + 1);
      merkeRueckweg(t('notebook.undoMoved', { name }), async () => {
        if (plan.to !== von) {
          await jetzt.current.autosave.flush();
          await renameFolder(nbRef, plan.to, von);
          setAbschnitt((a) => umzug(a, plan.to, von));
        }
        await orderFolders(nbRef, vorher);
        neuLaden();
      });
    });
  };
  const abschnittUmbenennen = (alt: string, neuName: string) =>
    versuche(async () => {
      const name = cleanSectionName(neuName);
      if (!name || name === alt) return;
      await autosave.flush();
      const res = await renameFolder(nbRef, alt, name);
      setAbschnitt(res.path);
      neuLaden();
    });
  const abschnittEntfernen = (pfad: string) =>
    versuche(async () => {
      try {
        await deleteFolder(nbRef, pfad);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 409)
          throw new Error(t('notebook.sectionNotEmpty'), { cause: err });
        throw err;
      }
      setAbschnitt(null);
      neuLaden();
    });
  const unterabschnittAnlegen = (eltern: string, roh: string) =>
    versuche(async () => {
      const name = cleanSectionName(roh);
      if (!name) return;
      const pfad = `${eltern}/${name}`;
      await createFolder(nbRef, pfad);
      abschnittKlappen(eltern, false);
      neuLaden();
      abschnittWaehlen(pfad);
    });
  const ziehStart = (art: 'page' | 'section', id: string) => (e: DragEvent) => {
    e.dataTransfer.effectAllowed = 'copyMove';
    // Z2: a page dragged into the text becomes a link there — the editor inserts `text/plain`.
    // Before, the identifier stood here, and a UUID landed in the text.
    const seiteTitel = art === 'page' ? eintraege.find((x) => x.id === id)?.title : undefined;
    e.dataTransfer.setData('text/plain', seiteTitel ? `[[${seiteTitel}]]` : id);
    setZiehe({ art, id });
  };
  const ziehEnde = () => {
    setZiehe(null);
    setZiel(null);
  };
  // Filing mails: only where writing is allowed and not at the place of work (a mail hangs on
  // no record).
  const darfMails = allowCreate && !amArbeitsort;
  // The open page in the shown section: block, indent and outdent (ADR 0524).
  const offenHier = note !== undefined && (note.folder ?? null) === aktuellerAbschnitt;
  const offenerBlock = offenHier ? blockOf(seiten, note.id) : [];

  /**
   * A page into the trash — with its subpages or only itself (then the subpages move up).
   * For the open page as for every row of the list (context menu, ADR 0529).
   */
  const seiteInPapierkorb = async (id: string, mitUnterseiten: boolean) => {
    const ordner = eintraege.find((e) => e.id === id)?.folder ?? null;
    const liste = pagesIn(eintraege, ordner);
    const unter = blockOf(liste, id)
      .slice(1)
      .map((b) => b.id);
    const offenBetroffen =
      noteId !== null && (noteId === id || (mitUnterseiten && unter.includes(noteId)));
    if (offenBetroffen) await autosave.flush();
    // What did not go into the trash (someone else's page without write permission) — it stays and is named.
    const nichtGegangen: string[] = [];
    if (mitUnterseiten && unter.length > 0) {
      const ids = [id, ...unter];
      const titel = (x: string) => eintraege.find((e) => e.id === x)?.title ?? x;
      const fehlt: string[] = [];
      if (darfAufraeumen) {
        const res = await bulkNotes(nbRef, { ids, action: 'delete' });
        fehlt.push(...res.failed.map((f) => f.id));
      } else {
        for (const x of ids) {
          try {
            await deleteNote(nbRef, x);
          } catch {
            fehlt.push(x);
          }
        }
      }
      nichtGegangen.push(...fehlt.map(titel));
      // If the page itself stayed, it stays open — the message stands on it.
      if (fehlt.includes(id)) {
        neuLaden();
        throw new Error(
          t('notebook.blockDeletePartial', {
            count: fehlt.length,
            titles: nichtGegangen.join(', '),
          })
        );
      }
    } else {
      await deleteNote(nbRef, id);
      // Only the page: its subpages move up, instead of hanging on the page before.
      if (unter.length > 0 && darfOrdnen) await orderNotes(nbRef, ordner, withoutPage(liste, id));
    }
    // First away from the page, then only reload the list — touching the query of the open page
    // (reload or remove) fetched the just-deleted one once more (404).
    if (offenBetroffen) await oeffnen(null);
    void qc.invalidateQueries({ queryKey: ['notebook-list', appId, element.id] });
    if (nichtGegangen.length > 0)
      setFehler(
        t('notebook.blockDeletePartial', {
          count: nichtGegangen.length,
          titles: nichtGegangen.join(', '),
        })
      );
  };

  // ── Context menu (ADR 0529) ─────────────────────────────────────────────────────────────────
  /** The address of a page — for “In neuem Tab öffnen” (open in new tab) and “Link kopieren” (copy link) (E4). */
  const seitenAdresse = (id: string) => {
    const such = new URLSearchParams(window.location.search);
    such.set(param, id);
    return `${window.location.origin}${window.location.pathname}?${such.toString()}`;
  };
  const unterseiteAnlegen = (elternId: string) =>
    versuche(async () => {
      const eltern = eintraege.find((e) => e.id === elternId);
      if (!eltern) return;
      const ordner = eltern.folder ?? null;
      const neu = await freiAnlegen(ordner, eltern.visibility === 'private');
      const items = placeBlock([...pagesIn(eintraege, ordner), neu], [neu], {
        id: elternId,
        wo: 'inside',
      });
      if (items) await orderNotes(nbRef, ordner, items);
      seiteKlappen(elternId, false);
      neuLaden();
      setAbschnitt(ordner);
      setFrischAngelegt(neu.id);
      await oeffnen(neu.id);
    });
  /** Renaming means: open the page and select its title — that is where it is changed anyway. */
  const umbenennenStarten = async (id: string) => {
    setFrischAngelegt(null);
    await oeffnen(id);
    setTimeout(() => setFrischAngelegt(id), 0);
  };
  /**
   * The icon of a page stands as `icon:` in its header (E2) — it travels along in the vault. The open
   * page is changed by the editor (undo stays), any other by a save with the original version.
   */
  const seitenIconSetzen = (id: string, icon: string | null) =>
    versuche(async () => {
      const aendern = (text: string) =>
        icon ? setProperty(text, 'icon', icon) : removeProperty(text, 'icon');
      if (id === noteId && note && editorApi.current) {
        editorApi.current.changeText(aendern);
      } else {
        const n = await readNote(nbRef, id);
        await updateNote(nbRef, id, {
          bodyMd: aendern(n.bodyMd),
          ...(n.version !== null ? { baseVersion: n.version } : {}),
        });
      }
      qc.setQueryData(listKey, (alt: { notes: NotebookEntry[] } | undefined) =>
        alt ? { ...alt, notes: alt.notes.map((e) => (e.id === id ? { ...e, icon } : e)) } : alt
      );
      if (id !== noteId) neuLaden();
    });
  const sichtbarkeitUmschalten = (id: string) =>
    versuche(async () => {
      const e = eintraege.find((x) => x.id === id);
      if (!e) return;
      if (id === noteId) await autosave.flush();
      const res = await updateNote(nbRef, id, {
        visibility: e.visibility === 'private' ? 'shared' : 'private',
      });
      if (id === noteId) autosave.adoptVersion(res.version);
      neuLaden();
    });
  const linkKopieren = (id: string) =>
    versuche(async () => {
      const out = await import('./note-output.js');
      if (await out.copyNoteLink(seitenAdresse(id))) merkeRueckweg(t('notebook.copied'));
      else throw new Error(t('notebook.copyFailed'));
    });
  const papierkorbFragen = (id: string, mitUnterseiten: boolean) =>
    versuche(async () => {
      const e = eintraege.find((x) => x.id === id);
      if (!e) return;
      const unter = blockOf(pagesIn(eintraege, e.folder ?? null), id).length - 1;
      const ja = await confirm({
        text:
          mitUnterseiten && unter > 0
            ? t('notebook.deleteConfirmBlock', { title: e.title, count: unter })
            : t('notebook.deleteConfirm', { title: e.title }),
        confirmLabel: t('notebook.delete'),
        tone: 'danger',
      });
      if (ja) await seiteInPapierkorb(id, mitUnterseiten);
    });
  const abschnittStil = (
    pfad: string,
    stil: { color: NotebookSectionColor | null; icon: string | null }
  ) =>
    versuche(async () => {
      await styleFolder(nbRef, pfad, stil);
      neuLaden();
    });

  const kontextPunkte = (): { title: string; items: MenuePunkt[] } | null => {
    if (!kontext) return null;
    const punkte = <K extends string>(
      befehle: (K | '|')[],
      bau: Record<K, Omit<MenuePunkt, 'key' | 'separator'>>
    ): MenuePunkt[] => {
      const out: MenuePunkt[] = [];
      let trenner = false;
      for (const b of befehle) {
        if (b === '|') {
          trenner = true;
          continue;
        }
        out.push({ key: b, ...bau[b], ...(trenner && out.length > 0 ? { separator: true } : {}) });
        trenner = false;
      }
      return out;
    };
    if (kontext.art === 'page' && kontext.id) {
      const id = kontext.id;
      const e = eintraege.find((x) => x.id === id);
      if (!e) return null;
      const unter = blockOf(seiten, id).length - 1;
      const klappbar = collapsiblePages(seiten);
      const befehle = seitenBefehle(
        {
          schreiben: allowCreate,
          ordnen: darfOrdnen,
          verschieben: abschnitte.length > 0 || (e.folder ?? null) !== null,
          hoch: stepBlock(seiten, id, -1) !== null,
          runter: stepBlock(seiten, id, 1) !== null,
          einruecken: indentBlock(seiten, id, 1) !== null,
          ausruecken: indentBlock(seiten, id, -1) !== null,
          unterseiten: unter,
          favorit: persoenlich.favorites.includes(id),
          privat: e.visibility === 'private',
        },
        { auf: klappbar.some((x) => seitenZu.has(x)), zu: klappbar.some((x) => !seitenZu.has(x)) }
      );
      const ordnen = (neu: Ordnung | null) => neu && void seitenOrdnen(neu);
      const ziele: MenuePunkt[] = [
        {
          key: 'ziel:',
          label: t('notebook.topLevel'),
          onSelect: () => void seiteVerschieben(id, null),
        },
        ...abschnitte.map((a) => ({
          key: `ziel:${a.path}`,
          label: `${'\u2003'.repeat(a.depth)}${a.name}`,
          onSelect: () => void seiteVerschieben(id, a.path),
        })),
      ].filter((z) => z.key !== `ziel:${e.folder ?? ''}`);
      return {
        title: e.title,
        items: punkte(befehle, {
          open: { label: t('notebook.menuOpen'), onSelect: () => void oeffnen(id) },
          openNewTab: {
            label: t('notebook.menuOpenNewTab'),
            onSelect: () => window.open(seitenAdresse(id), '_blank', 'noopener'),
          },
          newSubpage: {
            label: t('notebook.menuNewSubpage'),
            onSelect: () => void unterseiteAnlegen(id),
          },
          rename: { label: t('notebook.menuRename'), onSelect: () => void umbenennenStarten(id) },
          up: { label: t('notebook.menuUp'), onSelect: () => ordnen(stepBlock(seiten, id, -1)) },
          down: { label: t('notebook.menuDown'), onSelect: () => ordnen(stepBlock(seiten, id, 1)) },
          indent: {
            label: t('notebook.indent'),
            hint: 'Tab',
            onSelect: () => ordnen(indentBlock(seiten, id, 1)),
          },
          outdent: {
            label: t('notebook.outdent'),
            hint: '⇧Tab',
            onSelect: () => ordnen(indentBlock(seiten, id, -1)),
          },
          moveTo: { label: t('notebook.menuMoveTo'), children: ziele },
          favorite: {
            label: persoenlich.favorites.includes(id)
              ? t('notebook.favoriteRemove')
              : t('notebook.favoriteAdd'),
            onSelect: () => merkePersoenlich((alt) => toggleFavorite(alt, id)),
          },
          icon: {
            label: t('notebook.menuIcon'),
            panel: (zu) => (
              <IconWahl
                value={e.icon ?? null}
                onChange={(icon) => {
                  zu();
                  void seitenIconSetzen(id, icon);
                }}
              />
            ),
          },
          copyLink: { label: t('notebook.copyLink'), onSelect: () => void linkKopieren(id) },
          visibility: {
            label: e.visibility === 'private' ? t('notebook.share') : t('notebook.makePrivate'),
            onSelect: () => void sichtbarkeitUmschalten(id),
          },
          // Only the pages of this section — the collapsed state of the others stays.
          expandAll: {
            label: t('notebook.menuExpandAll'),
            onSelect: () => seitenNurDiese([...seitenZu].filter((x) => !klappbar.includes(x))),
          },
          collapseAll: {
            label: t('notebook.menuCollapseAll'),
            onSelect: () => seitenNurDiese([...new Set([...seitenZu, ...klappbar])]),
          },
          trashBlock: {
            label: t('notebook.menuTrashBlock', { count: unter }),
            danger: true,
            onSelect: () => void papierkorbFragen(id, true),
          },
          trash: {
            label: unter > 0 ? t('notebook.menuTrashOnly') : t('notebook.menuTrash'),
            danger: true,
            onSelect: () => void papierkorbFragen(id, false),
          },
        }),
      };
    }
    if (kontext.art === 'notebook') {
      // Notebook menu: what is displayed, and the rarely needed.
      const sichtbar = (art: QuickList) => persoenlich.view[art].show;
      const an = (ja: boolean) => (ja ? { hint: '✓' } : {});
      // When shown, a block stands collapsed until it is expanded (E1: “aus und zu” — off and on).
      const zeigen = (art: QuickList) => () =>
        merkePersoenlich((alt) => setQuickView(alt, art, { show: !alt.view[art].show }));
      return {
        title: t('notebook.notebookMenu'),
        items: punkte(notizbuchBefehle({ filterWaehlbar: !cfg.visibility, anlegen: darfMails }), {
          showAll: {
            label: t('notebook.filterAll'),
            ...an(filter === ''),
            onSelect: () => setFilter(''),
          },
          showPrivate: {
            label: t('notebook.filterPrivate'),
            ...an(filter === 'private'),
            onSelect: () => setFilter('private'),
          },
          showShared: {
            label: t('notebook.filterShared'),
            ...an(filter === 'shared'),
            onSelect: () => setFilter('shared'),
          },
          favorites: {
            label: t('notebook.menuShowFavorites'),
            ...an(sichtbar('favorites')),
            onSelect: zeigen('favorites'),
          },
          recent: {
            label: t('notebook.menuShowRecent'),
            ...an(sichtbar('recent')),
            onSelect: zeigen('recent'),
          },
          import: { label: t('notebook.menuImport'), onSelect: () => setImportOffen(true) },
          mail: { label: t('notebook.menuMail'), onSelect: () => mailFeld.current?.click() },
        }),
      };
    }
    if (kontext.art !== 'section') return null;
    const pfad = kontext.id;
    const s = pfad ? abschnitte.find((x) => x.path === pfad) : undefined;
    if (pfad && !s) return null;
    const klappbar = collapsibleSections(abschnitte);
    const darfAbschnitte = darfOrdnen && !amArbeitsort;
    const befehle = abschnittBefehle(
      {
        schreiben: allowCreate,
        ordnen: darfAbschnitte,
        mails: darfMails,
        hoch: pfad ? stepSection(abschnitte, pfad, -1) !== null : false,
        runter: pfad ? stepSection(abschnitte, pfad, 1) !== null : false,
        leer: pfad !== null && isEmptySection(abschnitte, pfad),
      },
      {
        auf: klappbar.some((x) => abschnitteZu.has(x)),
        zu: klappbar.some((x) => !abschnitteZu.has(x)),
      },
      pfad === null
    );
    const stil = { color: s?.color ?? null, icon: s?.icon ?? null };
    return {
      title: s?.name ?? t('notebook.topLevel'),
      items: punkte(befehle, {
        newPage: { label: t('notebook.menuNewPage'), onSelect: () => void anlegen(pfad) },
        newSubsection: {
          label: t('notebook.newSubsection'),
          onSelect: () => {
            if (!pfad) return;
            abschnittWaehlen(pfad);
            setUnterabschnitt('');
          },
        },
        rename: {
          label: t('notebook.renameSection'),
          onSelect: () => {
            if (!pfad) return;
            abschnittWaehlen(pfad);
            setAbschnittName(pfad);
          },
        },
        up: {
          label: t('notebook.menuUp'),
          onSelect: () => pfad && abschnittBewegen(pfad, stepSection(abschnitte, pfad, -1), null),
        },
        down: {
          label: t('notebook.menuDown'),
          onSelect: () => pfad && abschnittBewegen(pfad, stepSection(abschnitte, pfad, 1), null),
        },
        color: {
          label: t('notebook.menuColor'),
          panel: (zu) => (
            <FarbWahl
              value={stil.color}
              onChange={(color) => {
                zu();
                if (pfad) void abschnittStil(pfad, { ...stil, color });
              }}
            />
          ),
        },
        icon: {
          label: t('notebook.menuIcon'),
          panel: (zu) => (
            <IconWahl
              value={stil.icon}
              color={stil.color}
              onChange={(icon) => {
                zu();
                if (pfad) void abschnittStil(pfad, { ...stil, icon });
              }}
            />
          ),
        },
        mail: {
          label: t('notebook.mailButton'),
          onSelect: () => {
            abschnittWaehlen(pfad);
            mailFeld.current?.click();
          },
        },
        expandAll: { label: t('notebook.menuExpandAll'), onSelect: () => abschnitteNurDiese([]) },
        collapseAll: {
          label: t('notebook.menuCollapseAll'),
          onSelect: () => abschnitteNurDiese(klappbar),
        },
        remove: {
          label: t('notebook.removeSection'),
          danger: true,
          onSelect: () => pfad && void abschnittEntfernen(pfad),
        },
      }),
    };
  };
  const menue = kontextPunkte();
  const abschnittsKlappbar = collapsibleSections(abschnitte);
  const alleAbschnitteZu =
    abschnittsKlappbar.length > 0 && abschnittsKlappbar.every((x) => abschnitteZu.has(x));

  return (
    <div
      // As tall as its grid cell: to the bottom edge it reaches by filling the grid
      // (`fillY`, ADR 0187), not by a calculation of its own. The earlier formula
      // `100dvh - 8.5rem` guessed header, margin and page title and was 4 px off — the page
      // scrolled by exactly these 4 px (ADR 0536). The minimum height stays for cells that are too small.
      className="relative flex h-full min-h-[32rem] overflow-hidden rounded border border-edge bg-surface"
      data-testid="notebook"
      onKeyDown={(e) => {
        // Ctrl+E as in OneNote: into the search — only while focus is in the notebook.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
          e.preventDefault();
          sucheRef.current?.focus();
          sucheRef.current?.select();
        }
      }}
    >
      {/* Sections — at the top create, collapse and the notebook menu, below them search, tasks and
          tags; the rest of the height belongs to the list. */}
      <nav
        aria-label={t('notebook.sections')}
        className={`${spalte} w-full border-r lg:w-56 lg:shrink-0 ${navZu ? 'lg:hidden' : 'lg:flex'} ${ansicht === 'sections' ? 'flex' : 'hidden'}`}
      >
        <div className="flex items-center gap-1 border-b border-edge p-2">
          <span className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wide text-content-muted">
            {t('notebook.sections')}
          </span>
          {allowCreate && !amArbeitsort && (
            <button
              type="button"
              data-testid="notebook-new-section"
              className={kopfKnopf}
              title={t('notebook.addSection')}
              aria-label={t('notebook.addSection')}
              onClick={() => setNeuerAbschnitt((n) => (n === null ? '' : null))}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          {/* Expand or collapse all (E3, ADR 0529) — only where there is something to collapse. */}
          {abschnittsKlappbar.length > 0 && (
            <button
              type="button"
              data-testid="notebook-sections-toggle-all"
              className={kopfKnopf}
              title={alleAbschnitteZu ? t('notebook.menuExpandAll') : t('notebook.menuCollapseAll')}
              aria-label={
                alleAbschnitteZu ? t('notebook.menuExpandAll') : t('notebook.menuCollapseAll')
              }
              onClick={() => abschnitteNurDiese(alleAbschnitteZu ? [] : abschnittsKlappbar)}
            >
              {alleAbschnitteZu ? (
                <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            data-testid="notebook-notebook-menu"
            className={kopfKnopf}
            title={t('notebook.notebookMenu')}
            aria-label={t('notebook.notebookMenu')}
            aria-haspopup="menu"
            aria-expanded={kontext?.art === 'notebook'}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setKontext({ art: 'notebook', id: null, at: { x: r.left, y: r.bottom + 4 } });
            }}
          >
            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        {neuerAbschnitt !== null && (
          <form
            className="border-b border-edge p-2"
            onSubmit={(e) => {
              e.preventDefault();
              const name = cleanSectionName(neuerAbschnitt);
              if (!name) return;
              setNeuerAbschnitt(null);
              // Since phase 3 (Core ADR-067) sections can also be empty.
              void versuche(async () => {
                await createFolder(nbRef, name);
                neuLaden();
                abschnittWaehlen(name);
              });
            }}
          >
            <input
              autoFocus
              value={neuerAbschnitt}
              data-testid="notebook-new-section-input"
              aria-label={t('notebook.addSection')}
              onChange={(e) => setNeuerAbschnitt(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNeuerAbschnitt(null)}
              placeholder={t('notebook.newSectionPlaceholder')}
              className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm"
            />
          </form>
        )}
        {filter && !cfg.visibility && (
          <div className="flex items-center gap-1 border-b border-edge px-2 py-1 text-xs text-content-muted">
            <span className="min-w-0 flex-1 truncate" data-testid="notebook-filter-active">
              {t('notebook.filterActive', {
                what: t(filter === 'private' ? 'notebook.filterPrivate' : 'notebook.filterShared'),
              })}
            </span>
            <button
              type="button"
              className="shrink-0 rounded px-1 text-accent hover:bg-surface-muted"
              onClick={() => setFilter('')}
            >
              {t('notebook.filterReset')}
            </button>
          </div>
        )}
        <div className="flex items-center gap-1 border-b border-edge p-2">
          <div
            className="relative min-w-0 flex-1"
            onFocus={() => setSucheFokus(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSucheFokus(false);
            }}
          >
            <input
              ref={sucheRef}
              type="search"
              value={suche}
              data-testid="notebook-search-input"
              onChange={(e) => {
                setSuche(e.target.value);
                setSucheZeigen(true);
                if (e.target.value.trim()) setAnsicht('pages');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (!suche) setSucheFokus(false);
                  findenSchliessen();
                }
                if (e.key === 'Enter' && suche.trim()) {
                  setSucheZeigen(true);
                  setAnsicht('pages');
                }
              }}
              placeholder={t('notebook.searchPlaceholder')}
              aria-label={t('notebook.search')}
              className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm"
            />
            {/* Quick access below the empty field (L2) — also when the blocks are off. */}
            {sucheFokus && suche.trim() === '' && (
              <QuickSuggest
                lists={schnell}
                onOpen={(id) => {
                  setSucheFokus(false);
                  sucheRef.current?.blur();
                  void oeffnen(id);
                }}
              />
            )}
          </div>
          <button
            type="button"
            data-testid="notebook-tasks-button"
            aria-pressed={aufgaben}
            title={t('notebook.tasks')}
            aria-label={t('notebook.tasks')}
            className={`${kopfKnopf} text-sm ${aufgaben ? 'bg-surface-muted text-content' : ''}`}
            onClick={() => {
              // What stands in the open page is saved before the tasks cover it.
              if (!aufgaben) void autosave.flush();
              setSchlagworte(false);
              setAufgaben((a) => !a);
              setAnsicht('page');
            }}
          >
            ☑
          </button>
          {!amArbeitsort && (
            <button
              type="button"
              data-testid="notebook-tags-button"
              aria-pressed={schlagworte}
              title={t('notebook.tags')}
              aria-label={t('notebook.tags')}
              className={`${kopfKnopf} text-sm ${schlagworte ? 'bg-surface-muted text-content' : ''}`}
              onClick={() => {
                if (!schlagworte) void autosave.flush();
                setAufgaben(false);
                setAuswahl(null);
                setSchlagworte((v) => !v);
                setAnsicht('page');
              }}
            >
              #
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          <QuickLists
            lists={schnell}
            view={persoenlich.view}
            openId={noteId}
            onOpen={(id) => void oeffnen(id)}
            onToggle={(art) =>
              merkePersoenlich((alt) => setQuickView(alt, art, { open: !alt.view[art].open }))
            }
          />
          <NotebookSectionList
            sections={abschnitte}
            current={aktuellerAbschnitt}
            collapsed={abschnitteZu}
            onCollapse={abschnittKlappen}
            onSelect={abschnittWaehlen}
            canDrag={darfOrdnen && !amArbeitsort}
            gezogen={ziehe}
            ziel={ziel}
            onZiel={setZiel}
            onDragStart={ziehStart}
            onDragEnd={ziehEnde}
            onDropPage={(id, pfad) => void seiteVerschieben(id, pfad)}
            onDropSection={abschnittAblegen}
            onMenu={(pfad, at) => setKontext({ art: 'section', id: pfad, at })}
            topLevelPages={obenSeiten}
          />
        </div>
        {/* Filing mail (ADR 0525): the file choice behind the notebook and the section menu. */}
        {darfMails && (
          <input
            ref={mailFeld}
            type="file"
            multiple
            accept=".eml,.msg,message/rfc822,application/vnd.ms-outlook"
            className="hidden"
            data-testid="notebook-mail-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (files.length > 0) setMailAblage({ files, folder: aktuellerAbschnitt });
            }}
          />
        )}
      </nav>

      {/* Pages — mails dragged here become notes of this section (ADR 0525). */}
      <div
        className={`${spalte} w-full border-r lg:w-64 lg:shrink-0 ${navZu ? 'lg:hidden' : 'lg:flex'} ${ansicht === 'pages' ? 'flex' : 'hidden'}`}
        data-testid="notebook-pages-column"
        onDragOver={(e) => {
          if (ziehe || !darfMails || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(e) => {
          if (ziehe || !darfMails || e.dataTransfer.files.length === 0) return;
          e.preventDefault();
          const files = [...e.dataTransfer.files];
          const mails = files.filter(isMailFile);
          if (mails.length > 0) setMailAblage({ files: mails, folder: aktuellerAbschnitt });
          setFehler(mails.length < files.length ? t('notebook.mailOnlyMails') : null);
        }}
      >
        {findet ? (
          <>
            <div className="p-2 lg:hidden">{zurueck('sections')}</div>
            <Suspense fallback={<div className="p-2 text-sm text-content-muted">…</div>}>
              <NotebookFinder
                nbRef={nbRef}
                query={suche}
                onOpen={(id) => void oeffnen(id)}
                onClose={findenSchliessen}
              />
            </Suspense>
          </>
        ) : (
          <>
            <div className="border-b border-edge p-2">
              {zurueck('sections')}
              <div className="flex items-center gap-2">
                {abschnittName !== null && aktuellerAbschnitt ? (
                  <form
                    className="min-w-0 flex-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const neu = abschnittName;
                      setAbschnittName(null);
                      void abschnittUmbenennen(aktuellerAbschnitt, neu);
                    }}
                  >
                    <input
                      autoFocus
                      value={abschnittName}
                      aria-label={t('notebook.sectionName')}
                      onChange={(e) => setAbschnittName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Escape' && setAbschnittName(null)}
                      onBlur={() => setAbschnittName(null)}
                      className="w-full rounded border border-edge bg-surface px-2 py-0.5 text-sm"
                    />
                  </form>
                ) : unterabschnitt !== null && aktuellerAbschnitt ? (
                  <form
                    className="min-w-0 flex-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = unterabschnitt;
                      setUnterabschnitt(null);
                      void unterabschnittAnlegen(aktuellerAbschnitt, name);
                    }}
                  >
                    <input
                      autoFocus
                      value={unterabschnitt}
                      data-testid="notebook-subsection-input"
                      aria-label={t('notebook.newSubsectionIn', { section: aktuellerAbschnitt })}
                      placeholder={t('notebook.newSubsectionPlaceholder')}
                      onChange={(e) => setUnterabschnitt(e.target.value)}
                      onKeyDown={(e) => e.key === 'Escape' && setUnterabschnitt(null)}
                      onBlur={() => setUnterabschnitt(null)}
                      className="w-full rounded border border-edge bg-surface px-2 py-0.5 text-sm"
                    />
                  </form>
                ) : (
                  <>
                    {/* The section is marked on the left; shown here a second time and shortened to “Do…” it had
                        no added value (L4). Only in single-column layout (phone) is the list next to it missing —
                        there it stands, with the last path segment instead of the start of the path. Rename,
                        subsection and remove are in the section's context menu. */}
                    <span
                      className="min-w-0 flex-1 truncate text-sm font-semibold text-content lg:hidden"
                      title={aktuellerAbschnitt ?? t('notebook.topLevel')}
                      data-testid="notebook-pages-heading"
                    >
                      {aktuellerAbschnitt?.split('/').at(-1) ?? t('notebook.topLevel')}
                    </span>
                    <span className="hidden flex-1 lg:block" aria-hidden="true" />
                  </>
                )}
                {allowCreate && (
                  <button
                    type="button"
                    data-testid="notebook-new-page"
                    className="shrink-0 rounded px-2 py-1 text-sm text-accent hover:bg-surface-muted"
                    onClick={() => void anlegen(aktuellerAbschnitt)}
                  >
                    + {t('notebook.newPage')}
                  </button>
                )}
                {allowCreate && (
                  <span className="relative shrink-0" ref={vorlagenHuelle}>
                    <button
                      type="button"
                      data-testid="notebook-templates"
                      aria-label={t('notebook.fromTemplate')}
                      title={t('notebook.fromTemplate')}
                      aria-expanded={vorlagenOffen}
                      className="rounded px-1 py-1 text-sm text-accent hover:bg-surface-muted"
                      onClick={() => setVorlagenOffen((o) => !o)}
                    >
                      ▾
                    </button>
                    {vorlagenOffen && (
                      <div className="absolute right-0 top-full z-20 mt-1 w-56 rounded border border-edge bg-surface py-1 shadow-lg">
                        {/* The daily note is a way of creating a page (L3) — it used to stand at the bottom of the bar. */}
                        {!cfg.scope && !amArbeitsort && (
                          <>
                            <button
                              type="button"
                              data-testid="notebook-today"
                              className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted"
                              onClick={() => {
                                setVorlagenOffen(false);
                                void heute();
                              }}
                            >
                              📅 {t('notebook.todayNote')}
                            </button>
                            <div className="my-1 border-t border-edge" />
                          </>
                        )}
                        <div className="px-3 py-1 text-xs text-content-muted">
                          {t('notebook.fromTemplate')}
                        </div>
                        {vorlagen.isLoading && <div className="px-3 py-1 text-sm">…</div>}
                        {!vorlagen.isLoading && (vorlagen.data ?? []).length === 0 && (
                          <div className="px-3 py-1 text-sm text-content-muted">
                            {t('notebook.noTemplates')}
                          </div>
                        )}
                        {(vorlagen.data ?? []).map((v) => (
                          <button
                            key={v.title}
                            type="button"
                            className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted"
                            onClick={() => void ausVorlage(v.title)}
                          >
                            {v.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </span>
                )}
                {darfAufraeumen && cfg.aiAssist === true && seiten.length > 0 && (
                  <button
                    type="button"
                    data-testid="notebook-structure-button"
                    title={t('notebook.structureButton')}
                    aria-label={t('notebook.structureButton')}
                    className="shrink-0 rounded px-1 py-1 text-sm text-accent hover:bg-surface-muted"
                    onClick={() => setOrdnen(aktuellerAbschnitt)}
                  >
                    ✨
                  </button>
                )}
                {darfAufraeumen && seiten.length > 0 && (
                  <button
                    type="button"
                    data-testid="notebook-select"
                    aria-pressed={auswahl !== null}
                    title={t('notebook.bulkSelect')}
                    aria-label={t('notebook.bulkSelect')}
                    className={`shrink-0 rounded px-1 py-1 text-sm hover:bg-surface-muted ${auswahl ? 'text-content' : 'text-accent'}`}
                    onClick={() => setAuswahl((a) => (a ? null : new Set()))}
                  >
                    ☑
                  </button>
                )}
              </div>
            </div>
            {auswahl && (
              <Suspense fallback={null}>
                <NotebookBulkBar
                  nbRef={nbRef}
                  selected={seiten.filter((s) => auswahl.has(s.id)).map((s) => s.id)}
                  total={seiten.length}
                  sections={abschnitte.map((a) => a.path)}
                  onSelectAll={() => setAuswahl(new Set(seiten.map((s) => s.id)))}
                  onClear={() => setAuswahl(new Set())}
                  onDone={(done) => {
                    // What is done drops out of the selection; what did not work stays selected and is named.
                    setAuswahl((a) => new Set([...(a ?? [])].filter((id) => !done.includes(id))));
                    neuLaden();
                  }}
                />
              </Suspense>
            )}
            <NotebookPageList
              pages={seiten}
              openId={noteId}
              loading={liste.isLoading}
              selection={auswahl}
              onToggleSelect={(id) => auswahl && setAuswahl(toggle(auswahl, id))}
              onOpen={(id) => void oeffnen(id)}
              canOrder={darfOrdnen}
              collapsed={seitenZu}
              onCollapse={seiteKlappen}
              gezogen={ziehe}
              ziel={ziel}
              onZiel={setZiel}
              onDragStart={ziehStart}
              onDragEnd={ziehEnde}
              onOrder={(items) => void seitenOrdnen(items)}
              onMenu={(id, at) => setKontext({ art: 'page', id, at })}
              hrefOf={seitenAdresse}
            />
          </>
        )}
      </div>

      {/* Page + sidebar */}
      <div className={`min-w-0 flex-1 lg:flex ${ansicht === 'page' ? 'flex' : 'hidden'}`}>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="lg:hidden">{zurueck('pages')}</div>
          {fehler && (
            <p className="px-4 pt-2 text-xs text-red-600 dark:text-red-400" role="alert">
              {fehler}
            </p>
          )}
          {/* Tasks and tags in the content area: at full
              width, sections and pages stay operable next to it. The open page stays
              mounted underneath — caret and undo survive the look at the tasks. */}
          {inhaltSicht && (
            <Suspense fallback={<div className="p-6 text-sm text-content-muted">…</div>}>
              {inhaltSicht === 'tasks' ? (
                <NotebookTasks
                  nbRef={nbRef}
                  readOnly={readOnly}
                  onOpen={(id, line) => void oeffnen(id, undefined, line)}
                  onOpenTitle={perTitelOeffnen}
                  onClose={() => setAufgaben(false)}
                  onChanged={(id) => {
                    neuLaden();
                    if (id === noteId) void seite.refetch();
                  }}
                />
              ) : (
                <div className="flex min-h-0 flex-1 flex-col" data-testid="notebook-tags-view">
                  <NotebookTags
                    nbRef={nbRef}
                    canEdit={darfAufraeumen}
                    onOpen={(id) => void oeffnen(id)}
                    onChanged={neuLaden}
                    onClose={() => setSchlagworte(false)}
                  />
                </div>
              )}
            </Suspense>
          )}
          <div className={inhaltSicht ? 'hidden' : 'contents'}>
            {!noteId && (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-content-muted">
                {cfg.emptyText || t('notebook.nothingOpen')}
              </div>
            )}
            {noteId && seite.isError && (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-content-muted">
                {t('notebook.notFound')}
              </div>
            )}
            {noteId && !note && !seite.isError && (
              <div className="p-6 text-sm text-content-muted">…</div>
            )}
            {note && (
              <Suspense fallback={<div className="p-6 text-sm text-content-muted">…</div>}>
                <NotebookPage
                  note={note}
                  text={autosave.text}
                  onText={autosave.setText}
                  state={autosave.state}
                  readOnly={readOnly}
                  titles={titel}
                  focusTitle={frischAngelegt === note.id}
                  appId={appId}
                  pageId={pageId}
                  elementId={element.id}
                  {...(cfg.aiAssist ? { aiAssist: true } : {})}
                  {...(cfg.attachmentConnector
                    ? { attachmentConnector: cfg.attachmentConnector }
                    : {})}
                  {...(darfAufraeumen ? { onRestructure: setUmbau } : {})}
                  {...((zielbereiche.data ?? []).length > 0
                    ? { onMoveCollection: () => setUmzug({ id: note.id, title: note.title }) }
                    : {})}
                  {...(!readOnly
                    ? {
                        onStewardship: async (v: {
                          stewardUser?: string;
                          stewardGroup?: string;
                          reviewIntervalDays?: number | null;
                        }) => {
                          await setStewardship(nbRef, note.id, v);
                          void seite.refetch();
                        },
                        onClaim: async () => {
                          await claimStewardship(nbRef, note.id);
                          void seite.refetch();
                        },
                        onPropose: async (body: string, reason: string): Promise<true | string> => {
                          try {
                            await autosave.flush();
                            await proposeChange(nbRef, note.id, {
                              bodyMd: body,
                              reason,
                              ...(note.version !== null ? { baseVersion: note.version } : {}),
                            });
                            return true;
                          } catch (err) {
                            return apiErrorLine(err, t);
                          }
                        },
                      }
                    : {})}
                  onSave={() => void autosave.save()}
                  onOverwrite={() => void autosave.save({ overwrite: true })}
                  onReload={() => void seite.refetch()}
                  onOpen={(id, section) => void oeffnen(id, section)}
                  nav={{
                    canBack: verlauf.canBack,
                    canForward: verlauf.canForward,
                    // As when opening a page: first save, then switch.
                    onBack: () => void autosave.flush().then(verlauf.back),
                    onForward: () => void autosave.flush().then(verlauf.forward),
                  }}
                  parents={eltern}
                  onSection={abschnittWaehlen}
                  onPeek={blick}
                  commentQuotes={kommentarZitate}
                  onComment={(quote) => {
                    setSidebar(true);
                    setLeistenWunsch({ tab: 'comments', quote, key: Date.now() });
                  }}
                  onOpenComment={(quote) => {
                    setSidebar(true);
                    setLeistenWunsch({ tab: 'comments', focusQuote: quote, key: Date.now() });
                  }}
                  others={andere}
                  favorite={persoenlich.favorites.includes(note.id)}
                  onFavorite={() => merkePersoenlich((alt) => toggleFavorite(alt, note.id))}
                  tags={tagNamen}
                  jump={sprung}
                  onEditorApi={merkeEditorApi}
                  draft={autosave.draft}
                  onRestoreDraft={autosave.restoreDraft}
                  onDiscardDraft={autosave.discardDraft}
                  pendingMerge={autosave.pending}
                  onMerge={() => void autosave.merge()}
                  mergedCount={autosave.mergedCount}
                  setApplier={autosave.setApplier}
                  aiAssisted={autosave.aiAssisted}
                  onAiAssisted={autosave.markAiAssisted}
                  {...(anlegenAusVerweis ? { onCreateLinked: anlegenAusVerweis } : {})}
                  sidebarOpen={sidebar}
                  navHidden={navZu}
                  onToggleNav={() => merkePersoenlich((alt) => setNavHidden(alt, !alt.navHidden))}
                  onToggleSidebar={() => {
                    schreib(SIDEBAR_KEY, sidebar ? 'closed' : 'open');
                    setSidebar(!sidebar);
                  }}
                  {...(darfOrdnen && offenHier
                    ? {
                        canIndent: indentBlock(seiten, note.id, 1) !== null,
                        canOutdent: indentBlock(seiten, note.id, -1) !== null,
                        onIndent: (d: 1 | -1) => {
                          const neu = indentBlock(seiten, note.id, d);
                          if (neu) void seitenOrdnen(neu);
                        },
                      }
                    : {})}
                  subpages={offenerBlock.length > 1 ? offenerBlock.length - 1 : 0}
                  {...(darfMails
                    ? {
                        onMailFiles: (files: File[], insert: (text: string) => void) =>
                          setMailAblage({ files, folder: note.folder, insert }),
                      }
                    : {})}
                  onRename={async (neu) => {
                    await autosave.flush();
                    const res = await updateNote(nbRef, note.id, { title: neu });
                    autosave.adoptVersion(res.version);
                    setFrischAngelegt(null);
                    neuLaden();
                  }}
                  onMove={async (ziel) => {
                    const nach = ziel.trim() === '' ? null : cleanSectionName(ziel);
                    if (nach === null && ziel.trim() !== '')
                      throw new Error(t('notebook.invalidSection'));
                    setAbschnitt(await verschiebenMitRueckweg(note.id, nach));
                    neuLaden();
                  }}
                  onVisibility={async (v) => {
                    const res = await updateNote(nbRef, note.id, { visibility: v });
                    autosave.adoptVersion(res.version);
                    neuLaden();
                  }}
                  onDelete={(mitUnterseiten) => seiteInPapierkorb(note.id, mitUnterseiten)}
                />
              </Suspense>
            )}
          </div>
        </div>
        {note && sidebar && !inhaltSicht && (
          <aside
            className="fixed inset-y-0 right-0 z-30 w-80 max-w-full border-l border-edge bg-surface shadow-xl 2xl:static 2xl:z-auto 2xl:w-72 2xl:shrink-0 2xl:shadow-none"
            aria-label={t('notebook.sidebar')}
          >
            <button
              type="button"
              className="flex w-full border-b border-edge px-3 py-2 text-content-muted hover:text-content 2xl:hidden"
              onClick={() => setSidebar(false)}
              aria-label={t('notebook.sidebarHide')}
              title={t('notebook.sidebarHide')}
            >
              <X className="ml-auto h-4 w-4" aria-hidden="true" />
            </button>
            <Suspense fallback={null}>
              <NotebookSidebar
                nbRef={nbRef}
                note={note}
                readOnly={readOnly}
                panels={panels}
                text={autosave.text}
                request={leistenWunsch}
                onJump={(line) => {
                  editorApi.current?.jumpToLine(line);
                  // As a drawer (narrow screen) the bar covers the spot it leads to.
                  if (!window.matchMedia?.('(min-width: 1536px)').matches) setSidebar(false);
                }}
                onOpen={(id) => void oeffnen(id)}
                onChanged={neuLaden}
                folders={ordner}
                onCreateLinked={anlegenAusVerweis}
              />
            </Suspense>
          </aside>
        )}
      </div>
      {ordnen !== undefined && (
        <Suspense fallback={null}>
          <NotebookStructure
            nbRef={nbRef}
            section={ordnen}
            onChanged={neuLaden}
            onOpen={(id) => {
              setOrdnen(undefined);
              void oeffnen(id);
            }}
            onClose={() => setOrdnen(undefined)}
          />
        </Suspense>
      )}
      {umzug && (
        <Suspense fallback={null}>
          <NotebookMoveCollection
            nbRef={nbRef}
            note={umzug}
            targets={zielbereiche.data ?? []}
            beforeRun={() => autosave.flush()}
            onMoved={() => {
              neuLaden();
              void oeffnen(null);
            }}
            onClose={() => setUmzug(null)}
          />
        </Suspense>
      )}
      {umbau && note && (
        <Suspense fallback={null}>
          <NotebookRestructure
            mode={umbau}
            nbRef={nbRef}
            note={{ id: note.id, title: note.title, bodyMd: autosave.text }}
            pages={eintraege}
            beforeRun={() => autosave.flush()}
            onChanged={() => {
              neuLaden();
              void seite.refetch();
            }}
            onOpen={(id) => void oeffnen(id)}
            onClose={() => setUmbau(null)}
          />
        </Suspense>
      )}
      {mailAblage && (
        <Suspense fallback={null}>
          <NotebookMailDialog
            nbRef={nbRef}
            files={mailAblage.files}
            folder={mailAblage.folder}
            sections={abschnitte.map((a) => a.path)}
            {...(cfg.visibility ? { fixedVisibility: cfg.visibility } : {})}
            onFiled={(titles) => {
              neuLaden();
              // From the editor: links at the caret — the text of the mail
              // stays in its own note.
              if (mailAblage.insert && titles.length > 0) mailAblage.insert(mailLinks(titles));
            }}
            onOpen={(id) => {
              setMailAblage(null);
              void oeffnen(id);
            }}
            onClose={() => setMailAblage(null)}
          />
        </Suspense>
      )}
      {importOffen && (
        <Suspense fallback={null}>
          <NotebookImport
            nbRef={nbRef}
            {...(cfg.visibility ? { fixedVisibility: cfg.visibility } : {})}
            onClose={() => setImportOffen(false)}
            {...(cfg.aiAssist === true
              ? {
                  onSuggestStructure: (ordner: string | null) => {
                    setImportOffen(false);
                    setOrdnen(ordner);
                  },
                }
              : {})}
            onImported={(ordner) => {
              neuLaden();
              if (ordner !== null) abschnittWaehlen(ordner);
            }}
          />
        </Suspense>
      )}
      {menue && (
        <NotebookContextMenu
          at={kontext!.at}
          title={menue.title}
          items={menue.items}
          onClose={kontextZu}
        />
      )}
      <NotebookUndo schritt={rueckweg} onClose={rueckwegZu} onError={setFehler} />
    </div>
  );
}
