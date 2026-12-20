import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type { ElementProps } from '../registry.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { executeElementAction } from '../element-action.js';
import { resolveRowTemplate } from '../table/formatters.js';
import {
  degrees,
  edgeLines,
  fitViewBox,
  splitIsolated,
  zoomViewBox,
  type GraphEdge,
  type GraphNode,
  type ViewBox,
} from './graph.js';
import {
  beschriftete,
  beschriftungsPlatz,
  filtern,
  gruppeVon,
  gruppenMitFarbe,
  OHNE_TON,
  schlagworte,
  treffer,
  verbundenProzent,
  type AnsichtKnoten,
} from './graph-ansicht.js';
import { useGraphLayout } from './use-graph-layout.js';
import ElementGearSlot from '../ElementGearSlot.js';

interface GraphConfig {
  title?: string;
  /** Field of the first data row with the node array (default `nodes`) or edge array (`edges`). */
  nodesField?: string;
  edgesField?: string;
  /** Field names within a node/an edge. */
  idField?: string;
  labelField?: string;
  fromField?: string;
  toField?: string;
  /**
   * Target on clicking a node, e.g. `/${app.APP_SLUG}/notizen?note_id=${row.id}`.
   * `${row.<feld>}` comes from the node, other tokens from the page. Empty = display only.
   */
  itemUrl?: string;
  /**
   * Nodes without an edge: `list` (default) puts them as a list below the network, `inline` leaves them in the
   * network. In the network they are only ballast — they have no line from which anything could be read.
   */
  isolatedMode?: 'list' | 'inline';
  /** Field of the node by which to color and filter (e.g. `folder`); empty = one color. */
  groupField?: string;
  /** For paths (`a/b/c`): how many levels the group forms (default 1). */
  groupDepth?: number;
  /** Field of the node with a list of keywords — if set, the keyword filter exists. */
  tagsField?: string;
  /** Field that marks a node as missing (`true`) — it is drawn hollow. */
  missingField?: string;
  /** Edges with an arrow in the direction from `from` to `to`. */
  directed?: boolean;
}

const W = 800;
const H = 520;
const SIZE = { width: W, height: H };
const LABEL_MAX = 28;
/** Showing more highlights than labels covered the network. */
const TREFFER_BESCHRIFTET = 40;

/**
 * The empty row for empty data — **one** at module level. `initialData[0] ?? {}` created a new object per
 * render; `graph`, `fitted` and the effect that sets `view` hung on it — an
 * endless loop (“Maximum update depth exceeded”, ADR 0455).
 */
const LEERE_ZEILE: Record<string, unknown> = Object.freeze({}) as Record<string, unknown>;
const KEINE: ReadonlySet<string> = new Set();

/** Two sections are equal if all four values are equal — then the state stays put. */
function gleicheAnsicht(a: ViewBox, b: ViewBox): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/**
 * Draws a node/edge graph (force-directed, pure layout — no external package) as
 * SVG. The data come as **one** row `{ nodes, edges }` from the data source (e.g. the core's
 * `/notes/graph`); field names are configurable. With `itemUrl` a click on a node jumps
 * there; mouse wheel zooms, dragging pans, “Einpassen” (fit) shows everything again.
 *
 * Since ADR 0531: color and filter by group (`groupField`), keyword filter (`tagsField`),
 * search, arrows (`directed`), missing nodes hollow (`missingField`); large networks are computed by a web
 * worker, and only what has room is labeled — preferably the most connected.
 */
export default function GraphElement({ element, initialData }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as unknown as GraphConfig;
  const row = (initialData[0] as Record<string, unknown> | undefined) ?? LEERE_ZEILE;
  const ctx = usePageContext();
  const navigate = useNavigate();
  const markerId = useId().replace(/:/g, '');

  const [suche, setSuche] = useState('');
  const [ausgeblendet, setAusgeblendet] = useState<ReadonlySet<string>>(KEINE);
  const [tag, setTag] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  const daten = useMemo(() => {
    const rawNodes = (row[config.nodesField ?? 'nodes'] ?? []) as Record<string, unknown>[];
    const rawEdges = (row[config.edgesField ?? 'edges'] ?? []) as Record<string, unknown>[];
    const idF = config.idField ?? 'id';
    const labelF = config.labelField ?? 'title';
    const fromF = config.fromField ?? 'from';
    const toF = config.toField ?? 'to';
    const rawById = new Map<string, Record<string, unknown>>();
    const knoten: AnsichtKnoten[] = Array.isArray(rawNodes)
      ? rawNodes.map((nd) => {
          const id = String(nd[idF] ?? '');
          rawById.set(id, nd);
          const tags = config.tagsField ? nd[config.tagsField] : null;
          return {
            id,
            label: String(nd[labelF] ?? nd[idF] ?? ''),
            gruppe: config.groupField ? gruppeVon(nd[config.groupField], config.groupDepth) : null,
            tags: Array.isArray(tags) ? tags.filter((x): x is string => typeof x === 'string') : [],
            missing: config.missingField ? nd[config.missingField] === true : false,
          };
        })
      : [];
    const kanten: GraphEdge[] = Array.isArray(rawEdges)
      ? rawEdges.map((ed) => ({ from: String(ed[fromF] ?? ''), to: String(ed[toF] ?? '') }))
      : [];
    // Share connected across the **whole** set, not across the filtered section.
    const echte = knoten.filter((k) => !k.missing);
    const echteIds = new Set(echte.map((k) => k.id));
    const unverbunden = splitIsolated(
      echte,
      kanten.filter((e) => echteIds.has(e.from) && echteIds.has(e.to))
    ).isolated.length;
    return {
      knoten,
      kanten,
      rawById,
      echte: echte.length,
      prozent: verbundenProzent(echte.length, unverbunden),
    };
  }, [row, config]);

  const gruppen = useMemo(
    () => (config.groupField ? gruppenMitFarbe(daten.knoten) : []),
    [config.groupField, daten.knoten]
  );
  const tonVon = useMemo(() => new Map(gruppen.map((g) => [g.name, g.ton])), [gruppen]);
  const tags = useMemo(
    () => (config.tagsField ? schlagworte(daten.knoten) : []),
    [config.tagsField, daten.knoten]
  );

  const sicht = useMemo(() => {
    const f = filtern(daten.knoten, daten.kanten, { ausgeblendet, tag });
    const split =
      config.isolatedMode === 'inline'
        ? { connected: f.knoten as GraphNode[], isolated: [] as GraphNode[] }
        : splitIsolated(f.knoten, f.kanten);
    return {
      ...f,
      byId: new Map(f.knoten.map((k) => [k.id, k])),
      layoutKnoten: split.connected.map((k) => ({ id: k.id, label: k.label })),
      isolated: (split.isolated as AnsichtKnoten[])
        .filter((k) => !k.missing)
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [daten, ausgeblendet, tag, config.isolatedMode]);

  const { positioned, pending } = useGraphLayout(sicht.layoutKnoten, sicht.kanten, SIZE);
  const lines = useMemo(
    () => edgeLines(positioned ?? [], sicht.kanten),
    [positioned, sicht.kanten]
  );
  const degree = useMemo(() => degrees(sicht.knoten, sicht.kanten), [sicht.knoten, sicht.kanten]);

  const fitted = useMemo(
    () => fitViewBox(positioned ?? [], { aspect: W / H, labelWidth: 150, margin: 24 }),
    [positioned]
  );
  const [view, setView] = useState<ViewBox>(fitted);
  // Set by value: A newly computed but equal section triggers no render.
  useEffect(() => setView((v) => (gleicheAnsicht(v, fitted) ? v : fitted)), [fitted]);

  const itemUrl = config.itemUrl;
  const open = useCallback(
    (id: string) => {
      if (!itemUrl) return;
      const raw = daten.rawById.get(id) ?? { id };
      void executeElementAction(
        { type: 'navigate', url: resolveRowTemplate(itemUrl, raw) },
        {
          ctx,
          navigate: (o) => navigate(o as never),
          ...(element.ref_name ? { source: element.ref_name } : {}),
          payload: raw,
        }
      );
    },
    [itemUrl, daten.rawById, ctx, navigate, element.ref_name]
  );

  // The drawn area in pixels: Text and points are sized by it, and how many
  // names have room depends on it (in a narrow slot the text would otherwise be tiny).
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const mitSvg = useCallback((el: SVGSVGElement | null) => {
    svgRef.current = el;
    setSvgEl(el);
  }, []);
  const [flaeche, setFlaeche] = useState({ w: W, h: H });
  useEffect(() => {
    if (!svgEl) return;
    const messen = () => {
      const r = svgEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setFlaeche({ w: r.width, h: r.height });
    };
    messen();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(messen);
    ro.observe(svgEl);
    return () => ro.disconnect();
  }, [svgEl]);

  // Mouse wheel zooms around the pointer. Attached non-passive — otherwise the page scrolls along.
  const toSvgPoint = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { x: view.x + view.w / 2, y: view.y + view.h / 2 };
      const r = svg.getBoundingClientRect();
      return {
        x: view.x + ((clientX - r.left) / (r.width || 1)) * view.w,
        y: view.y + ((clientY - r.top) / (r.height || 1)) * view.h,
      };
    },
    [view]
  );
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = toSvgPoint(e.clientX, e.clientY);
      setView((v) => zoomViewBox(v, e.deltaY < 0 ? 0.85 : 1 / 0.85, at));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [toSvgPoint, svgEl]);

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    const svg = svgRef.current;
    if (!d || !svg) return;
    const r = svg.getBoundingClientRect();
    const dx = ((e.clientX - d.x) / (r.width || 1)) * view.w;
    const dy = ((e.clientY - d.y) / (r.height || 1)) * view.h;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    if (!d.moved) return;
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
  };
  const endDrag = () => {
    // After release remember briefly whether dragging happened — the click after it then opens nothing.
    setTimeout(() => (drag.current = null), 0);
  };
  const zoomBy = (factor: number) =>
    setView((v) => zoomViewBox(v, factor, { x: v.x + v.w / 2, y: v.y + v.h / 2 }));

  const neighbours = useMemo(() => {
    if (!hovered) return null;
    const set = new Set([hovered]);
    for (const l of lines) {
      if (l.from === hovered) set.add(l.to);
      if (l.to === hovered) set.add(l.from);
    }
    return set;
  }, [hovered, lines]);

  const gefunden = useMemo(() => treffer(sicht.knoten, suche), [sicht.knoten, suche]);
  const suchtAktiv = suche.trim() !== '';

  // Pixels per calculation unit: Text (12 px) and points stay the same size when zooming.
  const scale = view.w / Math.max(80, flaeche.w);
  const zoom = fitted.w / (view.w || 1);
  const beschriftet = useMemo(() => {
    const immer = new Set<string>(neighbours ?? []);
    let n = 0;
    for (const id of gefunden) {
      if (n++ >= TREFFER_BESCHRIFTET) break;
      immer.add(id);
    }
    return beschriftete(
      positioned ?? [],
      degree,
      beschriftungsPlatz(flaeche.w, flaeche.h, zoom),
      immer
    );
  }, [positioned, degree, flaeche, zoom, neighbours, gefunden]);

  const clickable = Boolean(itemUrl);
  const radius = (id: string) => (5 + Math.min(6, Math.sqrt(degree.get(id) ?? 0) * 1.5)) * scale;

  const umschalten = (name: string) =>
    setAusgeblendet((alt) => {
      const neu = new Set(alt);
      if (neu.has(name)) neu.delete(name);
      else neu.add(name);
      return neu;
    });

  const hatDaten = daten.knoten.length > 0;

  return (
    <div className="flex h-full flex-col gap-2 overflow-auto rounded-lg border border-edge bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-edge px-3 py-1.5 text-xs">
        {config.title && <span className="font-medium text-content">{config.title}</span>}
        <span className="text-content-muted">
          {/* Two counters with their own singular — “1 Verbindungen” read wrong (walkthrough 2026-11-27). */}
          {t('graph.nodeCount', { count: sicht.knoten.filter((k) => !k.missing).length })}
          {' · '}
          {t('graph.edgeCount', { count: lines.length })}
          {daten.echte > 0 && ` · ${t('graph.connectedShare', { pct: daten.prozent })}`}
        </span>
        {hatDaten && (
          <input
            type="search"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
            placeholder={t('graph.search')}
            aria-label={t('graph.search')}
            className="w-40 rounded border border-edge bg-surface px-2 py-0.5 text-xs text-content"
          />
        )}
        {suchtAktiv && (
          <span className="text-content-muted" data-testid="graph-hits">
            {t('graph.hits', { count: gefunden.size })}
          </span>
        )}
        {tags.length > 0 && (
          <select
            value={tag ?? ''}
            onChange={(e) => setTag(e.target.value || null)}
            aria-label={t('graph.tagFilter')}
            className="rounded border border-edge bg-surface px-1 py-0.5 text-xs text-content"
          >
            <option value="">{t('graph.allTags')}</option>
            {tags.map((x) => (
              <option key={x.tag} value={x.tag}>
                #{x.tag} ({x.anzahl})
              </option>
            ))}
          </select>
        )}
        <span className="ml-auto flex items-center gap-1">
          {positioned && positioned.length > 0 && (
            <>
              <GraphButton label={t('graph.zoomIn')} onClick={() => zoomBy(0.8)}>
                <Plus className="h-3.5 w-3.5" />
              </GraphButton>
              <GraphButton label={t('graph.zoomOut')} onClick={() => zoomBy(1.25)}>
                <Minus className="h-3.5 w-3.5" />
              </GraphButton>
              <GraphButton label={t('graph.fit')} onClick={() => setView(fitted)}>
                <Maximize2 className="h-3.5 w-3.5" />
              </GraphButton>
            </>
          )}
          <ElementGearSlot />
        </span>
      </div>
      {gruppen.length > 1 && (
        <div className="flex flex-wrap gap-1 px-3 text-xs" data-testid="graph-groups">
          {gruppen.map((g) => {
            const an = !ausgeblendet.has(g.name);
            return (
              <button
                key={g.name || '∅'}
                type="button"
                aria-pressed={an}
                // One name per group: A screen reader otherwise read “Ein- oder ausblenden” (show or hide) seven times.
                aria-label={t('graph.groupToggle', {
                  name: g.name || t('graph.groupNone'),
                  count: g.anzahl,
                })}
                title={t('graph.groupToggle', {
                  name: g.name || t('graph.groupNone'),
                  count: g.anzahl,
                })}
                onClick={() => umschalten(g.name)}
                className={`flex items-center gap-1 rounded-full border border-edge px-2 py-0.5 ${
                  an ? 'text-content' : 'text-content-muted line-through opacity-60'
                }`}
              >
                <span aria-hidden="true" className={`h-2 w-2 rounded-full bg-current ${g.ton}`} />
                {g.name || t('graph.groupNone')}
                <span className="text-content-muted">{g.anzahl}</span>
              </button>
            );
          })}
        </div>
      )}
      {!hatDaten ? (
        <p className="px-3 py-4 text-xs text-content-muted">{t('graph.noNodes')}</p>
      ) : (
        <>
          {pending && (
            <p className="px-3 py-4 text-xs text-content-muted" data-testid="graph-pending">
              {t('graph.layingOut', { count: sicht.layoutKnoten.length })}
            </p>
          )}
          {positioned && positioned.length > 0 && (
            <svg
              ref={mitSvg}
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              className="w-full min-h-[280px] flex-1 cursor-grab touch-none select-none active:cursor-grabbing"
              role="img"
              aria-label={config.title ?? t('graph.ariaLabel')}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerLeave={endDrag}
            >
              {config.directed && (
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
              )}
              {lines.map((l, i) => {
                const on = neighbours?.has(l.from) && neighbours.has(l.to);
                const dim =
                  (neighbours && !on) ||
                  (suchtAktiv && !gefunden.has(l.from) && !gefunden.has(l.to));
                // With an arrow the line ends at the edge of the target — otherwise the tip would vanish in the point.
                let { x2, y2 } = l;
                if (config.directed) {
                  const dx = l.x2 - l.x1;
                  const dy = l.y2 - l.y1;
                  const len = Math.hypot(dx, dy) || 1;
                  const k = radius(l.to) + 2 * scale;
                  x2 -= (dx / len) * k;
                  y2 -= (dy / len) * k;
                }
                return (
                  <line
                    key={i}
                    x1={l.x1}
                    y1={l.y1}
                    x2={x2}
                    y2={y2}
                    className={
                      on
                        ? 'stroke-blue-500 dark:stroke-blue-400'
                        : 'stroke-gray-300 dark:stroke-gray-600'
                    }
                    strokeWidth={(on ? 2 : 1) * scale}
                    opacity={dim ? 0.2 : 1}
                    {...(config.directed ? { markerEnd: `url(#${markerId})` } : {})}
                  />
                );
              })}
              {positioned.map((p) => {
                const k = sicht.byId.get(p.id);
                const r = radius(p.id);
                const dim =
                  (neighbours !== null && !neighbours.has(p.id)) ||
                  (suchtAktiv && !gefunden.has(p.id));
                const ton =
                  config.groupField && k ? (tonVon.get(k.gruppe ?? '') ?? OHNE_TON) : null;
                const missing = k?.missing === true;
                const zeigen = beschriftet.has(p.id);
                return (
                  <g
                    key={p.id}
                    data-testid={missing ? 'graph-node-missing' : 'graph-node'}
                    className={clickable && !missing ? 'cursor-pointer' : undefined}
                    opacity={dim ? 0.25 : 1}
                    onPointerEnter={() => setHovered(p.id)}
                    onPointerLeave={() => setHovered(null)}
                    onClick={() => {
                      if (!drag.current?.moved && !missing) open(p.id);
                    }}
                    {...(clickable && !missing
                      ? {
                          role: 'link',
                          tabIndex: 0,
                          onKeyDown: (e: React.KeyboardEvent) => {
                            if (e.key === 'Enter') open(p.id);
                          },
                        }
                      : {})}
                  >
                    <title>{missing ? `${p.label} — ${t('graph.missingNode')}` : p.label}</title>
                    {suchtAktiv && gefunden.has(p.id) && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r + 3 * scale}
                        className="fill-none stroke-current text-content"
                        strokeWidth={2 * scale}
                      />
                    )}
                    {missing ? (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r}
                        className="fill-surface stroke-current text-content-muted"
                        strokeWidth={1.5 * scale}
                        strokeDasharray={`${2.5 * scale} ${2 * scale}`}
                      />
                    ) : (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r}
                        className={ton ? `fill-current ${ton}` : 'fill-blue-500 dark:fill-blue-400'}
                      />
                    )}
                    {zeigen && (
                      <text
                        x={p.x + r + 4 * scale}
                        y={p.y + 4 * scale}
                        fontSize={12 * scale}
                        paintOrder="stroke"
                        strokeWidth={3 * scale}
                        className={`stroke-white dark:stroke-gray-800 ${
                          missing
                            ? 'fill-gray-500 italic dark:fill-gray-400'
                            : 'fill-gray-800 dark:fill-gray-100'
                        }`}
                      >
                        {p.label.length > LABEL_MAX
                          ? `${p.label.slice(0, LABEL_MAX - 1)}…`
                          : p.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
          {!pending && positioned && positioned.length === 0 && (
            <p className="px-3 py-4 text-xs text-content-muted">{t('graph.noEdges')}</p>
          )}
          {sicht.isolated.length > 0 && (
            <div className="border-t border-edge px-3 py-2">
              <p className="text-xs font-medium text-content">
                {t('graph.isolatedTitle', { count: sicht.isolated.length })}
              </p>
              <p className="mb-1.5 text-xs text-content-muted">{t('graph.isolatedHint')}</p>
              <ul className="flex flex-wrap gap-1.5">
                {sicht.isolated.map((n) => {
                  const hervor = suchtAktiv && gefunden.has(n.id);
                  const klasse = `rounded-full border px-2 py-0.5 text-xs text-content ${
                    hervor ? 'border-content' : 'border-edge'
                  } ${suchtAktiv && !hervor ? 'opacity-40' : ''}`;
                  return (
                    <li key={n.id}>
                      {clickable ? (
                        <button
                          type="button"
                          onClick={() => open(n.id)}
                          className={`${klasse} hover:bg-surface-muted`}
                        >
                          {n.label}
                        </button>
                      ) : (
                        <span className={klasse}>{n.label}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function GraphButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="rounded p-1 text-content-muted hover:bg-surface-muted hover:text-content"
    >
      {children}
    </button>
  );
}
