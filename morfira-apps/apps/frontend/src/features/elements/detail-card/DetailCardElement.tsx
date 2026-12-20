import type { ElementProps } from '../registry.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { normalizeFields, type FieldDef } from './fields.js';
import { formatCell as formatCellMitFormat } from '../table/formatters.js';

interface DetailCardConfig {
  title?: string;
  /** Field list; if missing, all columns of the first row are shown. For notation see
   *  `normalizeFields` — the card reads every one that occurs in existing data. */
  fields?: unknown;
  /** Index of the data row to display (default 0). */
  rowIndex?: number;
}

/**
 * Without a format it stays with the raw value — with a format the card uses **the same** renderer as the
 * table (O7/O9). A second format world for the same values would be the mistake; in the
 * system-health card that is why “Datenbank: true” stood.
 */
function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/**
 * Key/value detail view of a single data row. Either an explicit field list or
 * all columns of the row. Complements the table element for "single record" views.
 */
export default function DetailCardElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as DetailCardConfig;
  const { locale } = useFormatLocale();
  const row = (initialData[config.rowIndex ?? 0] ?? null) as Record<string, unknown> | null;

  if (!row) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
        Keine Daten
      </div>
    );
  }

  // Every notation that occurs in existing data (ADR 0126) — strings, `column`/`label` and
  // the table notation `field`/`title`.
  const konfiguriert = normalizeFields(config.fields);
  const fields: FieldDef[] =
    konfiguriert.length > 0 ? konfiguriert : Object.keys(row).map((column) => ({ column }));

  return (
    <div className="h-full overflow-auto bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-4">
      {config.title && (
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-3">
          {config.title}
        </h3>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
        {fields.map((field) => (
          <div key={field.column} className="contents">
            <dt className="text-gray-500 dark:text-gray-400 font-medium">
              {field.label ?? field.column}
            </dt>
            <dd className="text-gray-800 dark:text-gray-100 break-words">
              {field.formatter
                ? formatCellMitFormat(row[field.column], field.formatter as never, {
                    locale: locale,
                    row,
                    rowIndex: config.rowIndex ?? 0,
                  })
                : formatCell(row[field.column])}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
