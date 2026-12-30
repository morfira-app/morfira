import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { usePageContext } from '../../page-context/use-page-context.js';
// The dialog must re-render when the context changes — otherwise it does not notice a newly
// set page parameter (ADR 0134).
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import { useReloadContext, childRows } from '../../page-viewer/reload-context.js';
import ElementChild from '../ElementChild.js';
import { FlaechenBereich } from '../abschnitt.js';
import { fachKinder, kindSpans, stapelFach } from '../fach-raster.js';
import { DialogPrefillContext } from '../dialog-prefill-context.js';
import type { ElementProps } from '../registry.js';

interface DialogConfig {
  title?: string;
  /** modal = centered with backdrop; drawer = panel sliding in from the side. */
  variant?: 'modal' | 'drawer';
  /** Custom event name that opens the dialog (a button/row action fires it via emit_event). */
  openEvent?: string;
  /** Optional custom event name that closes the dialog (e.g. emitted by a submit action). */
  closeEvent?: string;
  /** Opened on load (rare; e.g. onboarding). */
  openOnLoad?: boolean;
  /** Opened on load if this page param is **not empty** — the edit flow: a table
   *  row action navigates with `?<param>=…` (+ fields), the drawer opens and a `record-form` with
   *  `prefillFromParams` shows the row values. Without a UI rule (no edge problems). */
  openIfParam?: string;
  width?: string;
  children?: number[]; // element IDs of children
}

// Dialog/Drawer container (E2): a modal or side-drawer that renders child elements (by id, like the
// `container` element) inside an overlay. Opening/closing runs entirely over the existing event bus —
// a button or row-action `emit_event` with the configured `openEvent`/`closeEvent` toggles it; no new
// action type or engine change. Backdrop click / Escape / the X button also close it. When closed it
// renders nothing (the overlay is position:fixed, so it escapes the page grid).
export default function DialogElement({ element, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const cfg = element.config as unknown as DialogConfig;
  const ctx = usePageContext();
  usePageValuesVersion();
  const reload = useReloadContext();
  /** The value of the observed parameter — empty if none is configured or set. */
  const paramWert = (): string => {
    if (!cfg.openIfParam) return '';
    const v = (ctx.getTree().params ?? {})[cfg.openIfParam];
    return v === undefined || v === null ? '' : String(v);
  };

  // Initial state: openOnLoad, or openIfParam if the named page param is not empty.
  const [open, setOpen] = useState(() => cfg.openOnLoad === true || paramWert() !== '');

  const variant = cfg.variant === 'drawer' ? 'drawer' : 'modal';
  const childIds = cfg.children ?? [];
  // F8: the row passed along on opening (row action `payload`) — for `record-form.prefillFromDialog`.
  const [payload, setPayload] = useState<Record<string, unknown> | null>(null);

  /**
   * `openIfParam` applies also **after** loading (ADR 0134).
   *
   * Until now the parameter was read only in the initial state. That held as long as a row action
   * navigated to a **full path** — the page rebuilt, and the dialog read the
   * parameter on mount. If an action instead sets it on the current page (ADR 0132), the
   * component stays mounted: The button “Details” could be pressed, the address changed, and
   * nothing happened.
   *
   * The **edge** is observed, not the state: Only a *new* value opens. Otherwise the
   * dialog would reopen immediately after closing as long as the parameter is in the address —
   * exactly the “edge problem” that the original comment wanted to avoid.
   */
  const wert = paramWert();
  const zuletzt = useRef(wert);
  useEffect(() => {
    if (!cfg.openIfParam) return;
    if (wert !== zuletzt.current) {
      const vorher = zuletzt.current;
      zuletzt.current = wert;
      if (wert !== '') setOpen(true);
      // If the parameter disappears (e.g. `successUrl: "?version="` after restoring),
      // the dialog closes — the address says what is open (ADR 0225).
      else if (vorher !== '') setOpen(false);
    }
  }, [wert, cfg.openIfParam]);

  /**
   * Closing removes the observed parameter from the address (ADR 0225). If it stayed, there was
   * no new edge anymore: The same row a second time “Vergleichen” (compare) did nothing, and a
   * reload of the page reopened the dialog just closed.
   */
  const navigate = useNavigate();
  const close = useCallback(() => {
    setOpen(false);
    const param = cfg.openIfParam;
    if (!param || !(ctx.getTree().params ?? {})[param]) return;
    // Via the path, not via `search`: The router serializes search values as JSON (ADR 0136).
    const query = new URLSearchParams(window.location.search);
    query.delete(param);
    const rest = query.toString();
    void navigate({
      to: `${window.location.pathname}${rest ? `?${rest}` : ''}`,
      replace: true,
      resetScroll: false,
    } as never);
  }, [cfg.openIfParam, ctx, navigate]);

  // Bus-driven open: the dialog is the receiver of its `openEvent` — a click that came before this
  // module was loaded waits for it (ADR 0641).
  useEffect(() => {
    if (!cfg.openEvent) return;
    return ctx.bus.receive(cfg.openEvent, (evt) => {
      setPayload(
        evt.payload && typeof evt.payload === 'object'
          ? (evt.payload as Record<string, unknown>)
          : null
      );
      setOpen(true);
    });
  }, [ctx.bus, cfg.openEvent]);

  // Closing only listens: what is not open yet has nothing to close later.
  useEffect(() => {
    if (!cfg.closeEvent || cfg.closeEvent === cfg.openEvent) return;
    return ctx.bus.on('custom', (evt) => {
      if (evt.name === cfg.closeEvent) close();
    });
  }, [ctx.bus, cfg.openEvent, cfg.closeEvent, close]);

  // Escape closes (only if open).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;
  const fach = stapelFach(kindSpans(childIds), fachKinder(childIds));

  const panel = (
    <div
      className={
        variant === 'drawer'
          ? 'ml-auto h-full w-full max-w-md bg-white dark:bg-gray-800 shadow-xl flex flex-col'
          : 'w-full max-w-lg max-h-[85vh] rounded-lg bg-white dark:bg-gray-800 shadow-xl flex flex-col'
      }
      style={cfg.width ? { maxWidth: cfg.width } : undefined}
      role="dialog"
      aria-modal="true"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-700 px-4 py-3">
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
          {cfg.title ?? ''}
        </h3>
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={close}
          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-lg leading-none px-2"
        >
          ×
        </button>
      </div>
      <div className={`${fach.className} gap-3 overflow-y-auto p-4`}>
        {childIds.length === 0 && (
          <p className="text-xs text-gray-400 dark:text-gray-500">Dialog (leer)</p>
        )}
        <DialogPrefillContext.Provider value={{ payload }}>
          {/* The dialog is a surface itself — its children get no section card (ADR 0479). */}
          <FlaechenBereich>
            {childIds.map((childId, i) => (
              <ElementChild
                key={childId}
                elementId={childId}
                childData={childRows(reload, childId)}
                appId={appId}
                pageId={pageId}
                huelle={fach.kinder[i]}
              />
            ))}
          </FlaechenBereich>
        </DialogPrefillContext.Provider>
      </div>
    </div>
  );

  return (
    <div
      className={`fixed inset-0 z-50 flex bg-black/40 ${
        variant === 'drawer' ? 'justify-end' : 'items-center justify-center p-4'
      }`}
      onClick={close}
    >
      {panel}
    </div>
  );
}
