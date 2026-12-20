import type { ReactNode } from 'react';
import { useFormatLocale } from '../../../lib/format-locale.js';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  type PieLabelRenderProps,
} from 'recharts';
import { DIAGRAMM_REIHEN, diagrammReihe } from '@morfira/builder-shared';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import type { ElementProps } from '../registry.js';
import ElementTitle from '../ElementTitle.js';
import { Abschnittskarte, useAbschnittskarte } from '../abschnitt.js';
import EmptyState, { emptyReason } from '../EmptyState.js';
import { diagrammBeschriftungen, type ChartLabelFormat } from './chart-achse.js';
import ChartLegendContent from '../../shared/ChartLegendContent.js';

interface DatasetDef {
  field: string;
  label: string;
  color?: string;
}

interface ChartConfig {
  /** Heading in the element (O14) — spares a `markdown` element next to it. */
  title?: string;
  chartType: 'bar' | 'line' | 'pie' | 'doughnut';
  labelColumn: string;
  datasetColumns: DatasetDef[];
  options?: {
    stacked?: boolean;
    legend?: boolean;
    colors?: string[];
    /**
     * Label of the axis (ADR 0457): `auto` (default) formats only if all values are strict
     * ISO 8601; `date`/`datetime`/`time` explicitly; `none` raw.
     */
    labelFormat?: ChartLabelFormat;
  };
}

const DEFAULT_COLORS = [
  '#6366f1',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
  '#f97316',
  '#14b8a6',
];

/**
 * The series from look generation 2 (ADR 0475): the chart tokens of the appearance —
 * `--chart-1` is the accent, `--chart-2` a neutral tone, then companion colors that do not come
 * too close to the accent (`diagrammReihe`). They are set per color scheme on the wrapper. Without an accent of the app
 * they are missing, and the same series applies to the platform's default accent (the blue of the buttons).
 */
const VORGABE_REIHE = diagrammReihe('#2563eb', 'gray', 'light');
const AKZENT_REIHE = Array.from(
  { length: DIAGRAMM_REIHEN },
  (_, i) => `var(--chart-${i + 1},${VORGABE_REIHE[i] ?? '#2563eb'})`
);

/**
 * The colors of the series (pure, so the specification stays testable): Explicitly set colors
 * win (`options.colors`; per series `color` still wins over that), otherwise from look generation 2
 * the series from the accent, in generation 1 the previous fixed palette.
 */
export function diagrammFarben(gesetzt: string[] | undefined, generation: number): string[] {
  return gesetzt ?? (generation >= 2 ? AKZENT_REIHE : DEFAULT_COLORS);
}

type ChartRow = Record<string, unknown>;
/** `name` stands on the axis, `titel` in the tooltip (for points in time always with the date, ADR 0459). */
type PlotRow = Record<string, unknown> & { name: string; titel: string };

const CONTAINER_PROPS = { width: '100%', height: '100%' } as const;
const AXIS_TICK = { tick: { fontSize: 12 } } as const;
const GRID_STYLE = { strokeDasharray: '3 3', stroke: '#f0f0f0' } as const;

/**
 * Grid, axes, tooltip and legend from look generation 2 (ADR 0495) — from
 * the tokens of the series instead of fixed light values. The grid `#f0f0f0` stood in the dark as an almost white
 * line on the dark card, axis text and line `#666` were barely readable there, the tooltip was
 * a white surface and the hover bar light gray. Now: grid `--edge` (quiet, behind the data),
 * axes `--content-subtle`/`--edge-strong`, tooltip on the card surface, legend text in text color
 * (the color is carried by the symbol in front of it, not the text). SVG attributes take `var()` like CSS.
 */
export const DIAGRAMM_G2 = {
  gitter: { strokeDasharray: '3 3', stroke: 'var(--edge)' },
  achse: {
    tick: { fontSize: 12, fill: 'var(--content-subtle)' },
    axisLine: { stroke: 'var(--edge-strong)' },
    tickLine: { stroke: 'var(--edge-strong)' },
  },
  tooltip: {
    contentStyle: {
      background: 'var(--surface)',
      border: '1px solid var(--edge)',
      borderRadius: 'var(--bedienelement-rundung,4px)',
      color: 'var(--content)',
    },
    labelStyle: { color: 'var(--content)' },
  },
  cursorBalken: { fill: 'var(--surface-muted)' },
  cursorLinie: { stroke: 'var(--edge-strong)' },
} as const;

/** Legend text in text color instead of series color (from generation 2). */
function legendenText(wert: unknown) {
  return <span className="text-content-muted">{String(wert)}</span>;
}
/** The line at the day change of a time-of-day axis — readable light and dark (ADR 0459). */
const TAGESWECHSEL_FARBE = '#94a3b8';

/** The tooltip reads the full text of the point, not the shortened axis label. */
function tooltipTitel(label: unknown, payload: ReadonlyArray<{ payload?: unknown }>): string {
  const zeile = payload[0]?.payload as Partial<PlotRow> | undefined;
  return typeof zeile?.titel === 'string' ? zeile.titel : String(label ?? '');
}

function pieLabel(props: PieLabelRenderProps): string {
  const name = String(props.name ?? '');
  const pct = typeof props.percent === 'number' ? (props.percent * 100).toFixed(0) : '0';
  return `${name} ${pct} %`;
}

export default function ChartElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as ChartConfig;
  const { locale } = useFormatLocale();
  const data = initialData as ChartRow[];
  const generation = useOptikGeneration();
  const g2 = generation >= 2;
  const colors = diagrammFarben(config.options?.colors, generation);
  const gitter = g2 ? DIAGRAMM_G2.gitter : GRID_STYLE;
  const achse = g2 ? DIAGRAMM_G2.achse : AXIS_TICK;
  const showLegend = config.options?.legend !== false;
  const legende = showLegend ? (
    g2 ? (
      <Legend content={ChartLegendContent} formatter={legendenText} />
    ) : (
      <Legend content={ChartLegendContent} />
    )
  ) : null;
  const stacked = config.options?.stacked;
  // From look generation 2 the chart stands on the section card (ADR 0479).
  const karte = useAbschnittskarte(element);

  // Speaking empty state instead of “Keine Daten vorhanden.” — the sentence also stood here as a
  // German literal bypassing i18n (rule 14).
  if (data.length === 0) {
    return (
      <Abschnittskarte karte={karte}>
        <EmptyState reason={emptyReason(element)} element={element} />
      </Abschnittskarte>
    );
  }

  /** Every chart type returns through this — so the heading stands exactly once in the code. */
  const mitTitel = (inhalt: ReactNode) =>
    karte.aktiv ? (
      // In the card: title row on top, the chart takes the rest — otherwise it would protrude by the height of the
      // title out of the card (the card clips instead of scrolling).
      <Abschnittskarte karte={karte}>
        {config.title ? <ElementTitle>{config.title}</ElementTitle> : null}
        <div className="min-h-0 flex-1">{inhalt}</div>
      </Abschnittskarte>
    ) : (
      <>
        {config.title ? <ElementTitle>{config.title}</ElementTitle> : null}
        {inhalt}
      </>
    );

  // One formatter for axis and tooltip (ADR 0457); for times of day the axis names the date only on the
  // first value and at the day change, the tooltip always (ADR 0459).
  const beschriftung = diagrammBeschriftungen(
    data.map((row) => row[config.labelColumn]),
    config.options?.labelFormat,
    locale
  );
  const chartData: PlotRow[] = data.map((row, i) => ({
    name: beschriftung.achse[i] ?? '',
    titel: beschriftung.tooltip[i] ?? '',
    ...Object.fromEntries(
      config.datasetColumns.map((ds) => [ds.field, Number(row[ds.field] ?? 0)])
    ),
  }));

  // Times of day (ADR 0459): The first label carries the date — `preserveStart` keeps it when the
  // axis thins out. Every day change gets a line with the date, even if its
  // label falls victim to the thinning.
  const zeitAchse = beschriftung.feinheit === 'time';
  const xAchse = (
    <XAxis
      dataKey="name"
      {...achse}
      {...(zeitAchse ? { interval: 'preserveStart' as const } : {})}
    />
  );
  const tageslinien = beschriftung.tageswechsel.map((w) => (
    <ReferenceLine
      key={`tag-${w.index}`}
      x={beschriftung.achse[w.index] ?? ''}
      stroke={TAGESWECHSEL_FARBE}
      strokeDasharray="4 3"
      label={{ value: w.datum, position: 'insideTopLeft', fontSize: 11, fill: TAGESWECHSEL_FARBE }}
    />
  ));

  if (config.chartType === 'pie' || config.chartType === 'doughnut') {
    const firstDs = config.datasetColumns[0];
    // A pie chart has no axis: Its legend needs the full text, otherwise two
    // “09:00” of different days would stand next to each other.
    const pieData = chartData.map((d) => ({
      name: d.titel,
      value: firstDs ? Number(d[firstDs.field]) : 0,
    }));

    return mitTitel(
      <ResponsiveContainer {...CONTAINER_PROPS}>
        <PieChart>
          <Pie
            data={pieData}
            dataKey="value"
            nameKey="name"
            innerRadius={config.chartType === 'doughnut' ? '55%' : '0%'}
            outerRadius="80%"
            label={pieLabel}
          >
            {pieData.map((_, idx) => (
              <Cell key={idx} fill={colors[idx % colors.length] ?? '#6366f1'} />
            ))}
          </Pie>
          {g2 ? <Tooltip {...DIAGRAMM_G2.tooltip} /> : <Tooltip />}
          {legende}
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (config.chartType === 'line') {
    return mitTitel(
      <ResponsiveContainer {...CONTAINER_PROPS}>
        <LineChart data={chartData}>
          <CartesianGrid {...gitter} />
          {xAchse}
          <YAxis {...achse} />
          {g2 ? (
            <Tooltip
              labelFormatter={tooltipTitel}
              {...DIAGRAMM_G2.tooltip}
              cursor={DIAGRAMM_G2.cursorLinie}
            />
          ) : (
            <Tooltip labelFormatter={tooltipTitel} />
          )}
          {legende}
          {tageslinien}
          {config.datasetColumns.map((ds, idx) => (
            <Line
              key={ds.field}
              type="monotone"
              dataKey={ds.field}
              name={ds.label}
              stroke={ds.color ?? colors[idx % colors.length] ?? '#6366f1'}
              dot={false}
              strokeWidth={2}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    );
  }

  // Bar chart (default)
  return mitTitel(
    <ResponsiveContainer {...CONTAINER_PROPS}>
      <BarChart data={chartData}>
        <CartesianGrid {...gitter} />
        {xAchse}
        <YAxis {...achse} />
        {g2 ? (
          <Tooltip
            labelFormatter={tooltipTitel}
            {...DIAGRAMM_G2.tooltip}
            cursor={DIAGRAMM_G2.cursorBalken}
          />
        ) : (
          <Tooltip labelFormatter={tooltipTitel} />
        )}
        {legende}
        {tageslinien}
        {config.datasetColumns.map((ds, idx) => (
          <Bar
            key={ds.field}
            dataKey={ds.field}
            name={ds.label}
            fill={ds.color ?? colors[idx % colors.length] ?? '#6366f1'}
            {...(stacked ? { stackId: 'stack' } : {})}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
