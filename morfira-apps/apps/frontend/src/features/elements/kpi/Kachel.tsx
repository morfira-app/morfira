import { useContext, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { Ton } from '@morfira/builder-shared';
import Icon from '../../icons/Icon.js';
import { PageContext } from '../../page-context/PageContextProvider.js';
import { springeZuAnker } from '../../page-viewer/seiten-anker.js';
import { useAkzent } from '../akzent.js';
import { TON_ZEICHEN, kachelFlaeche, tonKlassen, tonMitFlaeche } from '../ton.js';
import type { KachelZielArt } from './kachel.js';

/**
 * A tile — a metric with label, optionally icon, subtitle, tone and click target (ADR 0484).
 *
 * `KpiElement` and `MetricGroupElement` render their tiles through this, in both generations:
 *
 * - **Generation 1** — literally the previous markup (label `text-sm`/`text-xs` gray, number
 *   `text-3xl`/`text-2xl` bold). New and only when set: the subtitle and the click target (then
 *   the tile is a link with hover, focus ring and arrow). Icon and tone have no effect.
 * - **Generation 2** — the tile from the mockup: header row with icon square, label, tone mark and
 *   arrow; the number in the tile size of the style; the subtitle on a single line. Colors from
 *   tokens; for critical/warning the tone tints the surface and sets an edge (`ton.ts`).
 *
 * **Long labels and subtitles do not wrap** — one line with an ellipsis, the full text in the
 * `title`. That way the tiles of a row are built the same, equally tall, and the numbers sit on
 * one line (in the mockup, subtitles wrapped onto two lines).
 */
export interface KachelProps {
  generation: number;
  /** `kpi` (large tile) or `gruppe` (tile of the metric group) — generation 1 only. */
  art: 'kpi' | 'gruppe';
  label: string;
  /** The number including prefix/suffix, fully formatted. */
  wert: ReactNode;
  /** Free color of the number from a threshold with `color` (existing) — already checked. */
  wertFarbe: string | null;
  trend?: ReactNode;
  unterzeile: string | null;
  icon: string | undefined;
  ton: Ton | null;
  ziel: { href: string; art: KachelZielArt } | null;
  /** The surface of the card (`useEigeneKarte`) — empty without a card. */
  flaeche: string;
  /** The marker of the section card on the root element. */
  attribut: Record<string, string | undefined>;
  /** Does the tile have a card? Only then does the tone tint the surface. */
  mitKarte: boolean;
  /** Additional classes on the root element (height in the grid). */
  className?: string;
  /** The root node as the measuring point of the checks. */
  testId?: string;
}

export default function Kachel(props: KachelProps) {
  const { generation, ziel } = props;
  const inhalt = generation >= 2 ? <InhaltGen2 {...props} /> : <InhaltGen1 {...props} />;
  const basis = generation >= 2 ? gen2Klassen(props) : gen1Klassen(props);
  if (!ziel) {
    return (
      <div className={basis} {...props.attribut} data-testid={props.testId}>
        {inhalt}
      </div>
    );
  }
  return (
    <KachelVerweis {...props} ziel={ziel} basis={basis}>
      {inhalt}
    </KachelVerweis>
  );
}

/**
 * The tile with a click target: a link across the whole surface — reachable by keyboard (Tab, Enter),
 * with focus ring in the accent, hover and arrow. A component of its own, so that the router and the
 * page context are only needed where there is a target.
 */
function KachelVerweis({
  basis,
  children,
  ...props
}: KachelProps & {
  ziel: NonNullable<KachelProps['ziel']>;
  basis: string;
  children: ReactNode;
}) {
  const { generation, ziel } = props;
  const akzent = useAkzent();
  const folgeZiel = useZielFolgen(ziel);
  const hover =
    generation >= 2
      ? 'cursor-pointer transition-[box-shadow,border-color] hover:[border-color:var(--edge-strong)] hover:shadow-[var(--kachel-schatten-hover,0_1px_3px_rgb(28_25_23/0.10))]'
      : 'cursor-pointer transition-shadow hover:shadow-md';
  return (
    <a
      href={ziel.href}
      onClick={folgeZiel}
      className={`group ${basis} ${hover} ${akzent('fokusSichtbar')}`}
      {...props.attribut}
      data-kachel-ziel={ziel.art}
      data-testid={props.testId}
    >
      {children}
      {generation < 2 && (
        <ChevronRight
          aria-hidden
          className="absolute right-3 top-3 h-4 w-4 text-gray-400 transition-transform group-hover:translate-x-0.5 dark:text-gray-500"
        />
      )}
    </a>
  );
}

/**
 * What a click (or Enter — a link triggers `click` on Enter) on a tile with a target does. With the
 * Ctrl/Shift/Meta key held or the middle button, it is left to the browser (new tab).
 */
function useZielFolgen(ziel: NonNullable<KachelProps['ziel']>) {
  const navigate = useNavigate();
  const ctx = useContext(PageContext);
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (ziel.art === 'extern') return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    if (ziel.art === 'anker' || !ctx) {
      if (ziel.art === 'anker') springeZuAnker(ziel.href);
      return;
    }
    // The same route as the button and the UI rule `navigate`: path through the router, pure parameters (`?x=1`)
    // raw on the same page (ADR 0132/0136). The target is already resolved and contains no `${`.
    // Loaded only on click: the action route drags in the API client, which a tile without a target
    // (and every preview) does not need.
    void import('../element-action.js').then(({ executeElementAction }) =>
      executeElementAction(
        { type: 'navigate', url: ziel.href },
        { ctx, navigate: (o) => navigate(o as never) }
      )
    );
  };
}

// ── Generation 1: the previous markup ──────────────────────────────────────────────────────────

/** The root in generation 1 — literally as before ADR 0484 (`KpiElement`, `MetricGroupElement`). */
function gen1Klassen(p: KachelProps): string {
  const rand = p.ziel ? ' relative block' : '';
  return p.art === 'kpi'
    ? `h-full flex flex-col justify-center px-5 py-4 ${p.flaeche}${rand}`
    : `flex flex-col justify-center px-4 py-3 ${p.flaeche}${rand}`;
}

function InhaltGen1(p: KachelProps) {
  const farbe = p.wertFarbe ? { color: p.wertFarbe } : {};
  if (p.art === 'gruppe') {
    return (
      <>
        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 truncate">
          {p.label}
        </p>
        <span
          className="text-2xl font-bold leading-none text-gray-900 dark:text-gray-100"
          style={farbe}
        >
          {p.wert}
        </span>
        {p.unterzeile !== null && (
          <p
            className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400"
            title={p.unterzeile}
            data-kachel-unterzeile=""
          >
            {p.unterzeile}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">{p.label}</p>
      <div className="flex items-end gap-3">
        <span
          className="text-3xl font-bold leading-none text-gray-900 dark:text-gray-100"
          style={farbe}
        >
          {p.wert}
        </span>
        {p.trend}
      </div>
      {p.unterzeile !== null && (
        <p
          className="mt-1.5 truncate text-sm text-gray-500 dark:text-gray-400"
          title={p.unterzeile}
          data-kachel-unterzeile=""
        >
          {p.unterzeile}
        </p>
      )}
    </>
  );
}

// ── Generation 2: the tile from the mockup ─────────────────────────────────────────────────────

/**
 * Style tokens of the tile (fallback = “sachlich” (plain); “weich” (soft) is set by the style control, ADR 0488 — values in
 * `STIL_TOKENS`, `@morfira/builder-shared`): `--kachel-zahl-groesse` 26px (soft 30px),
 * `--kachel-zahl-gewicht` 600, `--kachel-zeichen-rundung` = `--bedienelement-rundung` (soft: a circle,
 * as in the mockup), `--kachel-schatten-hover` light shadow; plus `--ton-toenung`/`--ton-kante`
 * (ton.ts) and `--kachel-innenabstand` (inner padding of the card — in “soft” 20 px all around, since the tile from
 * generation 2 on grows with its content instead of being cut off at the grid cell, ADR 0495; before, 16 px
 * top/bottom, ADR 0488).
 */
export const KACHEL_TOKENS = [
  { name: '--kachel-zahl-groesse', rueckfall: '26px', bedeutung: 'Schriftgröße der Kachelzahl' },
  { name: '--kachel-zahl-gewicht', rueckfall: '600', bedeutung: 'Schriftgewicht der Kachelzahl' },
  {
    name: '--bedienelement-rundung',
    rueckfall: '4px',
    bedeutung: 'Rückfall der Rundung des Icon-Quadrats (gemeinsam mit den Knöpfen, ADR 0482)',
  },
  {
    name: '--kachel-zeichen-rundung',
    rueckfall: 'var(--bedienelement-rundung,4px)',
    bedeutung: 'Rundung des Icon-Quadrats — „weich“: Kreis (ADR 0488)',
  },
  {
    name: '--kachel-schatten-hover',
    rueckfall: '0 1px 3px rgb(28 25 23/0.10)',
    bedeutung: 'Schatten einer Kachel mit Klickziel unter dem Zeiger',
  },
  {
    name: '--kachel-innenabstand',
    rueckfall: 'var(--abschnitt-innenabstand,16px)',
    bedeutung: 'Innenabstand der Kachel — der der Karte, seit sie mit dem Inhalt wächst (ADR 0495)',
  },
  { name: '--ton-toenung', rueckfall: '7%', bedeutung: 'Anteil der Tonfarbe an der Fläche' },
  { name: '--ton-kante', rueckfall: '3px', bedeutung: 'Breite der Tonkante links' },
] as const;

function gen2Klassen(p: KachelProps): string {
  return [
    'relative flex h-full min-w-0 flex-col justify-center gap-1 overflow-hidden',
    'p-[var(--kachel-innenabstand,var(--abschnitt-innenabstand,16px))]',
    p.mitKarte ? kachelFlaeche(p.flaeche, p.ton) : p.flaeche,
    p.className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}

function InhaltGen2(p: KachelProps) {
  const { t } = useTranslation();
  const klassen = p.ton ? tonKlassen(p.ton) : null;
  const Zeichen = p.ton && p.ton !== 'neutral' ? TON_ZEICHEN[p.ton] : null;
  const eigenesIcon = typeof p.icon === 'string' && p.icon.includes(':') ? p.icon : null;
  // Without an icon of its own, the square carries the tone's mark; with an icon of its own, the mark sits next to
  // the number (not in the header row — there it cost the label its space on the tablet). The
  // meaning never hangs on color alone.
  const quadrat = eigenesIcon !== null || Zeichen !== null;
  const zeichenKlein = eigenesIcon !== null && Zeichen !== null;
  const farbe = p.wertFarbe ? { color: p.wertFarbe } : {};
  return (
    <>
      {p.ton && p.mitKarte && tonMitFlaeche(p.ton) && (
        <span
          aria-hidden
          data-kachel-kante=""
          className={`absolute inset-y-0 left-0 w-[var(--ton-kante,3px)] ${tonKlassen(p.ton).kante}`}
        />
      )}
      <div
        className={`flex min-w-0 items-center gap-2.5 text-[13.5px] font-medium leading-5 text-content-muted ${quadrat ? 'min-h-8' : ''}`}
      >
        {quadrat && (
          <span
            aria-hidden
            data-kachel-icon=""
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-[var(--kachel-zeichen-rundung,var(--bedienelement-rundung,4px))] ${
              klassen?.zeichen ?? 'bg-surface-muted text-content-muted'
            }`}
          >
            {eigenesIcon !== null ? (
              <Icon value={eigenesIcon} className="h-4 w-4" />
            ) : (
              Zeichen && <Zeichen className="h-4 w-4" />
            )}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate" title={p.label}>
          {p.ton && p.ton !== 'neutral' && (
            <span className="sr-only">{t(`elements.kachel.ton.${p.ton}`)}: </span>
          )}
          {p.label}
        </span>
        {p.ziel && (
          <ChevronRight
            aria-hidden
            className="h-4 w-4 shrink-0 text-content-faint transition-transform group-hover:translate-x-0.5 group-hover:text-[color:var(--accent-text)]"
          />
        )}
      </div>
      <div className="mt-1.5 flex min-w-0 items-baseline gap-2">
        <span
          data-kachel-zahl=""
          className="truncate text-[length:var(--kachel-zahl-groesse,26px)] [font-weight:var(--kachel-zahl-gewicht,600)] leading-[1.1] tracking-[-0.01em] tabular-nums text-content"
          style={farbe}
        >
          {p.wert}
        </span>
        {zeichenKlein && Zeichen && (
          <Zeichen
            aria-hidden
            data-kachel-zeichen=""
            className={`h-[18px] w-[18px] shrink-0 self-center ${klassen?.schrift ?? ''}`}
          />
        )}
        {p.trend}
      </div>
      {p.unterzeile !== null && (
        <p
          className="truncate text-[13px] leading-[1.4] text-content-muted"
          title={p.unterzeile}
          data-kachel-unterzeile=""
        >
          {p.unterzeile}
        </p>
      )}
    </>
  );
}
