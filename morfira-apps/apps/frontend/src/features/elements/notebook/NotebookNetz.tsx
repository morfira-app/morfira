import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LocateFixed, Maximize2, X } from 'lucide-react';
import { fitViewBox, layoutGraph, zoomViewBox, type ViewBox } from '../graph/graph.js';
import { linkNote, loadGraph, loadPanel, type NotebookRef } from './notebook-api.js';
import type { NotebookFolder } from './notebook-model.js';
import {
  abschnittsFarbe,
  beschriftungsPlatz,
  mitBeschriftung,
  netzAufbauen,
  type NetzKnoten,
} from './notebook-netz-model.js';
import { FARBE } from './notebook-style.js';

interface Props {
  nbRef: NotebookRef;
  noteId: string;
  /** State of the page — a new link in the text changes the network. */
  version: number | null;
  folders: readonly NotebookFolder[];
  readOnly: boolean;
  onOpen: (id: string) => void;
  /** After a link was set: the text of the page has changed. */
  onChanged: () => void;
  /** Creates the page for an open link — absent if the element may not create. */
  onCreateLinked?: ((title: string) => Promise<void>) | undefined;
}

const W = 400;
const H = 340;
const LABEL_MAX = 22;
const TIEFE_KEY = 'morfira-notebook-netz-tiefe';
const VORSCHLAG_KEY = 'morfira-notebook-netz-vorschlaege';

const lies = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const schreib = (key: string, wert: string) => {
  try {
    window.localStorage.setItem(key, wert);
  } catch {
    /* private window: then it is simply not remembered */
  }
};

const gleich = (a: ViewBox, b: ViewBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * The “Netz” (network) tab (ADR 0530): the surroundings of the open page,
 * one or two levels deep. Real links with an arrow, suggestions from “Verwandt” (related) and “Erwähnt” (mentioned)
 * dashed, missing pages hollow. A click opens a page **in the notebook**; a suggestion
 * or a missing page is first chosen, then the human decides — no click on the picture
 * silently changes a text.
 */
export default function NotebookNetz({
  nbRef,
  noteId,
  version,
  folders,
  readOnly,
  onOpen,
  onChanged,
  onCreateLinked,
}: Props) {
  const { t } = useTranslation();
  const markerId = useId().replace(/:/g, '');
  const [tiefe, setTiefe] = useState<1 | 2>(() => (lies(TIEFE_KEY) === '2' ? 2 : 1));
  const [vorschlaege, setVorschlaege] = useState(() => lies(VORSCHLAG_KEY) !== 'aus');
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [ueber, setUeber] = useState<string | null>(null);
  // Shown large: the same drawing as a surface over the page — the bar is too narrow for a network with
  // thirty neighbors (walkthrough 2026-11-27).
  const [gross, setGross] = useState(false);
  const qc = useQueryClient();

  useEffect(() => setGewaehlt(null), [noteId]);

  const basisKey = [nbRef.appId, nbRef.elementId, nbRef.recordKey ?? '', noteId] as const;
  const graph = useQuery({
    queryKey: ['notebook-graph', ...basisKey, tiefe, version],
    queryFn: () => loadGraph(nbRef, noteId, tiefe),
  });
  // The same keys as the tabs “Verwandt” and “Erwähnt” — whoever had both open already
  // does not wait here again.
  const panelKey = (p: 'related' | 'mentions') =>
    ['notebook-panel', nbRef.appId, nbRef.elementId, noteId, p, version] as const;
  const verwandt = useQuery({
    queryKey: panelKey('related'),
    queryFn: () => loadPanel(nbRef, noteId, 'related'),
    enabled: vorschlaege,
  });
  const erwaehnt = useQuery({
    queryKey: panelKey('mentions'),
    queryFn: () => loadPanel(nbRef, noteId, 'mentions'),
    enabled: vorschlaege,
  });

  const netz = useMemo(() => {
    if (!graph.data) return null;
    return netzAufbauen(
      graph.data,
      vorschlaege ? { related: verwandt.data ?? [], mentions: erwaehnt.data ?? [] } : null
    );
  }, [graph.data, vorschlaege, verwandt.data, erwaehnt.data]);

  const bild = useMemo(() => {
    if (!netz) return null;
    // The center first: the layout begins on a circle, the first position is pure convention — the center
    // is pulled by the pull toward the center and by its many edges.
    const sortiert = [...netz.knoten].sort((a, b) => a.abstand - b.abstand);
    const pos = layoutGraph(
      sortiert.map((k) => ({ id: k.id, label: k.title })),
      netz.kanten,
      { width: W, height: H }
    );
    const byId = new Map(pos.map((p) => [p.id, p]));
    return { pos: byId, knoten: sortiert };
  }, [netz]);

  const fitted = useMemo(
    () =>
      fitViewBox(bild ? [...bild.pos.values()] : [], {
        aspect: W / H,
        labelWidth: 110,
        margin: 18,
      }),
    [bild]
  );
  const [view, setView] = useState<ViewBox>(fitted);
  useEffect(() => setView((v) => (gleich(v, fitted) ? v : fitted)), [fitted]);

  // Mouse wheel zooms around the pointer, dragging pans — as in the Knowledge network.
  const svgRef = useRef<SVGSVGElement | null>(null);
  // The actual width in pixels: type and dots are sized by it, not by
  // the computation area — in the bar, only 220 px wide, the type would otherwise be 6 px small.
  const [breite, setBreite] = useState(W);
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const mitSvg = useCallback((el: SVGSVGElement | null) => {
    svgRef.current = el;
    setSvgEl(el);
  }, []);
  useEffect(() => {
    if (!svgEl) return;
    const messen = () => {
      const w = svgEl.getBoundingClientRect().width;
      if (w > 0) setBreite(w);
    };
    messen();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(messen);
    ro.observe(svgEl);
    return () => ro.disconnect();
  }, [svgEl]);
  useEffect(() => {
    if (!gross) return;
    const zu = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGross(false);
    };
    window.addEventListener('keydown', zu);
    return () => window.removeEventListener('keydown', zu);
  }, [gross]);
  const punkt = useCallback(
    (cx: number, cy: number) => {
      const r = svgRef.current?.getBoundingClientRect();
      if (!r) return { x: view.x + view.w / 2, y: view.y + view.h / 2 };
      return {
        x: view.x + ((cx - r.left) / (r.width || 1)) * view.w,
        y: view.y + ((cy - r.top) / (r.height || 1)) * view.h,
      };
    },
    [view]
  );
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = punkt(e.clientX, e.clientY);
      setView((v) => zoomViewBox(v, e.deltaY < 0 ? 0.85 : 1 / 0.85, at));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [punkt, svgEl]);
  const zug = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = zug.current;
    const r = svgRef.current?.getBoundingClientRect();
    if (!d || !r) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    if (!d.moved) return;
    const dx = ((e.clientX - d.x) / (r.width || 1)) * view.w;
    const dy = ((e.clientY - d.y) / (r.height || 1)) * view.h;
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
  };
  const zugEnde = () => setTimeout(() => (zug.current = null), 0);

  const nachher = () => {
    void qc.invalidateQueries({ queryKey: ['notebook-graph', ...basisKey] });
    void qc.invalidateQueries({
      queryKey: ['notebook-panel', nbRef.appId, nbRef.elementId, noteId],
    });
    setGewaehlt(null);
    onChanged();
  };
  const verlinken = useMutation({
    mutationFn: (k: NetzKnoten) => linkNote(nbRef, noteId, k.title, k.mode ?? 'see_also'),
    onSuccess: nachher,
  });
  const anlegen = useMutation({
    mutationFn: async (k: NetzKnoten) => {
      if (onCreateLinked) await onCreateLinked(k.title);
    },
  });

  const waehle = (k: NetzKnoten) => {
    if (zug.current?.moved) return;
    if (k.art === 'seite' && k.noteId) onOpen(k.noteId);
    else if (k.art === 'vorschlag' || k.art === 'fehlt') setGewaehlt(k.id);
  };

  const nachbarn = useMemo(() => {
    if (!ueber || !netz) return null;
    const set = new Set([ueber]);
    for (const e of netz.kanten) {
      if (e.from === ueber) set.add(e.to);
      if (e.to === ueber) set.add(e.from);
    }
    return set;
  }, [ueber, netz]);

  const auswahl = netz?.knoten.find((k) => k.id === gewaehlt) ?? null;
  const scale = view.w / Math.max(80, breite);
  const anzahl = netz?.knoten.length ?? 0;
  const platz = beschriftungsPlatz(breite);
  const radius = (k: NetzKnoten) => (k.art === 'mitte' ? 9 : k.abstand >= 2 ? 4.5 : 6.5) * scale;

  const knopf = (an: boolean) =>
    `rounded px-1.5 py-0.5 ${an ? 'bg-surface-muted font-medium text-content' : 'text-content-muted hover:text-content'}`;

  const inhalt = (
    <>
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <span className="text-content-muted">{t('notebook.netz.depth')}</span>
        {([1, 2] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={tiefe === d}
            className={knopf(tiefe === d)}
            onClick={() => {
              setTiefe(d);
              schreib(TIEFE_KEY, String(d));
            }}
          >
            {d}
          </button>
        ))}
        <label className="ml-2 flex items-center gap-1 text-content-muted">
          <input
            type="checkbox"
            checked={vorschlaege}
            onChange={(e) => {
              setVorschlaege(e.target.checked);
              schreib(VORSCHLAG_KEY, e.target.checked ? 'an' : 'aus');
            }}
          />
          {t('notebook.netz.suggestions')}
        </label>
        <button
          type="button"
          className="ml-auto rounded p-1 text-content-muted hover:bg-surface-muted hover:text-content"
          title={t('graph.fit')}
          aria-label={t('graph.fit')}
          onClick={() => setView(fitted)}
        >
          <LocateFixed className="h-3.5 w-3.5" />
        </button>
        {!gross && anzahl > 1 && (
          <button
            type="button"
            className="rounded p-1 text-content-muted hover:bg-surface-muted hover:text-content"
            title={t('notebook.netz.large')}
            aria-label={t('notebook.netz.large')}
            onClick={() => setGross(true)}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        )}
        {gross && (
          <button
            type="button"
            className="rounded p-1 text-content-muted hover:bg-surface-muted hover:text-content"
            title={t('notebook.netz.close')}
            aria-label={t('notebook.netz.close')}
            onClick={() => setGross(false)}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {graph.isLoading && <p className="text-content-muted">…</p>}
      {graph.error && <p className="text-red-600 dark:text-red-400">{t('notebook.panelError')}</p>}
      {netz && bild && anzahl <= 1 && (
        <p className="text-content-muted">{t('notebook.panelEmpty.graph')}</p>
      )}
      {netz && bild && anzahl > 1 && (
        <svg
          ref={mitSvg}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          className={`${gross ? 'min-h-0 w-full flex-1' : 'aspect-[40/34] w-full'} cursor-grab touch-none select-none rounded border border-edge bg-surface active:cursor-grabbing`}
          role="group"
          aria-label={t('notebook.netz.aria')}
          onPointerDown={(e) => (zug.current = { x: e.clientX, y: e.clientY, moved: false })}
          onPointerMove={onPointerMove}
          onPointerUp={zugEnde}
          onPointerLeave={zugEnde}
        >
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 z" className="fill-current text-content-muted" />
            </marker>
          </defs>
          {netz.kanten.map((e) => {
            const a = bild.pos.get(e.from);
            const b = bild.pos.get(e.to);
            const kb = netz.knoten.find((k) => k.id === e.to);
            if (!a || !b || !kb) return null;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            // The arrow ends at the edge of the target, not at its center — otherwise the tip would vanish.
            const kuerzen = radius(kb) + 2 * scale;
            const x2 = b.x - (dx / len) * kuerzen;
            const y2 = b.y - (dy / len) * kuerzen;
            const hell = !nachbarn || (nachbarn.has(e.from) && nachbarn.has(e.to));
            const vorschlag = e.art === 'vorschlag';
            // Lines between two neighbors step back — the links of the center stand in front.
            const anMitte = e.from === graph.data?.center || e.to === graph.data?.center;
            const deckung = !hell ? 0.15 : vorschlag ? 0.8 : anMitte || nachbarn ? 1 : 0.3;
            return (
              <line
                key={`${e.from}>${e.to}`}
                x1={a.x}
                y1={a.y}
                x2={x2}
                y2={y2}
                className={
                  vorschlag
                    ? 'stroke-current text-accent'
                    : 'stroke-current text-gray-400 dark:text-gray-500'
                }
                strokeWidth={1.2 * scale}
                strokeDasharray={vorschlag ? `${4 * scale} ${3 * scale}` : undefined}
                opacity={deckung}
                {...(vorschlag ? {} : { markerEnd: `url(#${markerId})` })}
              />
            );
          })}
          {bild.knoten.map((k) => {
            const p = bild.pos.get(k.id);
            if (!p) return null;
            const r = radius(k);
            const farbe = abschnittsFarbe(k.folder, folders);
            const ton = farbe ? FARBE[farbe].text : 'text-content-muted';
            const dunkel = nachbarn !== null && !nachbarn.has(k.id);
            const zeigen = mitBeschriftung(k, anzahl, platz) || ueber === k.id || gewaehlt === k.id;
            const klickbar = k.art !== 'mitte';
            const titel =
              k.title.length > LABEL_MAX ? `${k.title.slice(0, LABEL_MAX - 1)}…` : k.title;
            return (
              <g
                key={k.id}
                data-testid={`netz-knoten-${k.art}`}
                opacity={dunkel ? 0.3 : 1}
                className={klickbar ? 'cursor-pointer' : undefined}
                onPointerEnter={() => setUeber(k.id)}
                onPointerLeave={() => setUeber(null)}
                onClick={() => waehle(k)}
                {...(klickbar
                  ? {
                      role: 'button',
                      tabIndex: 0,
                      'aria-label': t(`notebook.netz.node.${k.art}`, { title: k.title }),
                      onKeyDown: (e: React.KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          waehle(k);
                        }
                      },
                    }
                  : {})}
              >
                <title>{k.title}</title>
                {k.art === 'mitte' && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r + 3 * scale}
                    className="fill-none stroke-current text-accent"
                    strokeWidth={2 * scale}
                  />
                )}
                {k.art === 'fehlt' || k.art === 'vorschlag' ? (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r}
                    className={`fill-surface stroke-current ${k.art === 'vorschlag' ? 'text-accent' : 'text-content-muted'}`}
                    strokeWidth={1.5 * scale}
                    strokeDasharray={
                      k.art === 'vorschlag' ? `${2.5 * scale} ${2 * scale}` : undefined
                    }
                  />
                ) : (
                  <circle cx={p.x} cy={p.y} r={r} className={`fill-current ${ton}`} />
                )}
                {gewaehlt === k.id && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r + 3 * scale}
                    className="fill-none stroke-current text-content"
                    strokeWidth={1.5 * scale}
                  />
                )}
                {zeigen && (
                  <text
                    x={p.x + r + 3 * scale}
                    y={p.y + 3.5 * scale}
                    fontSize={11 * scale}
                    paintOrder="stroke"
                    strokeWidth={3 * scale}
                    className={`stroke-surface ${
                      k.art === 'mitte'
                        ? 'fill-content font-semibold'
                        : k.art === 'fehlt'
                          ? 'fill-content-muted italic'
                          : 'fill-content'
                    }`}
                  >
                    {titel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}

      {auswahl && (
        <div
          className="flex flex-wrap items-center gap-1 rounded border border-edge p-2 text-xs"
          data-testid="netz-auswahl"
        >
          <span className="min-w-0 flex-1 truncate">
            {t(
              auswahl.art === 'fehlt'
                ? 'notebook.netz.missingHint'
                : auswahl.mode === 'mention'
                  ? 'notebook.netz.mentionHint'
                  : 'notebook.netz.relatedHint',
              { title: auswahl.title }
            )}
          </span>
          {auswahl.art === 'vorschlag' && !readOnly && (
            <button
              type="button"
              className="rounded px-2 py-0.5 text-accent hover:bg-surface-muted disabled:opacity-50"
              disabled={verlinken.isPending}
              onClick={() => verlinken.mutate(auswahl)}
            >
              {auswahl.mode === 'mention' ? t('notebook.linkMention') : t('notebook.linkSeeAlso')}
            </button>
          )}
          {auswahl.art === 'vorschlag' && auswahl.noteId && (
            <button
              type="button"
              className="rounded px-2 py-0.5 text-accent hover:bg-surface-muted"
              onClick={() => onOpen(auswahl.noteId!)}
            >
              {t('notebook.netz.open')}
            </button>
          )}
          {auswahl.art === 'fehlt' && !readOnly && onCreateLinked && (
            <button
              type="button"
              className="rounded px-2 py-0.5 text-accent hover:bg-surface-muted disabled:opacity-50"
              disabled={anlegen.isPending}
              onClick={() => anlegen.mutate(auswahl)}
            >
              {t('notebook.netz.create')}
            </button>
          )}
          <button
            type="button"
            className="rounded px-1 text-content-muted hover:text-content"
            aria-label={t('notebook.netz.deselect')}
            title={t('notebook.netz.deselect')}
            onClick={() => setGewaehlt(null)}
          >
            ×
          </button>
          {(verlinken.error || anlegen.error) && (
            <p className="w-full text-red-600 dark:text-red-400">{t('notebook.panelError')}</p>
          )}
        </div>
      )}
    </>
  );

  if (gross) {
    return (
      <div data-testid="notebook-netz">
        <p className="text-xs text-content-muted">{t('notebook.netz.shownLarge')}</p>
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('notebook.netz.aria')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setGross(false);
          }}
        >
          <div className="flex h-[85vh] w-full max-w-6xl flex-col gap-2 rounded-lg border border-edge bg-surface p-3 text-sm shadow-xl">
            {inhalt}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="notebook-netz">
      {inhalt}
      {netz && anzahl > 1 && (
        <p className="text-xs text-content-muted">{t('notebook.netz.legend')}</p>
      )}
    </div>
  );
}
