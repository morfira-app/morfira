import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from '@tanstack/react-router';
import { ExternalLink, FlaskConical, RefreshCw, Sparkles, X } from 'lucide-react';
import type { ElementDebug } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { useInspectStore } from '../../stores/inspect-store.js';
import { belegtePixel } from '../../stores/diagnose-schublade.js';
import { getHidden, getPageInspect, type ElementInspect } from '../../stores/page-inspect.js';
import { getContextSnapshot, getTraceSnapshot } from '../../stores/page-trace.js';
import { useAiAssistantStore } from '../../stores/ai-assistant-store.js';
import { useBestandteilImCache } from '../shared/bestandteil-im-cache.js';
import { buildDiagnoseBundle, formatDiagnoseBundle } from './bundle.js';
import { blickPosition, type AnkerRect } from './blick-position.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface Props {
  element: ElementInspect;
  appId: number;
  pageId: number;
  onReload: () => void;
  /** For the jump into the page builder. */
  builderPageId: number;
  /** The area of the gear — the view aligns itself to it (see `blick-position.ts`). */
  anker: AnkerRect;
  onClose: () => void;
}

interface ProbelaufErgebnis {
  rowCount: number;
  truncated: boolean;
  pending: boolean;
  debug?: ElementDebug;
}

/**
 * The **element view in place** (ADR 0142, building block 3).
 *
 * The gear used to jump straight into the page builder — so it led away from the place where
 * the question arose. What the admin wants to know exactly there (which source, which statement, how
 * many rows, which error, how long, what hangs on it) was only in the console dump and only
 * at load time.
 *
 * **The details are fetched on request**, not dragged along: a `/resolve?debug=1` for
 * **this** element. That way the mode needs no page reload (ADR 0143) and the view
 * remains the user's.
 */
export default function ElementBlick({
  element,
  appId,
  pageId,
  onReload,
  builderPageId,
  anker,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const routeParams = useParams({ strict: false }) as { appSlug?: string };
  // Built-in part of Morfira (ADR 0450): no jump into a builder that may not save.
  const bestandteil = useBestandteilImCache(routeParams.appSlug);
  /**
   * **Diagnostics only** — on a built-in part (Knowledge under `/wissen/…`) and without an app in the address
   * (the Core administration under `/admin-global/…`, ADR 0452: there the `PageRenderer` renders only
   * pages of the built-in parts). Then not only the jump into the builder is missing; the view **says**
   * why — otherwise the admin looks for the way to change it, which does not exist.
   */
  const nurDiagnose = !routeParams.appSlug || bestandteil;
  const requestSelect = useInspectStore((s) => s.requestSelect);
  const schubladeSichtbar = useInspectStore((s) => s.panelOpen);
  const schubladeOffen = useInspectStore((s) => s.panelExpanded);
  const schubladeHoehe = useInspectStore((s) => s.panelHeightVh);
  const [debug, setDebug] = useState<ElementDebug | null>(element.debug ?? null);
  const [probe, setProbe] = useState<ProbelaufErgebnis | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const versteckt = element.ref ? getHidden(element.ref) : undefined;
  const letzteSpur = getTraceSnapshot()
    .filter((e) => e.ref === element.ref)
    .slice(-6)
    .reverse();

  /**
   * Fragment children carry negative synthetic IDs (ADR 0062) and are **not** addressable via `/resolve`
   * — the pitfall from ADR 0097. For them the details come via the page path:
   * They are already available to the view if the mode was active at load time.
   */
  const ueberResolve = element.id > 0;

  const holeDetails = async (frisch = false) => {
    setLaeuft(true);
    setFehler(null);
    try {
      // The response envelope is that of the resolve endpoint (`data` + optional `errors`/`debug`) —
      // the facade passes it through raw (rule 30b, `api-paths.test.ts`).
      const res = await api.post<{ data: Record<number, unknown[]>; debug?: ElementDebug[] }>(
        `/api/apps/${appId}/pages/${pageId}/resolve?debug=1${frisch ? '&fresh=1' : ''}`,
        { elementIds: [element.id], elements: {}, params: {}, flow: {} }
      );
      setDebug(res.debug?.[0] ?? null);
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    } finally {
      setLaeuft(false);
    }
  };

  const probelauf = async () => {
    if (!element.dataSource) return;
    setLaeuft(true);
    setFehler(null);
    try {
      const res = await api.post<{ data: ProbelaufErgebnis }>('/api/admin/test-data-source', {
        appId,
        pageId,
        dataSource: element.dataSource,
      });
      setProbe(res.data);
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    } finally {
      setLaeuft(false);
    }
  };

  /**
   * “Mit KI analysieren” (analyze with AI) for **this** element (ADR 0146): The bundle is narrowed to the element and
   * its trace — the assistant gets the excerpt that matters, not the whole
   * page. It is sent only when the admin does it.
   */
  const mitKi = () => {
    const seite = getPageInspect();
    const gefiltert = getTraceSnapshot().filter((e) => e.ref === element.ref);
    const bundle = formatDiagnoseBundle(
      buildDiagnoseBundle({
        generatedAt: new Date().toISOString(),
        isAdmin: true,
        ...(seite
          ? { page: { appId: seite.appId, pageId: seite.pageId, slug: seite.pageSlug } }
          : {}),
        elements: [debug ? { ...element, debug } : element],
        hidden: new Map(versteckt && element.ref ? [[element.ref, versteckt]] : []),
        trace: gefiltert,
        context: getContextSnapshot(),
      })
    );
    useAiAssistantStore
      .getState()
      .openWithDiagnostics(
        `${t('diagnose.analysePromptElement', { ref: element.ref ?? `#${element.id}` })}`,
        bundle
      );
  };

  const imBuilder = () => {
    if (!routeParams.appSlug) return;
    requestSelect(element.id);
    void navigate({
      to: '/$appSlug/page-builder/$pageId',
      params: { appSlug: routeParams.appSlug, pageId: String(builderPageId) },
    });
  };

  /**
   * **Fixed position, computed into the visible band** — not `absolute bottom-full`.
   *
   * The view hung above its gear and, for every element in the upper third of the page, stood above
   * the window edge; the buttons *Details laden* and *Probelauf* were then unreachable (in
   * the acceptance check on a real page three times out of three). The calculation is pure in
   * `blick-position.ts`; here it is only applied — after layout, so that the real height
   * is included, and before painting, so that nothing jumps.
   */
  const kasten = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const el = kasten.current;
    if (!el) return;
    const setzen = () =>
      setPos(
        blickPosition(
          anker,
          { width: window.innerWidth, height: window.innerHeight },
          { width: el.offsetWidth, height: el.scrollHeight },
          // What the drawer at the bottom edge occupies (bar, open height or nothing, ADR 0188);
          // there is no room below it.
          belegtePixel(
            { sichtbar: schubladeSichtbar, aufgeklappt: schubladeOffen, hoeheVh: schubladeHoehe },
            window.innerHeight
          )
        )
      );
    setzen();
    window.addEventListener('resize', setzen);
    return () => window.removeEventListener('resize', setzen);
  }, [anker, debug, probe, fehler, schubladeSichtbar, schubladeOffen, schubladeHoehe]);

  return (
    <div
      ref={kasten}
      role="dialog"
      aria-label={t('diagnose.elementView')}
      data-testid="element-blick"
      onClick={(e) => e.stopPropagation()}
      style={{
        left: pos?.left ?? anker.left,
        top: pos?.top ?? anker.bottom,
        maxHeight: pos?.maxHeight ?? undefined,
        // Invisible before the first measurement: Otherwise the view would flash up in the wrong place.
        visibility: pos ? 'visible' : 'hidden',
      }}
      className="fixed z-40 w-80 overflow-auto rounded-lg border border-gray-200 bg-white p-3 text-xs shadow-2xl dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="mb-2 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-sm font-semibold text-gray-900 dark:text-gray-100">
            {element.ref ?? `#${element.id}`}
          </p>
          <p className="truncate text-gray-500 dark:text-gray-400">
            {element.type} · #{element.id} · {element.sourceType ?? t('diagnose.noSource')}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {nurDiagnose && (
        <p
          data-testid="element-blick-nur-diagnose"
          className="mb-2 rounded bg-gray-50 px-2 py-1 text-gray-600 dark:bg-gray-900/60 dark:text-gray-300"
        >
          {t('diagnose.nurDiagnose')}
        </p>
      )}

      <div className="mb-3 flex flex-wrap gap-1">
        <Knopf onClick={onReload} icon={<RefreshCw className="h-3 w-3" />}>
          {t('diagnose.reloadElement')}
        </Knopf>
        {/* Without an app in the address (the Core administration under `/admin-global/…`, ADR 0452) there is
            no builder the button could jump into — no dead button. */}
        {!nurDiagnose && (
          <Knopf onClick={imBuilder} icon={<ExternalLink className="h-3 w-3" />}>
            {t('inspect.openElement')}
          </Knopf>
        )}
        {element.dataSource && (
          <Knopf onClick={() => void probelauf()} icon={<FlaskConical className="h-3 w-3" />}>
            {t('diagnose.testRun')}
          </Knopf>
        )}
        <Knopf onClick={mitKi} icon={<Sparkles className="h-3 w-3" />}>
          {t('diagnose.analyseWithAi')}
        </Knopf>
      </div>

      <Abschnitt titel={t('diagnose.section.source')}>
        {element.sourceType === null ? (
          <p className="text-gray-400 dark:text-gray-500">{t('diagnose.noSource')}</p>
        ) : (
          <>
            <Zeile label={t('diagnose.col.rows')} value={String(element.rowCount)} />
            {element.error && (
              <Zeile
                label={t('diagnose.col.state')}
                value={element.error.detail ?? element.error.kind}
                ton="fehler"
              />
            )}
            {debug ? (
              <>
                <Zeile label={t('diagnose.col.duration')} value={`${debug.durationMs} ms`} />
                {debug.cacheHit && (
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-gray-500 dark:text-gray-400">
                      {t('diagnose.cache')}
                    </span>
                    <span className="flex items-center gap-1.5 text-gray-800 dark:text-gray-200">
                      {t('diagnose.cacheHit')}
                      {ueberResolve && (
                        <button
                          type="button"
                          onClick={() => void holeDetails(true)}
                          disabled={laeuft}
                          className="text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                        >
                          {t('diagnose.fresh')}
                        </button>
                      )}
                    </span>
                  </div>
                )}
                {debug.truncated && (
                  <Zeile label={t('diagnose.col.rows')} value={t('diagnose.truncated')} />
                )}
                <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-1.5 font-mono text-[10px] text-gray-700 dark:bg-gray-900 dark:text-gray-300">
                  {debug.text}
                </pre>
                {debug.values.length > 0 && (
                  <p className="mt-1 break-all font-mono text-[10px] text-gray-500 dark:text-gray-400">
                    {JSON.stringify(debug.values)}
                  </p>
                )}
                {debug.error && (
                  <p className="mt-1 break-words text-red-600 dark:text-red-400">{debug.error}</p>
                )}
              </>
            ) : ueberResolve ? (
              <button
                type="button"
                onClick={() => void holeDetails()}
                disabled={laeuft}
                className="mt-1 text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
              >
                {laeuft ? t('common.loading') : t('diagnose.loadDetails')}
              </button>
            ) : (
              <p className="mt-1 text-gray-400 dark:text-gray-500">{t('diagnose.fragmentHint')}</p>
            )}
          </>
        )}
        {fehler && <p className="mt-1 text-red-600 dark:text-red-400">{fehler}</p>}
      </Abschnitt>

      {probe && (
        <Abschnitt titel={t('diagnose.section.testRun')}>
          <Zeile label={t('diagnose.col.rows')} value={String(probe.rowCount)} />
          {probe.pending && <Zeile label={t('diagnose.col.state')} value={t('diagnose.pending')} />}
          {probe.debug?.error && (
            <p className="break-words text-red-600 dark:text-red-400">{probe.debug.error}</p>
          )}
        </Abschnitt>
      )}

      {versteckt && (
        <Abschnitt titel={t('diagnose.section.visibility')}>
          <p className="text-amber-700 dark:text-amber-300">{versteckt.reason}</p>
        </Abschnitt>
      )}

      {(element.dependsOn.length > 0 || element.dependents.length > 0) && (
        <Abschnitt titel={t('diagnose.section.dependencies')}>
          {element.dependsOn.length > 0 && (
            <Zeile label={t('diagnose.dependsOn')} value={element.dependsOn.join(', ')} />
          )}
          {element.dependents.length > 0 && (
            <Zeile label={t('diagnose.dependents')} value={element.dependents.join(', ')} />
          )}
        </Abschnitt>
      )}

      <Abschnitt titel={t('diagnose.section.trace')}>
        {letzteSpur.length === 0 ? (
          <p className="text-gray-400 dark:text-gray-500">{t('diagnose.empty')}</p>
        ) : (
          <ul className="space-y-0.5">
            {letzteSpur.map((e) => (
              <li key={e.id} className="truncate text-gray-600 dark:text-gray-300">
                <span className="font-mono text-[10px] text-gray-400">{e.at.slice(11, 19)}</span>{' '}
                {e.kind} — {e.detail}
              </li>
            ))}
          </ul>
        )}
      </Abschnitt>
    </div>
  );
}

function Knopf({
  onClick,
  icon,
  children,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
    >
      {icon}
      {children}
    </button>
  );
}

function Abschnitt({ titel, children }: { titel: string; children: React.ReactNode }) {
  return (
    <div className="mb-2 border-t border-gray-100 pt-2 dark:border-gray-700">
      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
        {titel}
      </p>
      {children}
    </div>
  );
}

function Zeile({ label, value, ton }: { label: string; value: string; ton?: 'fehler' }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="shrink-0 text-gray-500 dark:text-gray-400">{label}</span>
      <span
        className={[
          'min-w-0 break-all text-right',
          ton === 'fehler' ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-gray-200',
        ].join(' ')}
      >
        {value}
      </span>
    </div>
  );
}
