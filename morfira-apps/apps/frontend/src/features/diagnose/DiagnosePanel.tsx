import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eraser,
  Pause,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import { useInspectStore } from '../../stores/inspect-store.js';
import {
  HOEHE_MAX_VH,
  HOEHE_MIN_VH,
  HOEHE_SCHRITT_VH,
  hoeheAusZeiger,
  speichereHoehe,
} from '../../stores/diagnose-schublade.js';
import { useAiAssistantStore } from '../../stores/ai-assistant-store.js';
import {
  clearTrace,
  getContextSnapshot,
  getTraceSnapshot,
  subscribeTrace,
  type TraceEntry,
  type TraceKind,
} from '../../stores/page-trace.js';
import {
  getHidden,
  getInspectVersion,
  getPageInspect,
  subscribeInspect,
  type ElementInspect,
  type HiddenInfo,
} from '../../stores/page-inspect.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import { buildDiagnoseBundle, formatDiagnoseBundle } from './bundle.js';
import { hinweiseFuerSeite, type Hinweis } from './hinweise.js';

type TabKey = 'timeline' | 'elements' | 'variables' | 'network' | 'hints' | 'share';

/** The kinds shown in the “Netz” (network) tab — it is about calls, not events. */
const NETZ_ARTEN: TraceKind[] = ['api', 'resolve'];

/**
 * The **diagnostics window** (ADR 0142, building block 2).
 *
 * Until then the only output of the runtime diagnostics was the browser console: not on a
 * tablet, not without developer tools, not copyable as a whole, gone on the next
 * navigation. The target customer — mid-sized business without IT — does not open a console.
 *
 * **Form: at the bottom, without dimming.** The assistant panel slides in from the right over a
 * backdrop that intercepts clicks — right for a conversation, wrong for a diagnosis: You have to keep
 * operating the page while watching it. Hence a drawer at the bottom edge,
 * like every developer tool has, and the page stays clickable.
 *
 * **Collapsed by default (ADR 0188).** Inspection is usually switched on for the gears;
 * the full window then covered 42 vh of the page every time. Now at first only
 * a bar with counters appears (errors, hints, entries) — it says whether expanding is worthwhile.
 * Expanded, the height can be dragged at the top edge. The space taken is computed by
 * `diagnose-schublade.ts`; shell and element view keep it free.
 *
 * Admins only (E7): SQL text and plain-text errors are admin material (ADR 0028/0112). An
 * opening for the `editor` role comes later — then without both.
 */
export default function DiagnosePanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const panelOpen = useInspectStore((s) => s.panelOpen);
  const setPanelOpen = useInspectStore((s) => s.setPanelOpen);
  const setOpenElementRef = useInspectStore((s) => s.setOpenElementRef);
  const expanded = useInspectStore((s) => s.panelExpanded);
  const setExpanded = useInspectStore((s) => s.setPanelExpanded);
  const hoeheVh = useInspectStore((s) => s.panelHeightVh);
  const setHoeheVh = useInspectStore((s) => s.setPanelHeightVh);
  const ziehtGerade = useRef(false);
  const openWithDiagnostics = useAiAssistantStore((s) => s.openWithDiagnostics);
  const [tab, setTab] = useState<TabKey>('timeline');
  const [pausiert, setPausiert] = useState(false);
  const [filterArt, setFilterArt] = useState<TraceKind | 'alle'>('alle');
  const [filterRef, setFilterRef] = useState('');
  const [kopiert, setKopiert] = useState(false);

  // The window reads the trace via the external store — it is the only reader, and as long as it
  // is closed there is none (ADR 0141). The collapsed bar reads along: It counts.
  const spur = useSyncExternalStore(subscribeTrace, getTraceSnapshot);
  useSyncExternalStore(subscribeInspect, getInspectVersion);
  const seite = getPageInspect();
  const zustand = getContextSnapshot();

  // Paused: freeze the list so that you can read what just happened, without it
  // running on under your finger.
  const [eingefroren, setEingefroren] = useState<readonly TraceEntry[]>([]);
  const sichtbareSpur = pausiert ? eingefroren : spur;

  const versteckt = useMemo(() => {
    const map = new Map<string, HiddenInfo>();
    for (const el of seite?.elements ?? []) {
      const info = el.ref ? getHidden(el.ref) : undefined;
      if (el.ref && info) map.set(el.ref, info);
    }
    return map;
  }, [seite]);

  // The deterministic findings (ADR 0145) — they come **before** the AI: What can be recognized
  // without a model should be recognized without a model.
  const hinweise: Hinweis[] = useMemo(() => hinweiseFuerSeite(seite, spur), [seite, spur]);
  const fehler = useMemo(() => spur.filter((e) => e.status === 'error').length, [spur]);

  const gefiltert = sichtbareSpur.filter(
    (e) =>
      (filterArt === 'alle' || e.kind === filterArt) &&
      (filterRef === '' || (e.ref ?? '').toLowerCase().includes(filterRef.toLowerCase()))
  );

  // The bundle is created only when someone needs it — not on every trace entry while the
  // drawer is collapsed.
  const baueBuendel = useCallback(
    () =>
      formatDiagnoseBundle(
        buildDiagnoseBundle({
          generatedAt: new Date().toISOString(),
          isAdmin: true,
          ...(seite
            ? { page: { appId: seite.appId, pageId: seite.pageId, slug: seite.pageSlug } }
            : {}),
          elements: seite?.elements ?? [],
          hidden: versteckt,
          trace: spur,
          context: zustand,
          hints: hinweise.map((h) => ({
            code: h.code,
            ...(h.ref ? { ref: h.ref } : {}),
            text: t(h.messageKey, h.messageParams ?? {}),
            naechsterSchritt: t(h.nextStepKey, h.messageParams ?? {}),
          })),
        })
      ),
    [seite, versteckt, spur, zustand, hinweise, t]
  );
  const bundleText = useMemo(
    () => (expanded && tab === 'share' ? baueBuendel() : ''),
    [expanded, tab, baueBuendel]
  );

  /**
   * “Mit KI analysieren” (analyze with AI) (ADR 0146): The redacted bundle is **created**, the question
   * suggested — it is sent only when the admin does it. No unrequested model call, as with
   * all entry points since ADR 0084.
   */
  const mitKiAnalysieren = (frage: string) => openWithDiagnostics(frage, baueBuendel());

  // Monitoring is an instance page without an app in the address (ADR 0434) — it opens also where
  // no app is open.
  const oeffneLauf = (runId: number) => {
    void navigate({
      to: '/admin-global/operations',
      search: { tab: 'monitoring', run: `action:${runId}` },
    });
  };

  if (!panelOpen) return null;

  const tabs: Array<{ key: TabKey; label: string; badge?: number }> = [
    { key: 'timeline', label: t('diagnose.tabs.timeline') },
    { key: 'elements', label: t('diagnose.tabs.elements'), badge: seite?.elements.length ?? 0 },
    { key: 'variables', label: t('diagnose.tabs.variables'), badge: zustand.length },
    { key: 'network', label: t('diagnose.tabs.network') },
    { key: 'hints', label: t('diagnose.tabs.hints'), badge: hinweise.length },
    { key: 'share', label: t('diagnose.tabs.share') },
  ];

  const knopf =
    'inline-flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-300';

  return (
    <aside
      data-testid="diagnose-panel"
      data-expanded={expanded}
      aria-label={t('diagnose.title')}
      // The dragged height is a runtime value — not expressible as a class (rule 19).
      style={expanded ? { height: `${hoeheVh}vh` } : undefined}
      className={[
        'fixed inset-x-0 bottom-0 z-40 flex flex-col border-t border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900',
        expanded ? '' : 'h-8',
      ].join(' ')}
    >
      {expanded && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('diagnose.resize')}
          aria-valuemin={HOEHE_MIN_VH}
          aria-valuemax={HOEHE_MAX_VH}
          aria-valuenow={hoeheVh}
          tabIndex={0}
          data-testid="diagnose-resize"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            ziehtGerade.current = true;
          }}
          onPointerMove={(e) => {
            if (ziehtGerade.current) setHoeheVh(hoeheAusZeiger(e.clientY, window.innerHeight));
          }}
          onPointerUp={(e) => {
            ziehtGerade.current = false;
            e.currentTarget.releasePointerCapture(e.pointerId);
            speichereHoehe(useInspectStore.getState().panelHeightVh);
          }}
          onKeyDown={(e) => {
            const schritt =
              e.key === 'ArrowUp'
                ? HOEHE_SCHRITT_VH
                : e.key === 'ArrowDown'
                  ? -HOEHE_SCHRITT_VH
                  : 0;
            if (schritt === 0) return;
            e.preventDefault();
            setHoeheVh(hoeheVh + schritt);
            speichereHoehe(hoeheVh + schritt);
          }}
          className="group absolute inset-x-0 -top-1.5 z-10 flex h-3 cursor-row-resize touch-none items-center justify-center focus:outline-none"
        >
          <span className="h-1 w-10 rounded bg-gray-300 group-hover:bg-[var(--accent-linie,var(--app-accent,#2563eb))] group-focus-visible:bg-[var(--accent-linie,var(--app-accent,#2563eb))] dark:bg-gray-600" />
        </div>
      )}

      <header
        className={[
          'flex items-center gap-2 px-2',
          expanded
            ? 'h-9 shrink-0 border-b border-gray-200 dark:border-gray-700'
            : 'min-h-0 flex-1',
        ].join(' ')}
      >
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          aria-controls="diagnose-body"
          data-testid="diagnose-toggle"
          title={expanded ? t('diagnose.collapse') : t('diagnose.expand')}
          className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          {expanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-gray-400 dark:text-gray-500" />
          ) : (
            <ChevronUp className="h-4 w-4 shrink-0 text-gray-400 dark:text-gray-500" />
          )}
          <Activity className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <span className="shrink-0 text-sm font-semibold text-gray-900 dark:text-gray-100">
            {t('diagnose.title')}
          </span>
          <span className="truncate text-xs text-gray-500 dark:text-gray-400">
            {seite ? seite.pageSlug : t('diagnose.noPage')}
          </span>
          {fehler > 0 && (
            <span
              data-testid="diagnose-count-errors"
              title={t('diagnose.countErrors', { count: fehler })}
              className="shrink-0 rounded bg-red-100 px-1.5 text-[10px] font-medium text-red-800 dark:bg-red-900/50 dark:text-red-200"
            >
              {fehler}
            </span>
          )}
          {hinweise.length > 0 && (
            <span
              data-testid="diagnose-count-hints"
              title={t('diagnose.countHints', { count: hinweise.length })}
              className="shrink-0 rounded bg-amber-100 px-1.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200"
            >
              {hinweise.length}
            </span>
          )}
          {!expanded && (
            <span className="shrink-0 text-[11px] text-gray-400 dark:text-gray-500">
              {t('diagnose.entryCount', { count: spur.length })}
            </span>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {expanded && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (!pausiert) setEingefroren(spur);
                  setPausiert((p) => !p);
                }}
                aria-pressed={pausiert}
                title={pausiert ? t('diagnose.resume') : t('diagnose.pause')}
                aria-label={pausiert ? t('diagnose.resume') : t('diagnose.pause')}
                className={knopf}
              >
                {pausiert ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  clearTrace();
                  setEingefroren([]);
                }}
                title={t('diagnose.clear')}
                aria-label={t('diagnose.clear')}
                className={knopf}
              >
                <Eraser className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setPanelOpen(false)}
            title={t('common.close')}
            aria-label={t('common.close')}
            className={knopf}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {expanded && (
        <div id="diagnose-body" className="flex min-h-0 flex-1 flex-col">
          <div
            role="tablist"
            className="flex shrink-0 items-center gap-1 border-b border-gray-200 px-3 dark:border-gray-700"
          >
            {tabs.map((x) => (
              <button
                key={x.key}
                type="button"
                role="tab"
                aria-selected={x.key === tab}
                data-testid={`diagnose-tab-${x.key}`}
                onClick={() => setTab(x.key)}
                className={[
                  'rounded-t px-2.5 py-1.5 text-xs font-medium transition-colors',
                  x.key === tab
                    ? '-mb-px border-b-2 border-[var(--accent-linie,var(--app-accent,#2563eb))] text-[var(--accent-text)]'
                    : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200',
                ].join(' ')}
              >
                {x.label}
                {x.badge !== undefined && x.badge > 0 && (
                  <span className="ml-1 rounded bg-gray-100 px-1 text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                    {x.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {tab === 'timeline' && (
              <div className="flex h-full flex-col">
                <div className="flex shrink-0 items-center gap-2 border-b border-gray-100 px-3 py-1.5 dark:border-gray-800">
                  <select
                    value={filterArt}
                    onChange={(e) => setFilterArt(e.target.value as TraceKind | 'alle')}
                    aria-label={t('diagnose.filterKind')}
                    className="rounded border border-gray-200 bg-white px-1.5 py-0.5 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                  >
                    <option value="alle">{t('diagnose.allKinds')}</option>
                    {[...new Set(spur.map((e) => e.kind))].sort().map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <input
                    value={filterRef}
                    onChange={(e) => setFilterRef(e.target.value)}
                    placeholder={t('diagnose.filterRef')}
                    aria-label={t('diagnose.filterRef')}
                    className="w-40 rounded border border-gray-200 bg-white px-1.5 py-0.5 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                  />
                  <span className="text-[11px] text-gray-400 dark:text-gray-500">
                    {t('diagnose.entryCount', { count: gefiltert.length })}
                  </span>
                </div>
                <TraceList rows={gefiltert} onRun={oeffneLauf} />
              </div>
            )}

            {tab === 'elements' && (
              <ElementTable
                elements={seite?.elements ?? []}
                hidden={versteckt}
                onOpen={(ref) => setOpenElementRef(ref)}
              />
            )}

            {tab === 'variables' && (
              <table className="w-full table-fixed text-xs">
                <tbody>
                  {zustand.map((e) => (
                    <tr
                      key={`${e.scope}.${e.key}`}
                      className="border-b border-gray-50 dark:border-gray-800"
                    >
                      <td className="w-1/3 truncate px-3 py-1 font-mono text-gray-500 dark:text-gray-400">
                        {e.scope}.{e.key}
                      </td>
                      <td className="truncate px-3 py-1 text-gray-800 dark:text-gray-200">
                        {e.value}
                      </td>
                    </tr>
                  ))}
                  {zustand.length === 0 && (
                    <tr>
                      <td className="px-3 py-3 text-gray-400 dark:text-gray-500">
                        {t('diagnose.empty')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {tab === 'network' && (
              <TraceList
                rows={sichtbareSpur.filter((e) => NETZ_ARTEN.includes(e.kind))}
                onRun={oeffneLauf}
              />
            )}

            {tab === 'hints' && (
              <HinweisListe
                hinweise={hinweise}
                onOpen={setOpenElementRef}
                onAnalyse={(h) =>
                  mitKiAnalysieren(
                    `${t('diagnose.analysePromptHint')} ${t(h.messageKey, h.messageParams ?? {})}`
                  )
                }
              />
            )}

            {tab === 'share' && (
              <div className="space-y-2 p-3">
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('diagnose.shareHint')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => mitKiAnalysieren(t('diagnose.analysePrompt'))}
                    className="inline-flex items-center gap-1.5 rounded border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t('diagnose.analyseWithAi')}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void copyToClipboard(bundleText).then((ok) => {
                      setKopiert(ok);
                      if (ok) setTimeout(() => setKopiert(false), 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded bg-[var(--app-accent,#2563eb)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast,#fff)] hover:opacity-90"
                >
                  {kopiert ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {kopiert ? t('common.copied') : t('diagnose.copyBundle')}
                </button>
                <textarea
                  readOnly
                  value={bundleText}
                  aria-label={t('diagnose.tabs.share')}
                  className="h-48 w-full resize-y rounded border border-gray-200 bg-gray-50 p-2 font-mono text-[11px] text-gray-800 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}

/** The timeline as a list — one row per entry, newest first. */
function TraceList({
  rows,
  onRun,
}: {
  rows: readonly TraceEntry[];
  onRun: (runId: number) => void;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return <p className="p-3 text-xs text-gray-400 dark:text-gray-500">{t('diagnose.empty')}</p>;
  }
  return (
    <ul className="divide-y divide-gray-50 text-xs dark:divide-gray-800">
      {[...rows].reverse().map((e) => (
        <li
          key={e.id}
          className={[
            'flex items-baseline gap-2 px-3 py-1',
            e.status === 'error' ? 'bg-red-50/60 dark:bg-red-950/30' : '',
          ].join(' ')}
        >
          <span className="shrink-0 font-mono text-[10px] text-gray-400 dark:text-gray-500">
            {e.at.slice(11, 23)}
          </span>
          <span className="w-24 shrink-0 truncate font-medium text-gray-600 dark:text-gray-300">
            {e.kind}
          </span>
          <span className="w-32 shrink-0 truncate text-gray-500 dark:text-gray-400">
            {e.ref ?? ''}
          </span>
          <span className="min-w-0 flex-1 truncate text-gray-800 dark:text-gray-200">
            {e.detail}
          </span>
          {e.durationMs !== undefined && (
            <span
              className={[
                'shrink-0 font-mono text-[10px]',
                e.durationMs >= 2000
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-gray-400 dark:text-gray-500',
              ].join(' ')}
            >
              {e.durationMs} ms
            </span>
          )}
          {e.runId !== undefined && (
            <button
              type="button"
              onClick={() => onRun(e.runId as number)}
              className="shrink-0 text-[10px] font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {t('diagnose.openRun')}
            </button>
          )}
          {e.requestId && (
            <span className="shrink-0 font-mono text-[10px] text-gray-300 dark:text-gray-600">
              {e.requestId.slice(0, 8)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One row per element: ref, type, source, rows, duration, error, hidden-by, hangs-on. */
function ElementTable({
  elements,
  hidden,
  onOpen,
}: {
  elements: readonly ElementInspect[];
  hidden: ReadonlyMap<string, HiddenInfo>;
  onOpen: (ref: string) => void;
}) {
  const { t } = useTranslation();
  if (elements.length === 0) {
    return <p className="p-3 text-xs text-gray-400 dark:text-gray-500">{t('diagnose.noPage')}</p>;
  }
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-gray-50 text-left text-[10px] uppercase tracking-wide text-gray-400 dark:bg-gray-800 dark:text-gray-500">
        <tr>
          <th className="px-3 py-1 font-medium">{t('diagnose.col.ref')}</th>
          <th className="px-3 py-1 font-medium">{t('diagnose.col.type')}</th>
          <th className="px-3 py-1 font-medium">{t('diagnose.col.source')}</th>
          <th className="px-3 py-1 text-right font-medium">{t('diagnose.col.rows')}</th>
          <th className="px-3 py-1 text-right font-medium">{t('diagnose.col.duration')}</th>
          <th className="px-3 py-1 font-medium">{t('diagnose.col.state')}</th>
        </tr>
      </thead>
      <tbody>
        {elements.map((el) => {
          const versteckt = el.ref ? hidden.get(el.ref) : undefined;
          return (
            <tr
              key={el.id}
              className="border-b border-gray-50 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800/60"
            >
              <td className="px-3 py-1 font-mono">
                {el.ref ? (
                  <button
                    type="button"
                    onClick={() => onOpen(el.ref as string)}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {el.ref}
                  </button>
                ) : (
                  <span className="text-gray-400 dark:text-gray-500">#{el.id}</span>
                )}
              </td>
              <td className="px-3 py-1 text-gray-600 dark:text-gray-300">{el.type}</td>
              <td className="px-3 py-1 text-gray-500 dark:text-gray-400">{el.sourceType ?? '—'}</td>
              <td className="px-3 py-1 text-right font-mono text-gray-700 dark:text-gray-200">
                {el.rowCount}
              </td>
              <td
                className={[
                  'px-3 py-1 text-right font-mono',
                  (el.debug?.durationMs ?? 0) >= 2000
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-gray-400 dark:text-gray-500',
                ].join(' ')}
              >
                {el.debug?.durationMs !== undefined ? `${el.debug.durationMs} ms` : '—'}
              </td>
              <td className="px-3 py-1">
                {el.error && (
                  <span className="text-red-600 dark:text-red-400">
                    {el.error.detail ?? el.error.kind}
                  </span>
                )}
                {versteckt && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {t('diagnose.hiddenBy', { reason: versteckt.reason })}
                  </span>
                )}
                {el.deferred && (
                  <span className="text-gray-400 dark:text-gray-500">{t('diagnose.deferred')}</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The deterministic hints (ADR 0145) — cause, location found, next step. The text
 * is created only here: The rules deliver keys, not sentences (rule 14).
 */
function HinweisListe({
  hinweise,
  onOpen,
  onAnalyse,
}: {
  hinweise: Hinweis[];
  onOpen: (ref: string | null) => void;
  onAnalyse: (h: Hinweis) => void;
}) {
  const { t } = useTranslation();
  if (hinweise.length === 0) {
    return <p className="p-3 text-xs text-gray-400 dark:text-gray-500">{t('diagnose.noHints')}</p>;
  }
  return (
    <ul className="divide-y divide-gray-50 dark:divide-gray-800">
      {hinweise.map((h, i) => (
        <li key={`${h.code}-${h.ref ?? i}`} className="px-3 py-2 text-xs">
          <div className="flex items-baseline gap-2">
            <span
              className={[
                'rounded px-1.5 py-0.5 text-[10px] font-medium',
                h.severity === 'error'
                  ? 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
              ].join(' ')}
            >
              {h.code}
            </span>
            {h.ref && (
              <button
                type="button"
                onClick={() => onOpen(h.ref ?? null)}
                className="font-mono text-blue-600 hover:underline dark:text-blue-400"
              >
                {h.ref}
              </button>
            )}
          </div>
          <p className="mt-1 text-gray-800 dark:text-gray-200">
            {t(h.messageKey, h.messageParams ?? {})}
          </p>
          <p className="mt-0.5 text-gray-500 dark:text-gray-400">
            → {t(h.nextStepKey, h.messageParams ?? {})}
          </p>
          <button
            type="button"
            onClick={() => onAnalyse(h)}
            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            <Sparkles className="h-3 w-3" />
            {t('diagnose.analyseWithAi')}
          </button>
        </li>
      ))}
    </ul>
  );
}
