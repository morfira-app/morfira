import { Fragment, useState, useCallback, useMemo, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ElementValue,
  ElementDebug,
  DataSourceError,
  ElementSourceNotice,
  LayoutItem,
  UiRule,
} from '@morfira/types';
import {
  BIS_ANZEIGE_ELEMENT_TYPES,
  OHNE_SCROLLKANTE_ELEMENT_TYPES,
  OVERLAY_ELEMENT_TYPES,
  containerKinder,
  seitenKopf,
  planGridRows,
  seitenTitel,
  mitHoeheAusInhalt,
  mitKachelHoehe,
  mitInhaltshoeheAlsVorgabe,
  splitOverlayRows,
  type GridRowPlan,
} from '@morfira/builder-shared';
import { buildPageQuery, usePageData } from './hooks/use-page-data.js';
import { useBreakpoint, type ViewerBreakpoint } from './hooks/use-breakpoint.js';
import { buildDependencyGraph, getAffectedRefNames } from './dependency-graph.js';
import {
  collectDataSourceParams,
  collectDataSourceRefs,
  collectSelectionReaders,
} from './collect-token-refs.js';
import { PageContextProvider } from '../page-context/PageContextProvider.js';
import { DatensatzLeser } from './DatensatzLeser.js';
import { readFlow } from '../page-context/flow-store.js';
import { ReloadContext, type ReloadReason } from './reload-context.js';
import { LayoutGrid } from './LayoutGrid.js';
import { ElementRenderer } from './ElementRenderer.js';
import ElementSkeleton from './ElementSkeleton.js';
import { paramReloadIds, pendingDeferredIds } from './deferred-loading.js';
import { UiRulesEngine } from './UiRulesEngine.js';
import { PageEventBridge } from './PageEventBridge.js';
import { api, ApiClientError } from '../../lib/api-client.js';
import { useIstAdmin } from '../../stores/ansicht-store.js';
import { useInspectStore } from '../../stores/inspect-store.js';
import { logPageLoad, logReload } from './inspect-logger.js';
import { noteTrace } from '../../stores/page-trace.js';
import { pageHelpOf, usePageHelpStore } from '../../stores/page-help-store.js';
import { registerPageInspect, type ElementInspect } from '../../stores/page-inspect.js';
import { mergeReloaded } from './merge-reloaded.js';
import { createNachladeBremse, type NachladeBremse } from './nachlade-bremse.js';
import { useOptikGeneration } from '../shell/optik-generation.js';
import { SEITENTITEL_KLASSE } from '../shell/seitentitel.js';
import { SeitenKopfKontext } from './seiten-kopf-kontext.js';
import RefreshHint from './RefreshHint.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { plainPageMeta } from '../../lib/page-text.js';
import { useErrorLine } from '../../lib/use-error-line.js';

interface Props {
  appId: number;
  pageSlug: string;
  params?: Record<string, string>;
  /** Endpoint family: `/api/apps` (authenticated, default) or `/api/public/apps` (public viewer, C1). */
  apiBase?: string;
  /**
   * Force the device view instead of reading it from the window width. The editor preview
   * only narrows its column — the window stays wide, and without this setting the preview
   * "Mobil" (mobile) showed the desktop layout.
   */
  breakpoint?: ViewerBreakpoint;
  /**
   * Report the page help (`meta.help`) to the header row (ADR 0364). Only the renderer that shows the
   * actual page sets this — not the editor preview.
   */
  announceHelp?: boolean;
  /**
   * Do not render the page heading (`meta.heading`, from look generation 2 also the platform's page title,
   * ADR 0478) — if a frame already carries the title (ADR 0452: pages of the
   * core administration in the administration frame). The bundle keeps `meta.heading`.
   */
  hideHeading?: boolean;
  /**
   * The level of the page heading from look generation 2 on (ADR 0478). The public view already carries
   * the app name as `<h1>` in its header bar; there the page title is the second level.
   */
  titelEbene?: 1 | 2;
}

/**
 * The heading of the shell (ADR 0478). Generation 1: verbatim the previous class — an app without
 * a choice renders pixel-identical (E2). Generation 2: own tokens with restrained fallback values,
 * so that the style control (AP 2.4) can set size, weight, color and spacing per style without touching
 * this file.
 */
const SEITENTITEL_KLASSE_G1 = 'mb-4 text-xl font-semibold text-gray-900 dark:text-gray-100';

/**
 * **One** empty row list for all elements without data. A `?? []` at the point of use
 * creates a new array on every render — and the frame that publishes the rows in the context
 * (ADR 0117) would run endlessly in circles because of it: register, notify, re-render,
 * register.
 */
const KEINE_ZEILEN: unknown[] = [];

/** The same for the UI rules: one stable empty list as long as the page brings none. */
const KEINE_REGELN: UiRule[] = [];

export function PageRenderer({
  appId,
  pageSlug,
  params,
  apiBase = '/api/apps',
  breakpoint,
  announceHelp = false,
  hideHeading = false,
  titelEbene = 1,
}: Props) {
  // Runtime inspection (admin gear): if the mode is active, the viewer loads with `?debug=1`
  // (SQL transparency) and outputs structured to the browser console (inspect-logger).
  const fehlerZeile = useErrorLine();
  const { i18n } = useTranslation();
  const isAdmin = useIstAdmin();
  const inspectEnabled = useInspectStore((s) => s.enabled);
  const inspectActive = isAdmin && inspectEnabled;

  // `params` go along to the server: it already resolves the data sources on load, so a
  // `${params.X}` in the endpoint needs the value here already (deep links, edit flows).
  const {
    data: page,
    isLoading,
    error,
    isPlaceholderData,
  } = usePageData(appId, pageSlug, apiBase, params);
  // The UI rules come with the page load (ADR 0178). Formerly the viewer fetched them via the
  // admin route — for every other viewer (and anonymously in public) that returned 403/401, and the rules
  // silently dropped out. The rule editor stays on the admin route.
  const uiRules = page?.uiRules ?? KEINE_REGELN;
  const windowBreakpoint = useBreakpoint();
  const viewerBreakpoint = breakpoint ?? windowBreakpoint;
  const optikGen = useOptikGeneration();

  // The page help is in the help menu of the header row (ADR 0364), not as a "?" on the page.
  // Text and title are reported as values — the page object changes on every reload.
  const setPageHelp = usePageHelpStore((s) => s.setHelp);
  // The page load delivers the meta texts flattened (ADR 0026); `plainPageMeta` only states that.
  const seitenMeta = page ? plainPageMeta(page.page.meta, i18n.language) : null;
  const help = seitenMeta ? pageHelpOf(seitenMeta) : null;
  const helpContent = help?.content;
  const helpTitle = help?.pageTitle;
  useEffect(() => {
    if (!announceHelp) return;
    setPageHelp(
      helpContent !== undefined ? { content: helpContent, pageTitle: helpTitle ?? '' } : null
    );
    return () => setPageHelp(null);
  }, [announceHelp, helpContent, helpTitle, setPageHelp]);

  /**
   * The page load in the trace (ADR 0141) — **always**, not only in inspection mode (E1). It is
   * the start of every chain: without it the timeline shows a reload without a page before it.
   */
  useEffect(() => {
    if (!page) return;
    for (const d of page.debug ?? []) debugJeElement.current[d.elementId] = d;
    noteTrace({
      kind: 'page:load',
      ref: pageSlug,
      detail: `${page.elements.length} Elemente, ${Object.keys(page.initialData).length} mit Daten`,
      status: Object.keys(page.elementErrors ?? {}).length > 0 ? 'error' : 'ok',
    });
  }, [page, pageSlug]);

  useEffect(() => {
    if (!error) return;
    noteTrace({
      kind: 'page:error',
      ref: pageSlug,
      detail: error instanceof Error ? error.message : String(error), // error-text: ok (trace log detail)
      status: 'error',
      ...(error instanceof ApiClientError && error.requestId ? { requestId: error.requestId } : {}),
    });
  }, [error, pageSlug]);

  // On loading the page (and on repetition in inspection mode) output the diagnostic dump.
  useEffect(() => {
    if (!inspectActive || !page) return;
    logPageLoad({
      pageSlug,
      contextTree: page.contextSnapshot,
      elements: page.elements,
      initialData: page.initialData,
      ...(page.debug ? { debug: page.debug } : {}),
    });
  }, [inspectActive, page, pageSlug]);

  const [liveData, setLiveData] = useState<Record<number, unknown[]>>({});
  const [reloadingIds, setReloadingIds] = useState<ReadonlySet<number>>(new Set<number>());
  // Failed sources from the last resolve (ADR 0112). Kept separate from `liveData`:
  // an error is not a record, and an element should be allowed to keep its old rows
  // while next to it it says that the update did not work.
  const [liveErrors, setLiveErrors] = useState<Record<number, ElementSourceNotice>>({});
  // Truncated sources (ADR 0307): the limit per element — new with every reload, like the errors.
  const [liveTruncated, setLiveTruncated] = useState<Record<number, number>>({});
  // Sources not queried (a value is missing) — new with every reload, like the truncation.
  const [liveWaiting, setLiveWaiting] = useState<Record<number, true>>({});
  /**
   * The most recently seen debug row per element — basis of the element table in the diagnostics window
   * (ADR 0142). As a ref, not as state: it is diagnostic accessory and should trigger no render;
   * the window reads it via the inspect reader when it is open.
   */
  const debugJeElement = useRef<Record<number, ElementDebug>>({});

  const depGraph = useMemo(
    () => (page ? buildDependencyGraph(page.elements) : { dependents: new Map() }),
    [page]
  );
  // Whose selection is read (A8): a table without `selectable` then selects on click.
  const auswahlGelesen = useMemo(
    () => (page ? collectSelectionReaders(page.elements, uiRules) : new Set<string>()),
    [page, uiRules]
  );

  // The brake against reload loops (ADR 0388) — new per page visit, so that a halted
  // element may load again on the next opening.
  const bremse = useRef<NachladeBremse>(createNachladeBremse());
  const seitenId = page?.page.id;
  useEffect(() => {
    bremse.current = createNachladeBremse();
  }, [seitenId]);

  const reloadElementIds = useCallback(
    async (
      angefragt: number[],
      elements: Record<string, ElementValue>,
      reason: ReloadReason = { kind: 'value' }
    ) => {
      if (!page || angefragt.length === 0) return;
      const anlass = reason.detail ? `${reason.kind}: ${reason.detail}` : reason.kind;
      const { erlaubt: affectedIds, neuAngehalten } = bremse.current.pruefe(angefragt);
      if (neuAngehalten.length > 0) {
        // Halted instead of queried further: a storm of `/resolve` calls otherwise made the server
        // throttle (429) — and with it every other app of this user (demo finding A5).
        noteTrace({
          kind: 'resolve',
          ref: reason.detail ?? pageSlug,
          detail: `${anlass} → Nachlade-Schleife: ${neuAngehalten.length} Element(e) angehalten`,
          status: 'error',
          elementIds: neuAngehalten,
        });
        setLiveErrors((prev) => {
          const next = { ...prev };
          for (const id of neuAngehalten) next[id] = { kind: 'reloadLoop' };
          return next;
        });
      }
      if (affectedIds.length === 0) return;
      const begonnen = performance.now();

      setReloadingIds((prev) => {
        const next = new Set(prev);
        affectedIds.forEach((id) => next.add(id));
        return next;
      });

      try {
        const suffix = inspectActive ? '?debug=1' : '';
        const result = await api.post<{
          data: Record<number, unknown[]>;
          errors?: Record<number, DataSourceError>;
          truncated?: Record<number, number>;
          waiting?: Record<number, true>;
          debug?: ElementDebug[];
        }>(`${apiBase}/${appId}/pages/${page.page.id}/resolve${suffix}`, {
          elementIds: affectedIds,
          elements,
          params: params ?? {},
          flow: readFlow(),
        });
        setLiveData((prev) => mergeReloaded(prev, affectedIds, result.data, result.errors ?? {}));
        for (const d of result.debug ?? []) debugJeElement.current[d.elementId] = d;
        const gescheitert = Object.keys(result.errors ?? {});
        noteTrace({
          kind: 'resolve',
          ref: reason.detail ?? pageSlug,
          detail:
            `${anlass} → ${affectedIds.length} Element(e)` +
            (gescheitert.length > 0 ? `, ${gescheitert.length} gescheitert` : ''),
          durationMs: Math.round(performance.now() - begonnen),
          status: gescheitert.length > 0 ? 'error' : 'ok',
          elementIds: affectedIds,
        });
        // Every requested element gets its error entry set anew — also to "gone".
        // Otherwise an error survived every later successful attempt.
        setLiveErrors((prev) => {
          const next = { ...prev };
          for (const id of affectedIds) delete next[id];
          return { ...next, ...(result.errors ?? {}) };
        });
        setLiveTruncated((prev) => {
          const next = { ...prev };
          for (const id of affectedIds) delete next[id];
          return { ...next, ...(result.truncated ?? {}) };
        });
        setLiveWaiting((prev) => {
          const next = { ...prev };
          for (const id of affectedIds) delete next[id];
          return { ...next, ...(result.waiting ?? {}) };
        });
        if (inspectActive) {
          logReload({
            pageSlug,
            elementIds: affectedIds,
            elements: page.elements,
            data: result.data,
            ...(result.debug ? { debug: result.debug } : {}),
          });
        }
      } catch (err) {
        /**
         * **A failure does not stay silent** (B7). There used to be `catch { }` here: if the
         * `/resolve` itself failed — network gone, 500, expired session —, the page kept its old
         * rows and said nothing. The user saw a state from a moment ago and took it for the
         * current one; nothing in the log, nothing in the ring buffer.
         *
         * The old data stays (that was right), but every requested element now carries the
         * hint about it — the same display as for a failed source (ADR 0112).
         */
        const detail = fehlerZeile(err);
        const fehler: DataSourceError = isAdmin ? { kind: 'failed', detail } : { kind: 'failed' };
        noteTrace({
          kind: 'resolve',
          ref: reason.detail ?? pageSlug,
          detail: `${anlass} → ${detail}`,
          durationMs: Math.round(performance.now() - begonnen),
          status: 'error',
          elementIds: affectedIds,
          ...(err instanceof ApiClientError && err.requestId ? { requestId: err.requestId } : {}),
        });
        setLiveErrors((prev) => {
          const next = { ...prev };
          for (const id of affectedIds) next[id] = fehler;
          return next;
        });
      } finally {
        setReloadingIds((prev) => {
          const next = new Set(prev);
          affectedIds.forEach((id) => next.delete(id));
          return next;
        });
      }
    },
    [page, appId, params, inspectActive, pageSlug, apiBase, isAdmin, fehlerZeile]
  );

  const triggerReload = useCallback(
    (changedRefName: string, elements: Record<string, ElementValue>, reason?: ReloadReason) => {
      if (!page) return;
      const affectedRefs = getAffectedRefNames(depGraph, changedRefName);
      const affectedIds = page.elements
        .filter((el) => el.ref_name !== null && affectedRefs.includes(el.ref_name))
        .map((el) => el.id);
      void reloadElementIds(
        affectedIds,
        elements,
        reason ?? { kind: 'value', detail: changedRefName }
      );
    },
    [page, depGraph, reloadElementIds]
  );

  const triggerReloadMany = useCallback(
    (changedRefNames: string[], elements: Record<string, ElementValue>, reason?: ReloadReason) => {
      if (!page) return;
      const affectedRefs = new Set<string>();
      // `reloadRefs` means "reload THESE elements" — the named element itself belongs to it
      // (not only its dependents; otherwise e.g. a table without downstream refs never reloads).
      changedRefNames.forEach((ref) => {
        affectedRefs.add(ref);
        getAffectedRefNames(depGraph, ref).forEach((r) => affectedRefs.add(r));
      });
      const affectedIds = page.elements
        .filter((el) => el.ref_name !== null && affectedRefs.has(el.ref_name))
        .map((el) => el.id);
      void reloadElementIds(
        affectedIds,
        elements,
        reason ?? { kind: 'value', detail: changedRefNames.join(', ') }
      );
    },
    [page, depGraph, reloadElementIds]
  );

  /**
   * Reload sources that filter on a page parameter when it changes (ADR 0135).
   *
   * The server runs every source **once** on the page load — with the parameters of that time.
   * If a row button changes them afterwards (ADR 0132/0134), the page stays mounted and the data
   * stand: the dialog opened, and both cards in it said "Keine Daten" (no data).
   *
   * On the **first** pass nothing is loaded — the server just did that. Only a
   * change triggers, and only for the elements that actually use the changed parameter.
   */
  const paramsSchluessel = JSON.stringify(params ?? {});
  const vorigeParams = useRef<string | null>(null);
  useEffect(() => {
    const vorher = vorigeParams.current;
    vorigeParams.current = paramsSchluessel;
    if (vorher === null || vorher === paramsSchluessel || !page) return;

    const alt = JSON.parse(vorher) as Record<string, string>;
    const neu = JSON.parse(paramsSchluessel) as Record<string, string>;
    const geaendert = new Set(
      [...Object.keys(alt), ...Object.keys(neu)].filter((k) => alt[k] !== neu[k])
    );
    if (geaendert.size === 0) return;

    const betroffen = paramReloadIds(
      page.elements,
      geaendert,
      page.deferredElementIds,
      buildPageQuery(alt) !== buildPageQuery(neu),
      collectDataSourceParams
    );
    if (betroffen.length === 0) return;
    /**
     * Without element values: a source that filters on a **parameter** does not need them —
     * the parameter travels along in `reloadElementIds`. If another element depends on this source
     * (`${page.elements.sammlung…}`), it reloads via the existing path as soon as it registers its
     * rows: the same chain that a user input field triggers.
     */
    void reloadElementIds(
      betroffen,
      {},
      {
        kind: 'params',
        detail: [...geaendert].join(', '),
      }
    );
    // `reloadElementIds` itself depends on `params` — listing it as a dependency would make the
    // effect run twice on every change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsSchluessel, page]);

  const reloadAll = useCallback(
    (elements: Record<string, ElementValue>, reason?: ReloadReason) => {
      if (!page) return;
      const ids = page.elements.filter((el) => el.data_source).map((el) => el.id);
      void reloadElementIds(ids, elements, reason ?? { kind: 'manual' });
    },
    [page, reloadElementIds]
  );

  // A freshly loaded page starts with the errors of its load (ADR 0112). The effect sits
  // **before** the reload effect: its resolve sets the entries asynchronously and should not be
  // overwritten again by a reset running later.
  useEffect(() => {
    setLiveErrors(page?.elementErrors ?? {});
    setLiveTruncated(page?.truncated ?? {});
    setLiveWaiting(page?.waiting ?? {});
  }, [page]);

  // L1 (ADR 0097): catch up elements deferred on load (`deferredElementIds`) right after the
  // first paint via the existing reload path. The effect deliberately depends ONLY on
  // the page identity: `reloadElementIds` changes its identity on every render (the
  // router `params` are a fresh object) — bound to that, the resolve would run in circles.
  // Element values travel along empty, exactly as in the blocking path before (on the initial load there
  // are none yet) — the defaults of the input elements are pre-filled by the server (ADR 0161).
  const reloadElementIdsRef = useRef(reloadElementIds);
  useEffect(() => {
    reloadElementIdsRef.current = reloadElementIds;
  }, [reloadElementIds]);

  // `settledFor` remembers FOR WHICH page response the reload attempt is finished — as an
  // object identity instead of a boolean, so that a freshly loaded page shows its skeletons already in the
  // first render (a reset effect would come one frame too late: an empty table would flash up
  // before the skeleton replaces it).
  const [settledFor, setSettledFor] = useState<unknown>(null);
  /**
   * For which page response **and** which parameters the reload last ran. The identity of the
   * response alone is not enough: if the response to new parameters matches the previous one byte for byte,
   * React Query returns the same object (structural sharing) — the effect would not run, and the
   * deferred sources would show the previous note. The parameter effect no longer loads them along
   * (`paramReloadIds`), so this path must reliably see the change.
   */
  const nachgeladenFuer = useRef<{ page: unknown; query: string } | null>(null);
  const seitenAnfrage = buildPageQuery(params);
  // **Every element in its own fetch**. A shared
  // `/resolve` only answers when the slowest source is done: on the notes page of the
  // Knowledge app the editor waited up to 20 s for the "Verwandt" (related) tab that nobody had opened.
  // Separately, each cell appears as soon as its data is there; only external sources are
  // deferred anyway, whose response time nobody can predict.
  // As long as the previous response stands as a placeholder (ADR 0097), the reload waits for the
  // real one — otherwise it would run twice per change.
  useEffect(() => {
    if (!page?.deferredElementIds?.length || isPlaceholderData) return;
    const zuletzt = nachgeladenFuer.current;
    if (zuletzt && zuletzt.page === page && zuletzt.query === seitenAnfrage) return;
    nachgeladenFuer.current = { page, query: seitenAnfrage };
    void Promise.all(
      page.deferredElementIds.map((id) =>
        reloadElementIdsRef.current([id], {}, { kind: 'deferred' })
      )
    ).finally(() => setSettledFor(page));
  }, [page, isPlaceholderData, seitenAnfrage]);

  /**
   * What the diagnostics window may know about this page (ADR 0142) — registered as a **reader**,
   * not as lifted state: as long as the window is closed, none of it is built.
   */
  useEffect(() => {
    if (!page) return;
    return registerPageInspect(() => ({
      appId,
      pageId: page.page.id,
      pageSlug,
      params: { ...(params ?? {}) },
      rules: uiRules.map((r) => ({ name: r.name, trigger: r.trigger.type })),
      elements: page.elements.map((el): ElementInspect => {
        const zeilen = liveData[el.id] ?? page.initialData[el.id] ?? KEINE_ZEILEN;
        const quelle = el.data_source as Record<string, unknown> | null;
        const abhaengigVon = quelle ? collectDataSourceRefs(quelle) : [];
        const abhaengige = el.ref_name ? [...(depGraph.dependents.get(el.ref_name) ?? [])] : [];
        const fehler = liveErrors[el.id];
        const dbg = debugJeElement.current[el.id];
        return {
          id: el.id,
          ref: el.ref_name,
          type: el.element_type,
          sourceType: quelle ? String(quelle['type'] ?? 'unbekannt') : null,
          ...(quelle ? { dataSource: quelle } : {}),
          rowCount: zeilen.length,
          ...(fehler ? { error: fehler } : {}),
          ...(dbg ? { debug: dbg } : {}),
          sourceParams: quelle ? collectDataSourceParams(quelle) : [],
          dependsOn: abhaengigVon,
          dependents: abhaengige,
          reloading: reloadingIds.has(el.id),
          deferred: (page.deferredElementIds ?? []).includes(el.id) && !liveData[el.id],
        };
      }),
    }));
  }, [page, appId, pageSlug, params, uiRules, liveData, liveErrors, reloadingIds, depGraph]);

  /**
   * "The page is settled" (ADR 0396): loaded, no placeholder response, no deferred element
   * left without data, none currently reloading. The "Blick" (view) service waits for this instead of for a silent
   * network — pages that reload themselves (monitoring) never become silent.
   */
  const bereit =
    !isLoading &&
    !isPlaceholderData &&
    !!page &&
    reloadingIds.size === 0 &&
    pendingDeferredIds(page.deferredElementIds, liveData, settledFor === page).size === 0;
  useEffect(() => {
    const html = document.documentElement;
    html.dataset['pageReady'] = bereit ? 'true' : 'false';
    return () => {
      delete html.dataset['pageReady'];
    };
  }, [bereit]);

  if (isLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-32">
            <ElementSkeleton />
          </div>
        ))}
      </div>
    );
  }

  if (error || !page) {
    return <PageLoadError error={error} />;
  }

  // Make elements globally available for ContainerElement children resolution
  (window as unknown as Record<string, unknown>)['__appHubPageElements'] = page.elements;

  // Deferred elements without data show their cell skeleton (ADR 0097).
  const pendingDeferred = pendingDeferredIds(
    page.deferredElementIds,
    liveData,
    settledFor === page
  );

  const initialContext = {
    ...page.contextSnapshot,
    params: { ...page.contextSnapshot.params, ...(params ?? {}) },
    flow: { ...page.contextSnapshot.flow, ...readFlow() },
  };

  // Pick breakpoint-specific layout; fall back to default
  const activeLayout =
    viewerBreakpoint === 'mobile'
      ? (page.breakpointLayouts?.mobile ?? page.layout)
      : viewerBreakpoint === 'tablet'
        ? (page.breakpointLayouts?.tablet ?? page.layout)
        : page.layout;

  // A dialog floats above the page; its cell never showed anything and still kept its
  // rows free (finding D8). It leaves the grid, only the rows below it move up (ADR 0295).
  //
  // An element that a container places (tabs, wizard, card, dialog) likewise does not belong
  // in the grid: if it also stood in the page layout, it appeared twice — on the page "Bücher"
  // every field of the second tab once more open below, and an Enter ran both buttons
  // twice. It drops out with its rows like a dialog, but is not rendered outside.
  const typNachId = new Map(page.elements.map((el) => [el.id, el.element_type]));
  const kinder = containerKinder(page.elements);
  const { grid: rasterPlaetze, overlays: herausgenommen } = splitOverlayRows(
    activeLayout.items,
    (id) => kinder.has(id) || OVERLAY_ELEMENT_TYPES.has(typNachId.get(id) ?? '')
  );
  const schwebende = herausgenommen.filter((it) => !kinder.has(it.elementId));
  const rasterLayout =
    herausgenommen.length > 0 ? { ...activeLayout, items: rasterPlaetze } : activeLayout;
  // From look generation 2 on, a table on a scrolling page without a filling element grows with
  // its rows (ADR 0476) — `fitContent: false` on the layout entry holds the fixed height.
  const typVon = (item: LayoutItem) => typNachId.get(item.elementId);
  const mitVorgabe = optikGen >= 2 ? mitInhaltshoeheAlsVorgabe(rasterLayout, typVon) : rasterLayout;
  // The page header per the rule of ADR 0478 — checked against the layout of the active device.
  const kopf = seitenKopf(page.elements, activeLayout.items);
  // From generation 2 on, a text header in first position (Markdown/HTML with heading) gets the measure
  // of the page header: heading in size and position of the page title, height from the content instead of
  // grid rows (ADR 0482). Only if it itself stands in the grid — a header in a container stays.
  const textKopfId =
    optikGen >= 2 &&
    kopf.kopf &&
    kopf.elementId !== undefined &&
    typNachId.get(kopf.elementId) !== 'page-header' &&
    rasterLayout.items.some((i) => i.elementId === kopf.elementId)
      ? kopf.elementId
      : null;
  // The page header sizes its row by content, in every generation (ADR 0482). A page without it
  // keeps the same reference and thus exactly its grid.
  const mitKopf = mitHoeheAusInhalt(mitVorgabe, typVon, (item) => item.elementId === textKopfId);
  // From generation 2 on, a tile is at least as tall as its grid rows and grows beyond that with
  // its content — on every page (ADR 0495). Generation 1 keeps the same reference.
  const gridLayout = optikGen >= 2 ? mitKachelHoehe(mitKopf, typVon) : mitKopf;

  // Filling elements need a shell with the height of the display area — only it gives the
  // "rest" a measure (ADR 0187). Without a filling element the DOM stays as before.
  const rowPlan = planGridRows(gridLayout);

  // The heading of the shell (ADR 0478): the explicit one (`meta.heading`) as before, from
  // look generation 2 on otherwise the page title if the page does not begin with a header — checked
  // against the layout of the active device. It sits in the shell before the grid: if the page fills, the
  // flex column subtracts its height from the grid (ADR 0187), nothing scrolls twice.
  const titel = hideHeading
    ? null
    : seitenTitel(seitenMeta ?? { title: '' }, {
        generation: optikGen,
        hatKopf: optikGen >= 2 && kopf.kopf,
      });
  const TitelTag = optikGen >= 2 && titelEbene === 2 ? 'h2' : 'h1';

  const renderItem = (item: LayoutItem) => {
    const element = page.elements.find((el) => el.id === item.elementId);
    if (!element) return null;

    // Deferred and still without data: skeleton in cell size instead of an empty
    // element — the page stands, only this cell is still working (ADR 0097).
    if (pendingDeferred.has(element.id)) return <ElementSkeleton key={element.id} />;

    const data = liveData[element.id] ?? page.initialData[element.id] ?? KEINE_ZEILEN;
    const layout = page.layouts?.[element.id];

    return (
      <ElementRenderer
        key={element.id}
        element={element}
        initialData={data}
        appId={appId}
        pageId={page.page.id}
        {...(layout ? { layout } : {})}
      />
    );
  };

  const seitenKopfWert = {
    titel: seitenMeta?.title ?? '',
    ebene: titelEbene,
    textKopfId,
  };

  return (
    // One context per page: a page from the cache follows without a loading state in between, and
    // then a click that still waits for its receiver would open a window over there (ADR 0641).
    <PageContextProvider key={page.page.id} initialContext={initialContext}>
      <SeitenKopfKontext.Provider value={seitenKopfWert}>
        <ReloadContext.Provider
          value={{
            liveData,
            initialData: page.initialData,
            reloadingIds,
            elementErrors: liveErrors,
            truncated: liveTruncated,
            waiting: liveWaiting,
            triggerReload,
            triggerReloadMany,
            reloadAll,
            auswahlGelesen,
          }}
        >
          <UiRulesEngine rules={uiRules} />
          <PageEventBridge />
          <DatensatzLeser seite={pageSlug} elemente={page.elements} />
          <PageFrame plan={rowPlan}>
            {/* Param/locale change of the same page: the old response stays in place
            (`placeholderData`, ADR 0097) — the strip shows the ongoing update
            without occupying space (ADR 0528). */}
            {isPlaceholderData && <RefreshHint />}
            {/* Heading (optional). The end-user help sits in the help menu of the header row (ADR 0364):
            a "?" here would need a row of its own, even if the page shows no heading. */}
            {titel !== null &&
              (optikGen >= 2 ? (
                <TitelTag
                  className={SEITENTITEL_KLASSE}
                  data-seitentitel={page.page.meta.heading ? 'ausdruecklich' : 'plattform'}
                >
                  {titel}
                </TitelTag>
              ) : (
                <h1 className={SEITENTITEL_KLASSE_G1}>{titel}</h1>
              ))}

            <LayoutGrid
              layout={gridLayout}
              rowPlan={rowPlan}
              // From generation 2 on, a tab grows by content up to the display area (ADR 0483).
              // From generation 2 on, the form's cell forms no scroll edge: its save bar
              // sticks to the bottom edge of the page (ADR 0485).
              {...(optikGen >= 2
                ? {
                    bisAnzeige: (item: LayoutItem) =>
                      BIS_ANZEIGE_ELEMENT_TYPES.has(typNachId.get(item.elementId) ?? ''),
                    ohneScrollkante: (item: LayoutItem) =>
                      OHNE_SCROLLKANTE_ELEMENT_TYPES.has(typNachId.get(item.elementId) ?? ''),
                    // Ab Generation 2 fallen Zeilen ausgeblendeter Elemente zusammen (ADR 0502, I3).
                    zeilenFallenMit: page.elements,
                  }
                : {})}
            >
              {renderItem}
            </LayoutGrid>
            {/* Outside the grid, but mounted: the dialog listens for its event and renders
            opened as `position: fixed`. The shell has zero height so that a loading placeholder does not
            show up below the page. */}
            {schwebende.length > 0 && (
              <div data-overlay-elements className="h-0">
                {schwebende.map((item) => (
                  <Fragment key={item.elementId}>{renderItem(item)}</Fragment>
                ))}
              </div>
            )}
          </PageFrame>
        </ReloadContext.Provider>
      </SeitenKopfKontext.Provider>
    </PageContextProvider>
  );
}

/**
 * The shell of a filling page (ADR 0187): as tall as the display area (`scroll`: at least,
 * `viewport`: exactly), so that the grid can grow in it. `flex-1` carries the same into shells that
 * are flex columns themselves (editor preview). If the page does not fill, there is no shell — the DOM
 * stays as it was.
 */
function PageFrame({ plan, children }: { plan: GridRowPlan; children: ReactNode }) {
  // Only filling needs the shell; lists by content (EL7) grow without (`plan.fills`).
  if (!plan.active || !plan.fills) return <>{children}</>;
  return (
    <div
      data-page-fit={plan.fit}
      className={
        plan.fit === 'viewport' ? 'flex h-full flex-1 flex-col' : 'flex min-h-full flex-1 flex-col'
      }
    >
      {children}
    </div>
  );
}

/**
 * The page load error — **translated, with reason and with reference** (B6).
 *
 * Here there used to be a hard German literal ("Fehler beim Laden der Seite." — error loading the page) without `t()`, without the
 * error text and without the request ID. So the one moment in which the user really needs help
 * was exactly the one without any usable information: in an English UI a
 * German sentence appeared, and for the support report there was nothing to quote.
 *
 * The reason comes from the server and is already chosen role-appropriately there (ADR 0112); the reference is
 * the correlation ID from ADR 0061 — the same one the session window shows and the thread endpoint
 * looks up.
 */
function PageLoadError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const detail = error instanceof Error ? apiErrorLine(error, t) : '';
  const requestId = error instanceof ApiClientError ? error.requestId : undefined;
  return (
    <div
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
    >
      <p className="font-medium">{t('viewer.loadError')}</p>
      {detail && <p className="mt-1 break-words opacity-90">{detail}</p>}
      {requestId && (
        <p className="mt-2 font-mono text-xs opacity-80">
          {t('viewer.reference')}: {requestId}
        </p>
      )}
    </div>
  );
}
