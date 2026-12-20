import { useFormatLocale } from '../../../lib/format-locale.js';
import type { ElementProps } from '../registry.js';
import { safeCssColor } from '@morfira/builder-shared';
import { thresholdColor, type Threshold } from '../thresholds.js';
import { formatKpiValue } from './kpi-format.js';
import { useEigeneKarte } from '../abschnitt.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import { useContext } from 'react';
import { PageContext } from '../../page-context/PageContextProvider.js';
import { formatCell, resolveRowTemplate } from '../table/formatters.js';
import { tonKlassen } from '../ton.js';
import Kachel from './Kachel.js';
import { kachelTon, kachelUnterzeile, kachelZiel, type KachelAngaben } from './kachel.js';

interface KpiConfig extends KachelAngaben {
  label: string;
  valueColumn?: string;
  prefix?: string;
  suffix?: string;
  /**
   * Cell format as in the table and per metric of the metric group (ADR 0496, C2): `money`,
   * `percent`, `number` … Without it the number stays as it was (`formatKpiValue`, ADR 0278) — a
   * tile without a format looks the same as before in every generation. `suffix: " €"` only appends a
   * character and knows no cents; `money` writes “12.340,50 €”.
   */
  formatter?: { type?: string; params?: Record<string, unknown> };
  trendColumn?: string;
  trendFormat?: 'percent' | 'absolute';
  /** Threshold with `color` (digit color, existing) and/or `tone` (ADR 0484). */
  thresholds?: Array<Threshold | { value: number; tone: string; color?: string }>;
}

export default function KpiElement({ element, initialData }: ElementProps) {
  const { locale } = useFormatLocale();
  const formatValue = (n: number) => formatKpiValue(n, locale);
  const config = element.config as unknown as KpiConfig;
  const generation = useOptikGeneration();
  // Without a page context (preview, tests) the target stays as it is.
  const ctx = useContext(PageContext);
  // The element's own card — from look generation 2 on, from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const row = (initialData[0] ?? {}) as Record<string, unknown>;

  const valueColumn = config.valueColumn ?? 'value';
  const rawValue = row[valueColumn];
  const numValue = typeof rawValue === 'number' ? rawValue : parseFloat(String(rawValue ?? '0'));

  // Without a threshold hit, no inline color: it overrode the dark variant, and the number
  // stood dark on dark (ADR 0348). Only thresholds with `color` color the digits.
  const farbSchwellen = (config.thresholds ?? []).filter(
    (s): s is Threshold => typeof (s as Threshold).color === 'string'
  );
  const valueColor = thresholdColor(numValue, farbSchwellen, '');
  // An empty type (choice “—” in the editor) is not a format.
  const format = config.formatter?.type ? config.formatter : undefined;
  const wertText = format
    ? formatCell(Number.isFinite(numValue) ? numValue : rawValue, format as never, {
        locale: locale,
        row,
        rowIndex: 0,
        generation,
      })
    : formatValue(numValue);

  const hasTrend = !!config.trendColumn && row[config.trendColumn] !== undefined;
  const trendRaw = hasTrend ? parseFloat(String(row[config.trendColumn!])) : 0;
  const trendPositive = trendRaw >= 0;
  const trendText = (
    <>
      {trendPositive ? '▲' : '▼'}&nbsp;
      {config.trendFormat === 'percent'
        ? `${Math.abs(trendRaw).toFixed(1)} %`
        : formatValue(Math.abs(trendRaw))}
    </>
  );
  const trend = !hasTrend ? undefined : generation >= 2 ? (
    <span
      className={`text-sm font-medium tabular-nums ${tonKlassen(trendPositive ? 'gut' : 'kritisch').schrift}`}
    >
      {trendText}
    </span>
  ) : (
    <span
      className={`text-sm font-medium mb-0.5 ${trendPositive ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}
    >
      {trendText}
    </span>
  );

  return (
    <Kachel
      generation={generation}
      art="kpi"
      label={config.label}
      wert={
        <>
          {config.prefix}
          {wertText}
          {config.suffix}
        </>
      }
      wertFarbe={safeCssColor(valueColor)}
      trend={trend}
      unterzeile={kachelUnterzeile(config, row, valueColumn, formatValue)}
      icon={config.icon}
      ton={kachelTon(numValue, config)}
      ziel={kachelZiel(config.url, (s) => {
        const mitZeile = resolveRowTemplate(s, row);
        return ctx ? ctx.resolve(mitZeile) : mitZeile;
      })}
      flaeche={karte.flaeche}
      attribut={karte.attribut}
      mitKarte={karte.aktiv}
    />
  );
}
