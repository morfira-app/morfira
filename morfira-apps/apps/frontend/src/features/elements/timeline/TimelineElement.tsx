import { istTon, safeCssColor, type Ton } from '@morfira/builder-shared';
import type { ElementProps } from '../registry.js';
import EmptyState, { emptyReason } from '../EmptyState.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import { useEigeneKarte } from '../abschnitt.js';
import { tonKlassen } from '../ton.js';
import { currentFormatLocale } from '../../../lib/format-locale.js';

interface TimelineConfig {
  dateColumn?: string;
  titleColumn?: string;
  descriptionColumn?: string;
  colorColumn?: string;
}

function formatDate(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(currentFormatLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * The dot of an entry from look generation 2 (ADR 0495) — pure: a tone name in the color column
 * (`kritisch`, `gut` …) takes the tone color, a CSS color stays (set colors win, ADR 0475), with
 * no value the **accent of the app** applies instead of the fixed blue `#3b82f6`, which generation 1 keeps.
 */
export function verlaufPunkt(wert: string): { ton: Ton } | { farbe: string } | { akzent: true } {
  const w = wert.trim();
  if (istTon(w)) return { ton: w };
  const farbe = w ? safeCssColor(w) : null;
  return farbe ? { farbe } : { akzent: true };
}

/**
 * Vertical timeline of data rows: a dot per row plus date/title/description. The
 * data source decides ordering (ORDER BY in the query).
 */
export default function TimelineElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as TimelineConfig;
  const rows = initialData as Record<string, unknown>[];
  const titleColumn = config.titleColumn ?? 'title';
  const generation = useOptikGeneration();
  const karte = useEigeneKarte(element);

  if (generation >= 2) {
    return <TimelineGen2 config={config} rows={rows} element={element} karte={karte} />;
  }

  if (rows.length === 0) {
    return (
      <div className="h-full rounded-lg border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
        <EmptyState reason={emptyReason(element)} element={element} />
      </div>
    );
  }

  return (
    <div className={`h-full overflow-auto ${karte.flaeche} p-4`}>
      <ol className="relative border-l border-gray-200 dark:border-gray-700 ml-2">
        {rows.map((row, i) => {
          const color = config.colorColumn ? String(row[config.colorColumn] ?? '') : '';
          const date = config.dateColumn ? formatDate(row[config.dateColumn]) : '';
          const desc = config.descriptionColumn ? String(row[config.descriptionColumn] ?? '') : '';
          return (
            <li key={i} className="mb-5 ml-5 last:mb-0">
              <span
                className="absolute -left-[7px] w-3.5 h-3.5 rounded-full border-2 border-white"
                style={{ background: safeCssColor(color) ?? '#3b82f6' }}
              />
              {date && (
                <time className="text-xs font-medium text-gray-400 dark:text-gray-500">{date}</time>
              )}
              <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                {String(row[titleColumn] ?? '')}
              </p>
              {desc && <p className="text-sm text-gray-600 dark:text-gray-300">{desc}</p>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * The timeline from generation 2 (ADR 0495): on the section card, line and type from the tokens of
 * the row, the dot in accent or tone and with a ring in the card surface (before, fixed white — in
 * the dark a light circle around every dot).
 */
function TimelineGen2({
  config,
  rows,
  element,
  karte,
}: {
  config: TimelineConfig;
  rows: Record<string, unknown>[];
  element: ElementProps['element'];
  karte: ReturnType<typeof useEigeneKarte>;
}) {
  const titleColumn = config.titleColumn ?? 'title';
  if (rows.length === 0) {
    return (
      <div {...karte.attribut} className={`h-full ${karte.flaeche}`}>
        <EmptyState reason={emptyReason(element)} element={element} />
      </div>
    );
  }
  return (
    <div
      {...karte.attribut}
      className={`h-full overflow-auto p-[var(--abschnitt-innenabstand,16px)] ${karte.flaeche}`}
    >
      <ol className="relative ml-2 border-l border-edge">
        {rows.map((row, i) => {
          const punkt = verlaufPunkt(
            config.colorColumn ? String(row[config.colorColumn] ?? '') : ''
          );
          const date = config.dateColumn ? formatDate(row[config.dateColumn]) : '';
          const desc = config.descriptionColumn ? String(row[config.descriptionColumn] ?? '') : '';
          const klasse =
            'ton' in punkt
              ? tonKlassen(punkt.ton).grund
              : 'akzent' in punkt
                ? 'bg-[var(--accent-linie,var(--app-accent,#2563eb))]'
                : '';
          return (
            <li
              key={i}
              className="mb-5 ml-5 last:mb-0"
              data-verlauf-punkt={'ton' in punkt ? punkt.ton : ''}
            >
              <span
                aria-hidden
                className={`absolute -left-[7px] h-3.5 w-3.5 rounded-full border-2 border-[color:var(--abschnitt-flaeche,var(--surface))] ${klasse}`}
                style={'farbe' in punkt ? { background: punkt.farbe } : {}}
              />
              {date && (
                <time className="text-xs font-medium tabular-nums text-content-subtle">{date}</time>
              )}
              <p className="text-sm font-semibold text-content">{String(row[titleColumn] ?? '')}</p>
              {desc && <p className="text-sm text-content-muted">{desc}</p>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
