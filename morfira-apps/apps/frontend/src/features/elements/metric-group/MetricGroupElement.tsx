import { useContext, useRef } from 'react';
import { useFormatLocale } from '../../../lib/format-locale.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import { formatCell, resolveRowTemplate } from '../table/formatters.js';
import { safeCssColor } from '@morfira/builder-shared';
import { thresholdColor, type Threshold } from '../thresholds.js';
import { metricGridTemplate } from './metric-grid.js';
import { formatKpiValue } from '../kpi/kpi-format.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import { PageContext } from '../../page-context/PageContextProvider.js';
import { useElementWidth } from '../table/use-element-width.js';
import Kachel from '../kpi/Kachel.js';
import {
  kachelTon,
  kachelUnterzeile,
  kachelZiel,
  kennzahlenSpalten,
  type KachelAngaben,
} from '../kpi/kachel.js';

interface MetricDef extends KachelAngaben {
  label: string;
  column: string;
  prefix?: string;
  suffix?: string;
  /**
   * Cell format as in the table (O7/O9).
   *
   * `suffix: " $"` is not a currency format: it appends a character without grouping the number
   * or fixing the decimals. Whoever shows costs wants `1.234,56 $` — not `1234.5678 $`.
   */
  formatter?: { type: string; params?: Record<string, unknown> };
  /** Threshold with `color` (digit color, existing) and/or `tone` (ADR 0484). */
  thresholds?: Array<Threshold | { value: number; tone: string; color?: string }>;
}

interface MetricGroupConfig {
  metrics?: MetricDef[];
  columns?: number;
  /** Index of the data row to read metric columns from (default 0). */
  rowIndex?: number;
}

function formatValue(value: unknown, locale: string): { text: string; num: number } {
  const num = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  if (!Number.isFinite(num)) return { text: String(value ?? '—'), num: 0 };
  return { text: formatKpiValue(num, locale), num };
}

/** Gap between the tiles (`gap-3`, px) — the same one the grid accounts for. */
const LUECKE = 12;

/**
 * A compact grid of mini-KPIs read from a single data row — one tile per
 * configured metric (label + column). Complements the single-value `kpi` element.
 *
 * Per metric the same entries as on the tile (ADR 0484): icon, subtitle, tone (also from thresholds),
 * click target. **From look generation 2 on** the tiles are those of the second version, and the row wraps
 * by the width **of the element** (4 → 2 → 1, `kennzahlenSpalten`) — `columns` used to apply to every
 * width; on the tablet four tiles stood there with truncated labels (spike G3).
 */
export default function MetricGroupElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as MetricGroupConfig;
  // Every tile is a card — from look generation 2 on, from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const generation = useOptikGeneration();
  const ctx = useContext(PageContext);
  const { locale } = useFormatLocale();
  const rasterRef = useRef<HTMLDivElement | null>(null);
  const breite = useElementWidth(rasterRef, generation >= 2);
  const row = (initialData[config.rowIndex ?? 0] ?? {}) as Record<string, unknown>;
  const metrics = config.metrics ?? [];
  const cols = config.columns ?? Math.min(metrics.length || 1, 4);

  if (metrics.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 p-4 text-center">
        Metrik-Gruppe — Metriken (Label + Spalte) in der Konfiguration setzen
      </div>
    );
  }

  const zahl = (n: number) => formatKpiValue(n, locale);
  const aufloesen = (s: string) => {
    const mitZeile = resolveRowTemplate(s, row);
    return ctx ? ctx.resolve(mitZeile) : mitZeile;
  };
  const raster =
    generation >= 2
      ? {
          className: 'h-full grid gap-3',
          style: {
            gridTemplateColumns: `repeat(${kennzahlenSpalten(cols, breite, LUECKE)}, minmax(0, 1fr))`,
          },
        }
      : {
          className: 'h-full grid gap-3',
          style: { gridTemplateColumns: metricGridTemplate(cols) },
        };

  return (
    <div ref={rasterRef} className={raster.className} style={raster.style}>
      {metrics.map((metric, i) => {
        const roh = row[metric.column];
        const { text, num } = formatValue(roh, locale);
        // As with the KPI: color only on a threshold hit, otherwise that of the theme (ADR 0348).
        const farbSchwellen = (metric.thresholds ?? []).filter(
          (s): s is Threshold => typeof (s as Threshold).color === 'string'
        );
        const color = thresholdColor(num, farbSchwellen, '');
        return (
          <Kachel
            key={i}
            generation={generation}
            art="gruppe"
            label={metric.label}
            wert={
              <>
                {metric.prefix}
                {metric.formatter
                  ? formatCell(roh, metric.formatter as never, {
                      locale: locale,
                      row,
                      rowIndex: config.rowIndex ?? 0,
                      generation,
                    })
                  : text}
                {metric.suffix}
              </>
            }
            wertFarbe={safeCssColor(color)}
            unterzeile={kachelUnterzeile(metric, row, metric.column, zahl)}
            icon={metric.icon}
            ton={kachelTon(num, metric)}
            ziel={kachelZiel(metric.url, aufloesen)}
            flaeche={karte.flaeche}
            attribut={karte.attribut}
            mitKarte={karte.aktiv}
          />
        );
      })}
    </div>
  );
}
