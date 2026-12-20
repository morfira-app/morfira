import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ElementProps } from '../registry.js';
import { useReloadContext, childRows } from '../../page-viewer/reload-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { ankerWert, ersetzeAnker } from '../../page-viewer/seiten-anker.js';
import { useOptikAb } from '../../shell/optik-generation.js';
import ElementChild from '../ElementChild.js';
import { fachKinder, kindSpans, seitenElement, stapelFach } from '../fach-raster.js';
import { useAkzent, useAkzentStelle } from '../akzent.js';
import { Abschnittskarte, useAbschnittskarte } from '../abschnitt.js';
import { zaehlerTon } from '@morfira/builder-shared';
import { tonKlassen } from '../ton.js';
import { reiterIndex, reiterKennung, reiterZeilenzahl, type ReiterDef } from './reiter-wahl.js';

interface TabsConfig {
  tabs?: ReiterDef[];
  /**
   * Name in the address (ADR 0483): `#<urlKey>=<identifier>` selects the tab — on the same page, from
   * a link from another page, and after a reload. Without it, the choice stays local.
   */
  urlKey?: string;
}

/** Only names that stay readable in an anchor without encoding — like element names. */
const NAME = /^[A-Za-z0-9_-]+$/;

function TabLabel({ label }: { label: string }) {
  return <>{useResolvedTemplate(label)}</>;
}

/**
 * Classes of the counter on the tab (from generation 2). `--plakette-rundung`: fallback = "sachlich"
 * (matter-of-fact). The color comes from the tone (`countTone`, ADR 0484) — with no tone or at 0,
 * the neutral badge.
 */
const ZAEHLER =
  'inline-grid h-5 min-w-5 place-items-center px-1.5 text-xs font-semibold tabular-nums leading-none rounded-[var(--plakette-rundung,4px)]';

/**
 * The counter of a tab (ADR 0483): rows of the first element with a data source (`count: true`) or
 * a value from the page (`count: "${…}"`). Reads only what the page load has already brought — a
 * hidden tab loads nothing for it. If it knows nothing certain, it shows nothing.
 */
function ReiterZaehler({ tab }: { tab: ReiterDef }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const reload = useReloadContext();
  const vorlage = typeof tab.count === 'string' ? tab.count : '';
  const wert = useResolvedTemplate(vorlage).trim();
  let text: string | null = null;
  if (tab.count === true) {
    const z = reiterZeilenzahl(tab.children ?? [], {
      hatQuelle: (id) => !!seitenElement(id)?.data_source,
      zeilen: (id) => reload.liveData[id] ?? reload.initialData?.[id],
      gescheitert: (id) => reload.elementErrors[id] !== undefined,
      gekappt: (id) => reload.truncated?.[id],
    });
    if (z) text = `${z.anzahl.toLocaleString(locale)}${z.mehr ? '+' : ''}`;
  } else if (vorlage.trim() !== '' && wert !== '' && !wert.includes('${')) {
    text = wert;
  }
  if (text === null) return null;
  const ton = zaehlerTon(text, tab.countTone);
  return (
    <span
      data-reiter-zaehler=""
      data-ton={ton ?? undefined}
      className={`${ZAEHLER} ${tonKlassen(ton ?? 'neutral').plakette}`}
    >
      {text}
      {ton && <span className="sr-only"> ({t(`elements.kachel.ton.${ton}`)})</span>}
    </span>
  );
}

/**
 * Tabbed container. Each tab holds a list of child element IDs (like `container`),
 * rendered via the shared ElementChild lookup. Only the active tab's children mount.
 *
 * **Generation 1** renders literally as before ADR 0483. **From generation 2** (ADR 0483): counter
 * on the tab, a bar that scrolls sideways instead of wrapping (with a hint at the edge, active tab
 * in view), 44 px hit area on tablet, operation via arrow keys with `tablist`/`tab`/`tabpanel`. The
 * height by the content shown is computed by the grid (`NACH_INHALT_ELEMENT_TYPES`).
 *
 * **In every generation**, because explicitly configured: `urlKey` — the tab can be chosen from
 * outside via the anchor of the address (`#reiter=maengel`), see `seiten-anker.ts`.
 */
export default function TabsElement({ element, appId, pageId }: ElementProps) {
  const cfg = element.config as unknown as TabsConfig;
  const reload = useReloadContext();
  const tabs = cfg.tabs ?? [];
  const urlKey =
    typeof cfg.urlKey === 'string' && NAME.test(cfg.urlKey.trim()) ? cfg.urlKey.trim() : null;
  const [active, setActive] = useState(
    () => (urlKey ? reiterIndex(tabs, ankerWert(window.location.hash, urlKey)) : null) ?? 0
  );
  const akzent = useAkzent();
  const gen2 = useOptikAb(2);
  // From look generation 2 the tab carries the card (ADR 0479) — its children then sit on it and
  // get none of their own (no card in the card).
  const karte = useAbschnittskarte(element);
  const rootRef = useRef<HTMLDivElement>(null);

  // The tabs for the anchor subscriber — it is registered only once per name, not on every render.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  /** A tab the person picks here: local, and — with a name — without a history entry in the anchor. */
  const waehle = useCallback(
    (index: number) => {
      setActive(index);
      if (!urlKey) return;
      const tab = tabsRef.current[index];
      if (!tab) return;
      ersetzeAnker(new URLSearchParams({ [urlKey]: reiterKennung(tab, index) }).toString());
    },
    [urlKey]
  );

  // From outside: a link `#<urlKey>=…` on this page, back/forward in the history. A value that no
  // tab knows leaves the tab where it is. Chosen from outside, the element moves into view.
  useEffect(() => {
    if (!urlKey) return;
    const folgen = () => {
      const index = reiterIndex(tabsRef.current, ankerWert(window.location.hash, urlKey));
      if (index === null) return;
      setActive(index);
      rootRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    };
    window.addEventListener('hashchange', folgen);
    window.addEventListener('popstate', folgen);
    return () => {
      window.removeEventListener('hashchange', folgen);
      window.removeEventListener('popstate', folgen);
    };
  }, [urlKey]);

  // If the page arrives with the anchor (link from another page, reload), the element is in view —
  // the browser itself jumps only to an `id`, and the anchor does not have one.
  useEffect(() => {
    if (!urlKey) return;
    if (reiterIndex(tabsRef.current, ankerWert(window.location.hash, urlKey)) === null) return;
    const rahmen = requestAnimationFrame(() =>
      rootRef.current?.scrollIntoView?.({ block: 'nearest' })
    );
    return () => cancelAnimationFrame(rahmen);
  }, [urlKey]);

  if (tabs.length === 0) {
    return (
      <Abschnittskarte karte={karte}>
        <div className="flex-1 flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg p-4">
          Tabs (leer) — Reiter in der Konfiguration anlegen
        </div>
      </Abschnittskarte>
    );
  }

  const aktiv = Math.min(active, tabs.length - 1);
  const current = tabs[aktiv];
  const childIds = current?.children ?? [];
  const fach = stapelFach(kindSpans(childIds), fachKinder(childIds));
  const fachId = `reiter-${element.id}-fach`;
  const tabId = (i: number) => `reiter-${element.id}-${i}`;

  return (
    <Abschnittskarte karte={karte}>
      <div ref={rootRef} className="h-full w-full flex flex-col">
        {gen2 ? (
          <ReiterLeiste
            tabs={tabs}
            aktiv={aktiv}
            onWaehle={waehle}
            tabId={tabId}
            fachId={fachId}
            aktivKlasse={akzent('reiterAktiv')}
            aufKarte={karte.aktiv}
          />
        ) : (
          <div className="flex gap-1 border-b border-gray-200 dark:border-gray-700">
            {tabs.map((tab, i) => (
              <button
                key={i}
                type="button"
                onClick={() => waehle(i)}
                className={`px-3 py-1.5 text-sm font-medium -mb-px border-b-2 transition-colors ${
                  i === aktiv
                    ? akzent('reiterAktiv')
                    : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                }`}
              >
                <TabLabel label={tab.label} />
              </button>
            ))}
          </div>
        )}
        {/* `px-0.5 pb-0.5`: the focus ring of a field (2 px) lies outside its border; without
          padding the scroll edge cut it off on the left, right and bottom (ADR 0371). */}
        <div
          className={`flex-1 ${fach.className} gap-2 px-0.5 pt-3 pb-0.5 min-h-0 overflow-auto`}
          {...(gen2 ? { role: 'tabpanel', id: fachId, 'aria-labelledby': tabId(aktiv) } : {})}
        >
          {childIds.length === 0 && (
            <div className="text-xs text-gray-400 dark:text-gray-500">
              Keine Elemente in diesem Reiter
            </div>
          )}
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
        </div>
      </div>
    </Abschnittskarte>
  );
}

/**
 * The hint at the edge of the bar: a gradient in the color of the background — the card (fallback
 * as in `abschnitt.tsx`) or, without a card, the page. As literals, because Tailwind only
 * generates what is written out.
 */
const VERLAUF = {
  karte: {
    links: 'bg-[linear-gradient(to_right,var(--abschnitt-flaeche,var(--surface))_45%,transparent)]',
    rechts: 'bg-[linear-gradient(to_left,var(--abschnitt-flaeche,var(--surface))_45%,transparent)]',
  },
  seite: {
    links:
      'bg-[linear-gradient(to_right,var(--seitengrund,var(--surface-sunken))_45%,transparent)]',
    rechts:
      'bg-[linear-gradient(to_left,var(--seitengrund,var(--surface-sunken))_45%,transparent)]',
  },
} as const;

/**
 * The tab bar from generation 2 (ADR 0483): one row that scrolls sideways instead of wrapping
 * labels — at the edge a gradient with an arrow while there is more beyond; the active tab is
 * scrolled into the visible part (only the bar, never the page). Arrow keys, Home and End switch
 * the tab (the WAI-ARIA practices "Tabs" pattern, with immediate selection — the content is loaded).
 */
function ReiterLeiste({
  tabs,
  aktiv,
  onWaehle,
  tabId,
  fachId,
  aktivKlasse,
  aufKarte,
}: {
  tabs: ReiterDef[];
  aktiv: number;
  onWaehle: (index: number) => void;
  tabId: (i: number) => string;
  fachId: string;
  aktivKlasse: string;
  aufKarte: boolean;
}) {
  // Focus ring per generation (ADR 0543) — generation 1 the raw accent as before.
  const akzentStelle = useAkzentStelle();
  const leisteRef = useRef<HTMLDivElement>(null);
  const reiterRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [rand, setRand] = useState({ links: false, rechts: false });

  const pruefeRand = useCallback(() => {
    const leiste = leisteRef.current;
    if (!leiste) return;
    const links = leiste.scrollLeft > 1;
    const rechts = leiste.scrollLeft + leiste.clientWidth < leiste.scrollWidth - 1;
    setRand((r) => (r.links === links && r.rechts === rechts ? r : { links, rechts }));
  }, []);

  useEffect(() => {
    const leiste = leisteRef.current;
    if (!leiste || typeof ResizeObserver === 'undefined') return;
    const beobachter = new ResizeObserver(pruefeRand);
    beobachter.observe(leiste);
    return () => beobachter.disconnect();
  }, [pruefeRand]);

  // The active tab sits entirely in the visible part, with room for the hint at the edge. Computed
  // instead of `scrollIntoView`: that scrolled the page too.
  useLayoutEffect(() => {
    const leiste = leisteRef.current;
    const reiter = reiterRefs.current[aktiv];
    if (leiste && reiter && leiste.scrollWidth > leiste.clientWidth) {
      const abstand = 32;
      const anfang = reiter.offsetLeft;
      const ende = anfang + reiter.offsetWidth;
      if (anfang - abstand < leiste.scrollLeft) leiste.scrollLeft = Math.max(0, anfang - abstand);
      else if (ende + abstand > leiste.scrollLeft + leiste.clientWidth)
        leiste.scrollLeft = ende + abstand - leiste.clientWidth;
    }
    pruefeRand();
  }, [aktiv, tabs.length, pruefeRand]);

  const taste = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = tabs.length;
    const ziel =
      e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : null;
    if (ziel === null) return;
    e.preventDefault();
    onWaehle(ziel);
    reiterRefs.current[ziel]?.focus();
  };

  // The gradient covers in the color of the background the bar sits on: card or page.
  const verlauf = VERLAUF[aufKarte ? 'karte' : 'seite'];

  return (
    <div className="relative shrink-0">
      {/* The baseline lies under the tabs; the stroke of the active one covers it. */}
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-edge" />
      <div
        ref={leisteRef}
        role="tablist"
        aria-orientation="horizontal"
        onScroll={pruefeRand}
        data-reiter-leiste=""
        className="relative flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, i) => (
          <button
            key={i}
            ref={(el) => {
              reiterRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={tabId(i)}
            aria-selected={i === aktiv}
            aria-controls={fachId}
            tabIndex={i === aktiv ? 0 : -1}
            onClick={() => onWaehle(i)}
            onKeyDown={(e) => taste(e, i)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 min-h-10 max-lg:min-h-11 pointer-coarse:min-h-11 text-sm font-medium border-b-2 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 ${akzentStelle('reiterFokus')} ${
              i === aktiv ? aktivKlasse : 'border-transparent text-content-muted hover:text-content'
            }`}
          >
            <TabLabel label={tab.label} />
            {tab.count !== undefined && tab.count !== false && <ReiterZaehler tab={tab} />}
          </button>
        ))}
      </div>
      {rand.links && (
        <div
          aria-hidden="true"
          data-reiter-rand="links"
          className={`pointer-events-none absolute inset-y-0 left-0 flex w-10 items-center justify-start text-content-subtle ${verlauf.links}`}
        >
          <ChevronLeft className="h-4 w-4" />
        </div>
      )}
      {rand.rechts && (
        <div
          aria-hidden="true"
          data-reiter-rand="rechts"
          className={`pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-end text-content-subtle ${verlauf.rechts}`}
        >
          <ChevronRight className="h-4 w-4" />
        </div>
      )}
    </div>
  );
}
