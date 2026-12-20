import { pool } from '../db/pool.js';
import { localizeDeep } from '@morfira/token-resolver';
import {
  clientAppScope,
  clientDataSourceView,
  clientElementConfig,
  clientUiRules,
  lesendeKonfig,
} from '@morfira/builder-shared';
import type { ContextTree } from '@morfira/types';
import type { ApiPageResponse } from '@morfira/types';
import type { ElementDebug } from '@morfira/types';
import type { DataSourceError } from '@morfira/types';
import { AppError } from '../middleware/error-handler.js';
import { runDataSourceQuery } from './data-source.js';
import { visibleRangeFor } from './data-sources/visible-range.js';
import { reportsTruncation } from './data-sources/truncation.js';
import { describeDataSourceError, describeDataSourceFailure } from './data-sources/error-report.js';
import { meldeLangsameQuelle } from './diagnostics/thresholds.js';
import { logger } from '../logger.js';
import { isDeferrableDataSource } from './data-sources/registry.js';
import { applyFunctionColumns } from './table-function-columns.js';
import { loadElementLayouts } from './element-layout-service.js';
import { applyAppVariables } from './app-variables.js';
import { applyInitialValues } from './element-initial-values.js';
import { istNurLesen, istSichtbar, type Seitensicht } from './seitenrecht/sichtbar.js';
import { elementSicht, ohneVersteckteKinder } from './seitenrecht/element-recht.js';
import {
  expandFragments,
  qualifiedFragmentActionName,
  type FragmentDef,
  type PageElement as FragmentPageElement,
  type LayoutItem,
} from './fragments.js';
import { instanceDefaultLocale } from './locale.js';

interface DbPage {
  id: number;
  app_id: number;
  slug: string;
  meta: Record<string, unknown>;
}

interface DbElement {
  id: number;
  app_id: number;
  page_id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: Record<string, unknown> | null;
  sort_order: number;
  is_active: boolean;
}

interface DbLayout {
  layout: Record<string, unknown>;
  breakpoint: string;
}

interface DbApp {
  id: number;
  name: string;
}

export interface LoadPageOptions {
  /**
   * Skip deferrable data sources (registry meta `deferInitialLoad`, today only `api`) on load
   * and report them as `deferredElementIds` — the viewer fetches them afterwards via `/resolve`
   * (ADR 0097). Opt-in of the two interactive GET routes; every other caller (e.g. the
   * AI tool `inspect_page_data`) gets the full resolution unchanged.
   */
  deferSlowSources?: boolean;
  /**
   * The pages the caller may see (ADR 0330) — required, so that no caller forgets the
   * page permission. A page outside their view does not exist for them: 404 like a
   * missing one, without revealing that it exists.
   */
  sicht: Seitensicht;
  /**
   * For agent tools that resolve a page (`debug_resolve_page`, ADR 0446 § 4): asked before every
   * source. A source that an agent may not have executed is skipped and named with
   * `uebersprungen`; a permitted one reports its outcome after running (`nachher`).
   */
  agentenTor?: (
    dataSource: unknown
  ) => Promise<
    | { erlaubt: true; nachher?: (a: { ok: boolean; dauerMs: number; zeilen?: number }) => void }
    | { erlaubt: false; grund: string }
  >;
  /** Skipped sources — element and reason (only with `agentenTor`). */
  uebersprungen?: Array<{ elementId: number; grund: string }>;
}

export async function loadPage(
  appId: number,
  slug: string,
  context: ContextTree,
  isAdmin: boolean,
  collectDebug = false,
  { deferSlowSources = false, sicht, agentenTor, uebersprungen }: LoadPageOptions
): Promise<ApiPageResponse> {
  // Load page, elements, layout in parallel
  const [pageResult, appResult] = await Promise.all([
    pool.query<DbPage>(
      'SELECT id, app_id, slug, meta FROM app.application_page WHERE app_id = $1 AND slug = $2 AND is_active = true',
      [appId, slug]
    ),
    pool.query<DbApp>('SELECT id, name FROM app.application WHERE id = $1', [appId]),
  ]);

  const page = pageResult.rows[0];
  if (!page || !istSichtbar(sicht, page.id)) {
    throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${slug}' not found`);
  }

  const app = appResult.rows[0];
  if (!app) throw new AppError(404, 'APP_NOT_FOUND', `App ${appId} not found`);

  // Flatten localizable `$i18n` content to the active locale before use/return.
  const locale = context.sys.LOCALE;
  const localizedMeta = localizeDeep(page.meta, locale, instanceDefaultLocale()) as Record<string, unknown>;

  // Enrich context with page info
  context.page.PAGE_ID = page.id;
  context.page.PAGE_SLUG = page.slug;
  context.page.PAGE_NAME = (localizedMeta['title'] as string | undefined) ?? '';
  // Write permission on the page (ADR 0335): the browser reads it here — as a net below the net for
  // `executeElementAction`; the elements themselves already arrive below in their read configuration.
  const nurLesen = istNurLesen(sicht, page.id);
  if (nurLesen) context.page.NUR_LESEN = true;
  context.app.APP_ID = app.id;
  context.app.APP_NAME = app.name;

  const [elementsResult, layoutResult, , uiRuleResult] = await Promise.all([
    pool.query<DbElement>(
      'SELECT * FROM app.application_page_element WHERE page_id = $1 AND is_active = true ORDER BY sort_order',
      [page.id]
    ),
    pool.query<DbLayout>(
      'SELECT layout, breakpoint FROM app.application_page_layout WHERE page_id = $1',
      [page.id]
    ),
    // Persistent `app`-scope variables → resolvable as ${app.KEY} in data sources/tokens.
    applyAppVariables(context, app.id),
    // The UI rules travel with the page load (ADR 0178) — for everyone who may see the page.
    // Before, the viewer fetched them via an admin route, and for everyone else they silently dropped out.
    pool.query<{ rule: unknown }>(
      'SELECT rule FROM app.application_page_ui_rule WHERE page_id = $1 AND is_active = true ORDER BY sort_order',
      [page.id]
    ),
  ]);

  let elements = elementsResult.rows;
  const emptyLayout = { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [] };
  const layoutByBreakpoint = Object.fromEntries(
    layoutResult.rows.map((r) => [r.breakpoint, r.layout])
  ) as Record<string, typeof emptyLayout>;
  let layout = layoutByBreakpoint['default'] ?? emptyLayout;

  // B8: expand `fragment` reference elements to the elements of their fragment (referenced instead of
  // copied) — before data source resolution, so that the expanded elements are loaded like real ones.
  if (elements.some((e) => e.element_type === 'fragment')) {
    // Load fragments + app actions in parallel: fragment element action refs (`_actionName`) are bound at
    // render time to the `<fragment>::<action>` actions materialized on import.
    const [fragRows, actRows] = await Promise.all([
      pool.query<{ name: string; config: FragmentDef }>(
        'SELECT name, config FROM app.application_fragment WHERE app_id = $1',
        [app.id]
      ),
      pool.query<{ id: number; name: string }>(
        'SELECT id, name FROM app.application_action WHERE app_id = $1 AND is_active = true',
        [app.id]
      ),
    ]);
    const fragMap = new Map(fragRows.rows.map((f) => [f.name, f.config]));
    const actByName = new Map(actRows.rows.map((r) => [r.name, r.id]));
    const actionIdFor = (frag: string, local: string) =>
      actByName.get(qualifiedFragmentActionName(frag, local));
    const expanded = expandFragments(
      elements as unknown as FragmentPageElement[],
      (layout.items ?? []) as LayoutItem[],
      fragMap,
      actionIdFor
    );
    elements = expanded.elements as unknown as typeof elements;
    layout = { ...layout, items: expanded.layoutItems as never };
  }

  // Default values of the input elements take effect on the first load (ADR 0161) — before, the
  // server knew no element value on load, and a source on `${page.elements.<ref>.value}` fetched nothing.
  // Permissions per element (ADR 0336): an element that the person may not see drops out **before**
  // the data sources run — including its layout slot and its entry in the container. Computed over the
  // elements before and after fragment expansion: the fragment element inherits to its children.
  const recht = elementSicht(
    [...elementsResult.rows, ...elements].map((e) => ({
      id: e.id,
      config: (e.config ?? null) as Record<string, unknown> | null,
    })),
    sicht,
    page.id
  );
  if (recht.versteckt.size > 0) {
    const weg = recht.versteckt;
    const ohne = <L extends { items?: unknown[] }>(l: L): L => ({
      ...l,
      items: (l.items ?? []).filter((i) => !weg.has((i as { elementId: number }).elementId)),
    });
    elements = elements
      .filter((e) => !weg.has(e.id))
      .map((e) => ({ ...e, config: ohneVersteckteKinder(e.config ?? {}, weg) }));
    layout = ohne(layout);
    for (const bp of Object.keys(layoutByBreakpoint)) {
      layoutByBreakpoint[bp] = ohne(layoutByBreakpoint[bp]!);
    }
  }

  applyInitialValues(context, elements);

  // Resolve data sources and fetch initial data
  const initialData: Record<number, unknown[]> = {};
  const debug: ElementDebug[] = [];
  const deferredElementIds: number[] = [];
  const elementErrors: Record<number, DataSourceError> = {};
  const truncated: Record<number, number> = {};
  const waiting: Record<number, true> = {};

  await Promise.all(
    elements.map(async (el) => {
      // Deferrable sources do not block the load: the page's response time was otherwise that
      // of the **slowest** source (an external API with 4 s held everything up). Only real elements
      // (positive IDs) — fragment-expanded ones (negative synthetic IDs, ADR 0062) are not addressable
      // via `/resolve` and continue to be resolved here.
      if (deferSlowSources && el.id > 0 && isDeferrableDataSource(el.data_source)) {
        deferredElementIds.push(el.id);
        return;
      }
      // The duration is **always** measured (ADR 0144), not just on the debug path: without it a
      // slow source only gets noticed when somebody complains.
      const tor = agentenTor && el.data_source ? await agentenTor(el.data_source) : undefined;
      if (tor && !tor.erlaubt) {
        uebersprungen?.push({ elementId: el.id, grund: tor.grund });
        return;
      }
      const begonnen = Date.now();
      try {
        const {
          rows,
          debug: dbg,
          truncatedAt,
          wartet,
        } = await runDataSourceQuery(
          el.data_source,
          context,
          isAdmin,
          collectDebug,
          true,
          false,
          visibleRangeFor(el, context),
          !reportsTruncation(el)
        );
        tor?.nachher?.({
          ok: !dbg?.error,
          dauerMs: Date.now() - begonnen,
          ...(rows ? { zeilen: rows.length } : {}),
        });
        if (truncatedAt && reportsTruncation(el)) truncated[el.id] = truncatedAt;
        if (wartet) waiting[el.id] = true;
        if (rows) {
          // Function columns write their value into the rows — after that the column is for
          // formatters, sorting, filters and export an ordinary field (ADR 0073).
          await applyFunctionColumns(el.config, rows, context.app.APP_ID);
          initialData[el.id] = rows;
        }
        void meldeLangsameQuelle({
          elementId: el.id,
          elementType: el.element_type,
          sourceType: String((el.data_source as Record<string, unknown> | null)?.['type'] ?? '—'),
          durationMs: Date.now() - begonnen,
          appId: Number(context.app.APP_ID),
          pageSlug: String(context.page.PAGE_SLUG ?? ''),
        });
        if (dbg) {
          debug.push({ elementId: el.id, elementType: el.element_type, ...dbg });
          // **Inspection mode no longer hides an error** (B1): with `collectDebug` the
          // source catches its error itself, the `catch` below never runs — and the banner from
          // ADR 0112 disappeared exactly when somebody looked. Whoever switches the mode on to
          // investigate an error must see it.
          if (dbg.error) {
            elementErrors[el.id] = describeDataSourceFailure(
              dbg.errorKind ?? 'failed',
              dbg.error,
              isAdmin
            );
          }
        }
      } catch (err) {
        // A failed source does not tear down the whole page — but it also no longer turns
        // into an empty list (ADR 0112): the user saw “no data” and could not know
        // that something went wrong; the reason was only in the server log.
        tor?.nachher?.({ ok: false, dauerMs: Date.now() - begonnen });
        logger.warn(
          { err, elementId: el.id, appId: Number(context.app.APP_ID) },
          'data source failed'
        );
        elementErrors[el.id] = describeDataSourceError(err, isAdmin);
      }
    })
  );

  // The personal layout travels with the page load (ADR 0075) — the table needs it on the
  // **first** render. Fetched later, it would appear only in the default view and then jump.
  const layouts = await loadElementLayouts(
    elements.map((el) => el.id),
    context.user.USERNAME
  );

  // Localize each element's config (data_source/tokens stay untouched).
  // On a read-only page every element arrives in its read configuration (ADR 0335), likewise
  // an element that the person does not write through (ADR 0336) — also for “view as role”;
  // admins and managers are never affected by either.
  const localizedElements = elements.map((el) => {
    const config = localizeDeep(el.config, locale, instanceDefaultLocale()) as Record<string, unknown>;
    return {
      ...el,
      config: recht.nurLesen.has(el.id) ? lesendeKonfig(el.element_type, config) : config,
    };
  });

  // **The configuration stays on the server** (ADR 0175): whoever is not an admin — viewer, editor,
  // anonymous on a public page — gets the client view. The server has already run the data sources
  // above and runs them again on reload from the stored configuration;
  // the browser needs no SQL text, addresses, headers or connector identifiers for that.
  // Admins keep everything: inspection mode and element view show and check the real source.
  const deliveredElements = isAdmin
    ? localizedElements
    : localizedElements.map((el) => ({
        ...el,
        config: clientElementConfig(el.config) as Record<string, unknown>,
        data_source: clientDataSourceView(el.data_source),
      }));
  // Likewise the `app` scope: only the app variables that the delivered page names. A
  // variable that stands only in a data source is resolved by the server — the browser used to see
  // every variable of the app anyway.
  const contextSnapshot = isAdmin
    ? context
    : { ...context, app: clientAppScope(context.app, [localizedMeta, deliveredElements]) };

  return {
    page: { id: page.id, slug: page.slug, meta: localizedMeta as never },
    ...(Object.keys(layouts).length > 0 ? { layouts } : {}),
    elements: deliveredElements as never,
    layout: layout as never,
    breakpointLayouts: {
      tablet: (layoutByBreakpoint['tablet'] ?? layout) as never,
      mobile: (layoutByBreakpoint['mobile'] ?? layout) as never,
    },
    contextSnapshot,
    initialData,
    // Only the fields that `UiRulesEngine` reads; no different for admins — the editor still loads the
    // stored rules via `/api/admin/pages/:id/ui-rules`.
    uiRules: clientUiRules(uiRuleResult.rows.map((r) => r.rule)),
    ...(deferredElementIds.length > 0 ? { deferredElementIds } : {}),
    ...(Object.keys(elementErrors).length > 0 ? { elementErrors } : {}),
    ...(Object.keys(truncated).length > 0 ? { truncated } : {}),
    ...(Object.keys(waiting).length > 0 ? { waiting } : {}),
    ...(collectDebug ? { debug } : {}),
  };
}
