import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  linkNote,
  loadGraph,
  loadPanel,
  readRevision,
  restoreRevision,
  type NotebookRef,
  type Panel,
} from './notebook-api.js';
import { computeLineDiff, diffStats } from '../diff/diff.js';
import DiffLines from '../diff/DiffLines.js';
import type { NotebookFolder, NotebookNote } from './notebook-model.js';
import { ausgehend } from './notebook-netz-model.js';
import { outlineOf, plainHeading } from '../../markdown-editor/outline.js';
import { copyToClipboard } from '../../../lib/clipboard.js';

const NotebookComments = lazy(() => import('./NotebookComments.js'));
const NotebookNetz = lazy(() => import('./NotebookNetz.js'));

type Reiter = 'outline' | 'graph' | 'backlinks' | 'outgoing' | 'comments' | Panel;
/** Tabs that do not load through `loadPanel` — they bring their data themselves. */
const OHNE_ABRUF: readonly Reiter[] = ['outline', 'graph', 'backlinks', 'outgoing', 'comments'];

interface Props {
  nbRef: NotebookRef;
  note: NotebookNote;
  readOnly: boolean;
  /** Which tabs the element shows (configuration `panels`); empty = all. */
  panels: readonly Reiter[];
  onOpen: (id: string) => void;
  /** After a change to the page (version restored, link set). */
  onChanged: () => void;
  /** Sections with their colors — the network colors the pages by them (ADR 0530). */
  folders?: readonly NotebookFolder[];
  /** Creates the page for an open link; absent if the element may not create. */
  onCreateLinked?: ((title: string) => Promise<void>) | undefined;
  /** The text of the page as it currently stands in the editor — for the outline. */
  text: string;
  /** Jumps in the editor to a line (from 0). */
  onJump: (line: number) => void;
  /**
   * A request from outside: show this tab — for comments, with the text passage a comment is
   * being started on (`quote`) or whose comment is meant (`focusQuote`). `key` triggers it.
   */
  request?: { tab: Reiter; quote?: string; focusQuote?: string; key: number } | null;
}

/**
 * The tab last open — remembered per browser like “Leiste offen/zu” (bar open/closed). The bar is briefly detached when the
 * page changes (until the new one is loaded); without remembering, “Gliederung” (outline) would stand there again afterwards,
 * and whoever clicks through the network would lose their tab at every step (walkthrough 2026-11-27).
 */
const REITER_KEY = 'morfira-notebook-sidebar-tab';
const gemerkterReiter = (): string | null => {
  try {
    return window.localStorage.getItem(REITER_KEY);
  } catch {
    return null;
  }
};
const reiterMerken = (r: string) => {
  try {
    window.localStorage.setItem(REITER_KEY, r);
  } catch {
    /* private window: then it is simply not remembered */
  }
};

export const ALLE_REITER: readonly Reiter[] = [
  'outline',
  'graph',
  'backlinks',
  'outgoing',
  'comments',
  'revisions',
  'proposals',
  'related',
  'mentions',
];

const zeit = (v: unknown) => {
  if (typeof v !== 'string') return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
};

/**
 * The notebook's sidebar: what else there is for the open page. Each tab
 * loads **only when it is open** — on the old notes page “Verwandt” (related) loaded on every switch
 * and held up the editor for up to 20 s (phase 0).
 */
export default function NotebookSidebar({
  nbRef,
  note,
  readOnly,
  panels,
  onOpen,
  onChanged,
  text,
  onJump,
  request,
  folders = [],
  onCreateLinked,
}: Props) {
  const { t } = useTranslation();
  const gliederung = useMemo(() => outlineOf(text), [text]);
  const obersteEbene = Math.min(6, ...gliederung.map((e) => e.level));
  const [kopiert, setKopiert] = useState<number | null>(null);
  const reiter = panels.length > 0 ? panels : ALLE_REITER;
  const [offen, setOffenRoh] = useState<Reiter>(() => {
    const g = gemerkterReiter();
    return g && (reiter as readonly string[]).includes(g)
      ? (g as Reiter)
      : (reiter[0] ?? 'backlinks');
  });
  const setOffen = (r: Reiter) => {
    setOffenRoh(r);
    reiterMerken(r);
  };
  // Comment on a text passage that was marked in the editor — until it is submitted or discarded.
  const [zitat, setZitat] = useState<string | null>(null);
  const [gemeint, setGemeint] = useState<string | null>(null);
  const wunsch = request?.key ?? 0;
  useEffect(() => {
    if (!request) return;
    if (reiter.includes(request.tab)) setOffen(request.tab);
    if (request.quote !== undefined) setZitat(request.quote);
    setGemeint(request.focusQuote ?? null);
    // Only the key triggers: the same request should not take effect again on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wunsch]);
  // Another page: the begun text passage no longer belongs to it.
  useEffect(() => {
    setZitat(null);
    setGemeint(null);
  }, [note.id]);
  const [bestaetigen, setBestaetigen] = useState<number | null>(null);
  // Version comparison (phase 6): then → now, like the `diff` element of the old page.
  const [vergleich, setVergleich] = useState<number | null>(null);
  const fassung = useQuery({
    queryKey: ['notebook-revision', nbRef.appId, nbRef.elementId, note.id, vergleich],
    queryFn: () => readRevision(nbRef, note.id, vergleich!),
    enabled: vergleich !== null,
  });
  const qc = useQueryClient();

  const panel = OHNE_ABRUF.includes(offen) ? null : (offen as Panel);
  const { data, isLoading, error } = useQuery({
    queryKey: ['notebook-panel', nbRef.appId, nbRef.elementId, note.id, panel, note.version],
    queryFn: () => loadPanel(nbRef, note.id, panel!),
    enabled: panel !== null,
  });

  const nachher = () => {
    void qc.invalidateQueries({
      queryKey: ['notebook-panel', nbRef.appId, nbRef.elementId, note.id],
    });
    onChanged();
  };
  const zurueck = useMutation({
    mutationFn: (version: number) => restoreRevision(nbRef, note.id, version),
    onSuccess: () => {
      setBestaetigen(null);
      nachher();
    },
  });
  const verlinken = useMutation({
    mutationFn: (v: { title: string; mode: 'mention' | 'see_also' }) =>
      linkNote(nbRef, note.id, v.title, v.mode),
    onSuccess: nachher,
  });

  // “Ausgehend” (outgoing) is the first level of the network — the same fetch, the same cache.
  const aus = useQuery({
    queryKey: [
      'notebook-graph',
      nbRef.appId,
      nbRef.elementId,
      nbRef.recordKey ?? '',
      note.id,
      1,
      note.version,
    ],
    queryFn: () => loadGraph(nbRef, note.id, 1),
    enabled: offen === 'outgoing',
  });
  const ausgehende = aus.data ? ausgehend(aus.data) : [];
  const anlegen = useMutation({
    mutationFn: async (titel: string) => {
      if (onCreateLinked) await onCreateLinked(titel);
    },
  });

  const zeilen: Record<string, unknown>[] =
    offen === 'outline' || offen === 'comments' || offen === 'graph' || offen === 'outgoing'
      ? []
      : offen === 'backlinks'
        ? note.backlinks
        : Array.isArray(data)
          ? data
          : [];

  const titel = (z: Record<string, unknown>) => String(z['title'] ?? '');
  const id = (z: Record<string, unknown>) => String(z['id'] ?? '');
  const knopf =
    'shrink-0 rounded px-2 py-0.5 text-xs text-accent hover:bg-surface-muted disabled:opacity-50';

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="notebook-sidebar">
      <div className="flex flex-wrap gap-1 border-b border-edge p-2" role="tablist">
        {reiter.map((r) => (
          <button
            key={r}
            type="button"
            role="tab"
            aria-selected={offen === r}
            onClick={() => setOffen(r)}
            className={`rounded px-2 py-1 text-xs ${
              offen === r
                ? 'bg-surface-muted font-medium text-content'
                : 'text-content-muted hover:text-content'
            }`}
          >
            {t(`notebook.panel.${r}`)}
            {r === 'backlinks' && note.backlinks.length > 0 ? ` (${note.backlinks.length})` : ''}
            {r === 'proposals' && note.openProposals > 0 ? ` (${note.openProposals})` : ''}
            {r === 'comments' && (note.openComments ?? 0) > 0 ? ` (${note.openComments})` : ''}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 text-sm">
        {isLoading && panel !== null && <p className="text-content-muted">…</p>}
        {error && <p className="text-red-600 dark:text-red-400">{t('notebook.panelError')}</p>}
        {offen === 'comments' && (
          <Suspense fallback={<p className="text-content-muted">…</p>}>
            <NotebookComments
              nbRef={nbRef}
              noteId={note.id}
              text={text}
              onJump={onJump}
              quote={zitat}
              onQuoteUsed={() => setZitat(null)}
              focusQuote={gemeint}
            />
          </Suspense>
        )}
        {!isLoading &&
          !error &&
          zeilen.length === 0 &&
          (offen === 'backlinks' || panel !== null) && (
            <p className="text-content-muted">{t(`notebook.panelEmpty.${offen}`)}</p>
          )}
        {offen === 'graph' && (
          <Suspense fallback={<p className="text-content-muted">…</p>}>
            <NotebookNetz
              nbRef={nbRef}
              noteId={note.id}
              version={note.version}
              folders={folders}
              readOnly={readOnly}
              onOpen={onOpen}
              onChanged={onChanged}
              onCreateLinked={onCreateLinked}
            />
          </Suspense>
        )}
        {offen === 'outgoing' && (
          <>
            {aus.isLoading && <p className="text-content-muted">…</p>}
            {aus.error && (
              <p className="text-red-600 dark:text-red-400">{t('notebook.panelError')}</p>
            )}
            {aus.data && ausgehende.length === 0 && (
              <p className="text-content-muted">{t('notebook.panelEmpty.outgoing')}</p>
            )}
            <ul className="space-y-1" data-testid="notebook-outgoing">
              {ausgehende.map((n) =>
                n.missing ? (
                  <li key={n.id} className="flex items-center gap-1">
                    <span
                      className="min-w-0 flex-1 truncate italic text-content-muted"
                      title={t('notebook.netz.missingHint', { title: n.title })}
                    >
                      {n.title}
                    </span>
                    {!readOnly && onCreateLinked && (
                      <button
                        type="button"
                        className={knopf}
                        disabled={anlegen.isPending}
                        onClick={() => anlegen.mutate(n.title)}
                      >
                        {t('notebook.netz.create')}
                      </button>
                    )}
                  </li>
                ) : (
                  <li key={n.id}>
                    <button
                      type="button"
                      className="w-full truncate text-left hover:underline"
                      onClick={() => onOpen(n.id)}
                    >
                      {n.title}
                    </button>
                  </li>
                )
              )}
            </ul>
          </>
        )}
        {offen === 'outline' && gliederung.length === 0 && (
          <p className="text-content-muted">{t('notebook.panelEmpty.outline')}</p>
        )}
        {offen === 'outline' && (
          <ul className="space-y-0.5" data-testid="notebook-outline">
            {gliederung.map((e) => (
              <li key={`${e.line}-${e.title}`} className="group flex items-center gap-1">
                <button
                  type="button"
                  className={`min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left hover:bg-surface-muted ${
                    e.level === obersteEbene ? 'font-medium text-content' : 'text-content-muted'
                  }`}
                  style={{ paddingLeft: `${0.25 + (e.level - obersteEbene) * 0.8}rem` }}
                  onClick={() => onJump(e.line)}
                >
                  {plainHeading(e.title)}
                </button>
                <button
                  type="button"
                  className="shrink-0 rounded px-1 text-xs text-content-muted opacity-0 hover:bg-surface-muted focus:opacity-100 group-hover:opacity-100"
                  title={t('notebook.copySectionLink')}
                  aria-label={t('notebook.copySectionLink')}
                  onClick={() => {
                    // The link in the notebook's notation — insertable into any other page.
                    void copyToClipboard(`[[${note.title}#${plainHeading(e.title)}]]`).then(
                      (ok) => {
                        if (!ok) return;
                        setKopiert(e.line);
                        setTimeout(() => setKopiert(null), 1500);
                      }
                    );
                  }}
                >
                  {kopiert === e.line ? '✓' : '🔗'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <ul className="space-y-1">
          {zeilen.map((z, i) => {
            if (offen === 'revisions') {
              const v = Number(z['version']);
              return (
                <li key={v || i} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">
                    {t('notebook.version', { version: v })}{' '}
                    <span className="text-content-muted">
                      {zeit(z['created_at'])}{' '}
                      {z['created_by'] ? `· ${String(z['created_by'])}` : ''}
                    </span>
                  </span>
                  {v !== note.version && (
                    <button
                      type="button"
                      className={knopf}
                      aria-pressed={vergleich === v}
                      onClick={() => setVergleich(vergleich === v ? null : v)}
                    >
                      {t('notebook.compare')}
                    </button>
                  )}
                  {!readOnly && v !== note.version && (
                    <button
                      type="button"
                      className={knopf}
                      disabled={zurueck.isPending}
                      onClick={() => (bestaetigen === v ? zurueck.mutate(v) : setBestaetigen(v))}
                    >
                      {bestaetigen === v ? t('notebook.restoreConfirm') : t('notebook.restore')}
                    </button>
                  )}
                </li>
              );
            }
            if (offen === 'proposals') {
              return (
                <li key={id(z) || i} className="rounded border border-edge p-2">
                  <div>{String(z['reason'] ?? '')}</div>
                  <div className="text-xs text-content-muted">
                    {t(`notebook.origin.${String(z['origin'] ?? 'human')}`, {
                      defaultValue: String(z['origin'] ?? ''),
                    })}{' '}
                    · {zeit(z['created_at'])}
                  </div>
                </li>
              );
            }
            const zielTitel = titel(z);
            return (
              <li key={id(z) || zielTitel || i} className="flex items-center gap-1">
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left hover:underline"
                  onClick={() => id(z) && onOpen(id(z))}
                  disabled={!id(z)}
                >
                  {zielTitel}
                  {offen === 'mentions' && z['count'] ? (
                    <span className="text-content-muted"> ×{String(z['count'])}</span>
                  ) : null}
                </button>
                {!readOnly && (offen === 'related' || offen === 'mentions') && (
                  <button
                    type="button"
                    className={knopf}
                    disabled={verlinken.isPending}
                    onClick={() =>
                      verlinken.mutate({
                        title: zielTitel,
                        mode: offen === 'related' ? 'see_also' : 'mention',
                      })
                    }
                  >
                    {offen === 'related' ? t('notebook.linkSeeAlso') : t('notebook.linkMention')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {offen === 'revisions' && vergleich !== null && (
          <div className="mt-3 border-t border-edge pt-2" data-testid="notebook-compare">
            {fassung.isLoading && <p className="text-content-muted">…</p>}
            {fassung.data &&
              (() => {
                const zeilenDiff = computeLineDiff(fassung.data.bodyMd, fassung.data.currentBodyMd);
                const { added, removed } = diffStats(zeilenDiff);
                return (
                  <>
                    <p className="mb-1 text-xs text-content-muted">
                      {t('notebook.compareHead', { version: vergleich, added, removed })}
                    </p>
                    <DiffLines lines={zeilenDiff} />
                  </>
                );
              })()}
          </div>
        )}
      </div>
    </div>
  );
}
