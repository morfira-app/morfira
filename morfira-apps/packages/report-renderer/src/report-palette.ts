import {
  NEUTRAL_RAMPS,
  bestContrastOn,
  resolveAppearance,
  toComparableHex,
  type Appearance,
} from '@morfira/builder-shared';

/**
 * The appearance on paper (ADR 0096).
 *
 * **Always the light resolution, regardless of the app's color scheme.** A report is paper, and
 * paper is white — the same reasoning with which `docs/DARK-MODE.md` already lists the report preview
 * as a documented exception. A dark sheet would not be an adaptation but a
 * false statement about the result.
 *
 * **And always hex, never oklch:** The neutral series exist as oklch, `@react-pdf/renderer`
 * does not understand that. Conversion uses the same helper that the contrast guard uses
 * (`oklchToHex`, ADR 0093) — it earns its keep a second time here.
 */

export interface ReportPalette {
  /** Accent — headings, KPI values, first chart color. */
  accent: string;
  /** Text on the accent surface. */
  accentContrast: string;
  /** Header row of the table. */
  headerFill: string;
  headerText: string;
  /** Zebra stripes of the table (`null` = off). */
  zebra: string | null;
  /** Footer/totals row of the table. */
  footerFill: string;
  text: string;
  muted: string;
  border: string;
  /** Line height in pt, from the density. */
  rowPadding: number;
  fontFamily?: string;
}

/** The default — exactly the values the blocks had hard-wired up to ADR 0096. */
export const DEFAULT_REPORT_PALETTE: ReportPalette = {
  accent: '#2563eb',
  accentContrast: '#ffffff',
  headerFill: '#1f2937',
  headerText: '#ffffff',
  zebra: '#f3f4f6',
  footerFill: '#e5e7eb',
  text: '#111827',
  muted: '#6b7280',
  border: '#e5e7eb',
  rowPadding: 4,
};

const DICHTE_PT: Record<string, number> = { compact: 2, normal: 4, comfortable: 6 };

/**
 * Builds the paper palette from the cascade. Without a configured appearance exactly the
 * default comes out — a report without a theme prints as before.
 */
export function reportPalette(
  instance?: Appearance | undefined,
  app?: Appearance | undefined
): ReportPalette {
  const a = resolveAppearance(instance, app);
  if (Object.keys(a).length === 0) return DEFAULT_REPORT_PALETTE;

  const reihe = NEUTRAL_RAMPS[a.neutral ?? 'gray'];
  const hex = (wert: string | undefined, ersatz: string) => toComparableHex(wert) ?? ersatz;
  const accent = hex(a.accent, DEFAULT_REPORT_PALETTE.accent);

  // The zebra follows the app's table setting; on paper without opacity, because a
  // semi-transparent stripe comes out differently in a PDF depending on the viewer.
  const zebraAn = a.table?.zebra ? a.table.zebra === 'rows' : DEFAULT_REPORT_PALETTE.zebra !== null;
  const dichte = a.table?.density ?? a.density ?? 'normal';

  return {
    accent,
    // On paper the accent surface carries the same computed counter color as on screen.
    accentContrast: bestContrastOn(accent),
    headerFill: hex(reihe[800], DEFAULT_REPORT_PALETTE.headerFill),
    headerText: '#ffffff',
    zebra: zebraAn ? hex(reihe[100], DEFAULT_REPORT_PALETTE.zebra!) : null,
    footerFill: hex(reihe[200], DEFAULT_REPORT_PALETTE.footerFill),
    text: hex(reihe[900], DEFAULT_REPORT_PALETTE.text),
    muted: hex(reihe[500], DEFAULT_REPORT_PALETTE.muted),
    border: hex(reihe[200], DEFAULT_REPORT_PALETTE.border),
    rowPadding: DICHTE_PT[dichte] ?? DEFAULT_REPORT_PALETTE.rowPadding,
    ...(a.fontFamily ? { fontFamily: a.fontFamily } : {}),
  };
}
