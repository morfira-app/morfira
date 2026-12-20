import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import { ScanSearch, AlertTriangle, Info } from 'lucide-react';
import type { PageElement, VisibilityRule, ElementSourceNotice } from '@morfira/types';
import { usePageContext } from '../page-context/use-page-context.js';
import { usePageValuesVersion, useElementOverride } from '../page-context/use-element-value.js';
import { useReloadContext } from './reload-context.js';
import { shouldPublishRows, rowsValue } from './publish-rows.js';
import { useIstAdmin } from '../../stores/ansicht-store.js';
import { useInspectStore } from '../../stores/inspect-store.js';
import { getPageInspect, setHidden, type HiddenInfo } from '../../stores/page-inspect.js';
import { evaluateVisibility, beschreibeRegel } from './visibility.js';
import ElementBlick from '../diagnose/ElementBlick.js';
import { blickEintrag } from './inspect-eintrag.js';
import { SourceFailedContext, SourceWaitingContext } from '../elements/EmptyState.js';
import { GearSlotContext } from '../elements/ElementGearSlot.js';
import { KartenKopfGrenze } from '../elements/abschnitt.js';
import type { AnkerRect } from '../diagnose/blick-position.js';
import { schrittFehlerSatz } from '../shared/schritt-fehler-satz.js';

interface Props {
  element: PageElement;
  children: ReactNode;
  /**
   * The rows this element currently shows. The frame publishes them in the page context
   * (ADR 0117) — **pass a stable reference**: a `[]` rebuilt on every render would make the
   * effect run endlessly (register ⇒ notify ⇒ re-render ⇒ register).
   */
  rows?: unknown[];
}

export function ElementWrapper({ element, children, rows }: Props) {
  const { t } = useTranslation();
  const ctx = usePageContext();
  const { reloadingIds, triggerReload, elementErrors, truncated, waiting } = useReloadContext();
  // Re-evaluate config-based visibility whenever any element value changes.
  usePageValuesVersion();

  // Runtime inspection (admin): a magnifier button per element opens the element view (ADR 0142).
  // Only visible when the mode was activated in the header.
  const isAdmin = useIstAdmin();
  const inspectEnabled = useInspectStore((s) => s.enabled);
  const showInspect = isAdmin && inspectEnabled;
  /**
   * The slot the element's header row reports for the gear (ADR 0337). If it exists, the
   * gear sits there at the far right — on one level with heading and buttons; otherwise above the
   * element.
   */
  const [gearSlot, setGearSlot] = useState<HTMLElement | null>(null);

  // Auto-refresh (R7): reload just this element on a configurable interval. Generic — works for any
  // element carrying `config.refreshIntervalSec` (in seconds). The timer is torn down on unmount;
  // ticks are skipped while the tab is hidden so a backgrounded dashboard does not poll the server.
  const refreshSec = Number((element.config as Record<string, unknown>)['refreshIntervalSec'] ?? 0);
  const refName = element.ref_name;
  useEffect(() => {
    if (!refName || !(refreshSec > 0)) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        triggerReload(refName, ctx.getTree().page.elements, { kind: 'timer', detail: refName });
      }
    }, refreshSec * 1000);
    return () => window.clearInterval(id);
  }, [refName, refreshSec, triggerReload, ctx]);
  // Publish rows in the context so that other elements can read them via token
  // (ADR 0117). The frame only fills the gap: whoever registers itself wins.
  const publishRef = useRef(false);
  /**
   * The most recently published rows — as a comparison, not as a value (ADR 0138).
   *
   * The **first** time nothing is triggered: the server has just resolved the whole page.
   * Only a later change is an event that other elements must follow.
   */
  const letzteZeilen = useRef<string | null>(null);
  useEffect(() => {
    const ref = element.ref_name;
    if (!ref || rows === undefined) return;
    const schluessel = JSON.stringify(rows);

    /**
     * **The channel `element:data-loaded` is finally served** (B2).
     *
     * It was declared and subscribed to from two places — the rule trigger `data_loaded`
     * and the operator `row_count` depended on it —, but **nobody** ever emitted it. An
     * admin could build a rule that never fired, and nothing warned them.
     *
     * It is reported for **every** source, also for the self-registering ones (table): that is precisely
     * the case `row_count` is meant for ("is the list empty?"). Only on actually
     * different rows — otherwise every render would be an event.
     */
    if (element.data_source && letzteZeilen.current !== schluessel) {
      ctx.bus.emit('element:data-loaded', { refName: ref, rowCount: rows.length });
    }

    if (!shouldPublishRows(element, ctx.getTree().page.elements[ref])) {
      letzteZeilen.current = schluessel;
      return;
    }
    ctx.register(ref, rowsValue(rows));
    publishRef.current = true;

    /**
     * What depends on these rows reloads (ADR 0138).
     *
     * `triggerReload` so far knew only two triggers: a UI rule and an input field. If an
     * element loaded new data **itself**, the chain stopped. On the page load this goes unnoticed,
     * because the server resolves everything in one go — when reloading a single source it does not:
     * the collection card in the dialog showed its film, and the TMDb card next to it "Keine Daten" (no data),
     * although it depends on exactly this title.
     */
    if (letzteZeilen.current !== null && letzteZeilen.current !== schluessel) {
      triggerReload(ref, ctx.getTree().page.elements, { kind: 'cascade', detail: ref });
    }
    letzteZeilen.current = schluessel;

    return () => {
      // Clean up only what this frame set itself — a foreign entry stays.
      if (!publishRef.current) return;
      if (ctx.getTree().page.elements[ref]?._type === 'data') ctx.unregister(ref);
    };
  }, [element, rows, ctx, triggerReload]);

  /**
   * **The channel `element:error` is served** (B2). It was declared, never emitted and
   * never subscribed to — an event that existed only in the type. A failed source is exactly
   * what a rule ("show the hint box") and the trace (ADR 0140) need to know.
   *
   * The **transition** into the error state is reported, not every render: `kind`/`detail` as
   * comparison key, so that an error that persists does not fire again on every reload.
   */
  const fehlerAmElement = elementErrors[element.id];
  const letzterFehler = useRef<string | null>(null);
  useEffect(() => {
    const ref = element.ref_name;
    const schluessel = fehlerAmElement
      ? `${fehlerAmElement.kind}:${fehlerAmElement.detail ?? ''}`
      : null;
    if (!ref || schluessel === letzterFehler.current) {
      letzterFehler.current = schluessel;
      return;
    }
    letzterFehler.current = schluessel;
    if (schluessel === null) return;
    ctx.bus.emit('element:error', {
      refName: ref,
      error: new Error(fehlerAmElement?.detail ?? fehlerAmElement?.kind ?? 'failed'),
    });
  }, [element.ref_name, fehlerAmElement, ctx]);

  // Imperative overrides set by the UI-Rules engine (show/hide/enable/disable/class/style).
  const override = useElementOverride(element.ref_name);

  /**
   * **Why is the element gone?** (ADR 0142, gap L3)
   *
   * Both paths ended in `return null` — a hidden element was simply not there, and in inspection
   * mode "why don't I see the table" had the same answer as in normal operation:
   * none. Now the reason arises here and is reported; in the mode the page draws it
   * as a **ghost**.
   */
  const rules = element.config.visibility as VisibilityRule[] | undefined;
  const urteil = evaluateVisibility(rules, ctx.getTree().page.elements);
  const verstecktDurch: HiddenInfo | null = override?.hidden
    ? { by: 'override', reason: override.by ?? t('diagnose.byRule') }
    : !urteil.visible && urteil.failed
      ? { by: 'rule', reason: beschreibeRegel(urteil.failed.rule, urteil.failed.actual) }
      : null;

  useEffect(() => {
    const ref = element.ref_name;
    if (!ref) return;
    setHidden(ref, verstecktDurch);
  }, [element.ref_name, verstecktDurch?.by, verstecktDurch?.reason]); // eslint-disable-line react-hooks/exhaustive-deps

  if (verstecktDurch) {
    if (!showInspect) return null;
    return <ElementGeist element={element} info={verstecktDurch} />;
  }

  const isReloading = reloadingIds.has(element.id);
  const sourceError = fehlerAmElement;
  const gekapptBei = truncated?.[element.id];
  const disabledClass = override?.disabled ? 'opacity-50 pointer-events-none' : '';

  return (
    <div
      data-ref={element.ref_name ?? undefined}
      className={`relative h-full ${override?.className ?? ''} ${disabledClass}`.trim()}
      style={override?.style as CSSProperties | undefined}
      aria-disabled={override?.disabled ?? undefined}
    >
      {isReloading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-gray-900/50 pointer-events-none">
          <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
        </div>
      )}
      {showInspect &&
        (gearSlot ? (
          createPortal(<InspectGear element={element} inHeader />, gearSlot)
        ) : (
          <InspectGear element={element} />
        ))}
      {sourceError && <DataSourceErrorNote error={sourceError} />}
      <GearSlotContext.Provider value={showInspect ? setGearSlot : null}>
        <SourceFailedContext.Provider value={!!sourceError}>
          <SourceWaitingContext.Provider value={!!waiting?.[element.id]}>
            {/* A heading of this element does not belong in the header of a card above it — such as
                that of a tab it sits in (ADR 0479). Not a DOM element of its own. */}
            <KartenKopfGrenze>{children}</KartenKopfGrenze>
          </SourceWaitingContext.Provider>
        </SourceFailedContext.Provider>
      </GearSlotContext.Provider>
      {gekapptBei !== undefined && !sourceError && (
        <TruncatedNote limit={gekapptBei} isAdmin={isAdmin} />
      )}
    </div>
  );
}

/**
 * A failed data source (ADR 0112) — visible **above** the element, not in its place.
 *
 * The difference matters: an element that already had rows keeps them; above it is stated that
 * the update did not work. Old data with a note is more honest than an empty
 * box — and more honest than pretending fresh data that does not exist. The plain text of the
 * remote system is only included if the server sent it; it does so only for admins.
 */
function DataSourceErrorNote({ error }: { error: ElementSourceNotice }) {
  const { t } = useTranslation();
  const label =
    error.kind === 'timeout'
      ? t('dataSource.errorTimeout')
      : error.kind === 'reloadLoop'
        ? t('dataSource.errorReloadLoop')
        : t('dataSource.errorFailed');
  return (
    <div
      role="status"
      className="absolute top-0 left-0 right-0 z-20 flex items-start gap-2 px-3 py-2 text-xs
        bg-amber-50 dark:bg-amber-950/70 text-amber-900 dark:text-amber-100
        border-b border-amber-200 dark:border-amber-800"
    >
      <AlertTriangle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
      <span className="min-w-0">
        {label}
        {error.detail &&
          (error.schritt ? (
            // A step error (operation as source): the translated sentence, the message of the
            // remote system verbatim behind it — not the English server text.
            <span
              className="block mt-0.5 break-words opacity-90"
              data-testid="quelle-schrittfehler"
            >
              {schrittFehlerSatz(error.detail, error.schritt, t)}
            </span>
          ) : (
            <span className="block mt-0.5 font-mono break-all opacity-80">{error.detail}</span>
          ))}
      </span>
    </div>
  );
}

/**
 * The source was cut off at its default limit (ADR 0078/0307). Until now this was only shown in
 * inspection mode and in the operations log — a truncated list looked like a complete one, and
 * a calendar had gaps that nobody explained.
 *
 * Small, **bottom right** instead of above the element like the error: the rows are correct, just not
 * all of them. How to fix it is in the tooltip for admins; users only read that there is more.
 */
function TruncatedNote({ limit, isAdmin }: { limit: number; isAdmin: boolean }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const n = limit.toLocaleString(locale);
  return (
    <div
      role="status"
      data-testid="element-truncated"
      title={t(isAdmin ? 'dataSource.truncatedHintAdmin' : 'dataSource.truncatedHint', { n })}
      className="absolute bottom-1 right-1 z-20 inline-flex items-center gap-1 rounded px-1.5 py-0.5
        text-[11px] leading-4 bg-amber-50/95 dark:bg-amber-950/90 text-amber-900 dark:text-amber-100
        border border-amber-200 dark:border-amber-800"
    >
      <Info className="w-3 h-3 shrink-0" aria-hidden="true" />
      {t('dataSource.truncated', { n })}
    </div>
  );
}

/**
 * Element gear in runtime inspection mode: opens the **element view in place** (ADR 0142).
 *
 * **The symbol is a magnifier (`ScanSearch`), not a gear** — the same as on the switch in the
 * header row (ADR 0338). A gear promises "something can be set here"; the view is
 * diagnostics, though, and on a built-in part of Morfira (the pages under "KI & Wissen" (AI & Knowledge), ADR 0450)
 * nothing can be changed at all. The name `InspectGear` and the class `data-gear-fallback` stay
 * — they are internal identifiers that the grid and tests depend on.
 *
 * Until then a click jumped straight into the page builder — so the tool led away from the
 * place where the question arose, and answered none of them. The jump stays, but
 * as *one* button in the popover next to reload, test run and the details on the source.
 *
 * If the element has a header row, it sits **there at the far right** (`inHeader`, ADR 0337): on
 * one level with heading and buttons, which sit flush left next to it. Without a header row it sits
 * **above** the element (`bottom-full`), not in its upper right corner: there it covered what
 * the element itself puts there — the value of a metric, the legend of a chart. An
 * inspection tool that covers the inspected spot works against its purpose.
 *
 * So that it is visible at all outside the element area, `LayoutGrid` releases the clipping of
 * the grid cell in inspection mode (`INSPECT_GEAR_SPACE` also keeps the top row
 * free there — only if a gear with `data-gear-fallback` sits in it). Both places belong
 * together — whoever changes one checks the other.
 */
function InspectGear({ element, inHeader = false }: { element: PageElement; inHeader?: boolean }) {
  const { t } = useTranslation();
  const { triggerReload } = useReloadContext();
  const ctx = usePageContext();
  const openRef = useInspectStore((s) => s.openElementRef);
  const setOpenRef = useInspectStore((s) => s.setOpenElementRef);
  const schluessel = element.ref_name ?? `#${element.id}`;
  const seite = getPageInspect();

  /**
   * The gear's area travels to the view — it aligns itself to it instead of hanging fixed above
   * (ADR 0142, refined: `blick-position.ts`). Remembered on opening, not on every
   * render: the position should stay as long as the view is open.
   */
  const knopf = useRef<HTMLButtonElement>(null);
  const [anker, setAnker] = useState<AnkerRect | null>(null);

  /**
   * Open is only what **this** gear can also draw. The store remembers the ref across
   * page changes, the jump into the builder and switching on and off; the anchor lives
   * in the component instead and is empty afterwards. If "open" only meant "ref matches", the gear stood
   * there blue without a view — and the first click closed something invisible. Only the second opened.
   */
  const offen = openRef === schluessel && anker !== null && seite !== null;

  const umschalten = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (offen) {
      setOpenRef(null);
      return;
    }
    const r = knopf.current?.getBoundingClientRect();
    if (r) setAnker({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
    setOpenRef(schluessel);
  };

  return (
    <>
      <button
        ref={knopf}
        onClick={umschalten}
        aria-expanded={offen}
        data-gear-fallback={inHeader ? undefined : ''}
        title={t('diagnose.elementView')}
        aria-label={t('diagnose.elementView')}
        className={[
          inHeader
            ? 'relative inline-flex h-6 w-6 items-center justify-center rounded ring-1 transition-colors'
            : 'absolute bottom-full right-1 z-30 mb-0.5 inline-flex h-5 w-5 items-center justify-center rounded shadow ring-1 transition-colors',
          offen
            ? 'bg-blue-600 text-white ring-blue-600'
            : 'bg-white/90 text-gray-500 ring-gray-200 hover:bg-blue-600 hover:text-white dark:bg-gray-800/90 dark:text-gray-400 dark:ring-gray-700',
        ].join(' ')}
      >
        <ScanSearch className={inHeader ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
      </button>
      {offen && seite && anker && (
        <ElementBlick
          element={blickEintrag(seite, element)}
          appId={seite.appId}
          pageId={seite.pageId}
          builderPageId={element.page_id}
          anker={anker}
          onReload={() =>
            element.ref_name &&
            triggerReload(element.ref_name, ctx.getTree().page.elements, {
              kind: 'manual',
              detail: element.ref_name,
            })
          }
          onClose={() => setOpenRef(null)}
        />
      )}
    </>
  );
}

/**
 * The **ghost** of a hidden element (ADR 0142). Instead of `return null`, in
 * inspection mode there is a dashed frame with the reason — "versteckt durch Regel *X*" (hidden by rule *X*) or
 * "Sichtbarkeitsregel: `status == 'offen'` (ist: `'erledigt'`)" (visibility rule: ... (is: ...)). That is the answer to the
 * most common troubleshooting question, and it was nowhere to be had until now.
 */
function ElementGeist({ element, info }: { element: PageElement; info: HiddenInfo }) {
  const { t } = useTranslation();
  return (
    <div
      data-ref={element.ref_name ?? undefined}
      data-testid="element-geist"
      className="flex h-full flex-col items-start justify-center gap-0.5 rounded-lg border-2 border-dashed border-amber-300 bg-amber-50/40 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/20"
    >
      <span className="font-mono text-amber-800 dark:text-amber-200">
        {element.ref_name ?? `#${element.id}`}
      </span>
      <span className="text-amber-700 dark:text-amber-300">
        {t(info.by === 'override' ? 'diagnose.hiddenByRule' : 'diagnose.hiddenByVisibility', {
          reason: info.reason,
        })}
      </span>
    </div>
  );
}
