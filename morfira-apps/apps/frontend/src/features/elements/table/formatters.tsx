import type { ReactNode } from 'react';
import { istTon, safeCssColor, type Ton } from '@morfira/builder-shared';
import Icon from '../../icons/Icon.js';
import { akzentKlasse } from '../akzent.js';
import ShortId from './ShortId.js';
import { parseCellDate } from './cell-date.js';
import { ROW_FORMAT_STYLES, type RowFormatStyle } from './row-format.js';
import { PRESET_TON, tonKlassen } from '../ton.js';
import { currentCurrency } from '../../../lib/format-locale.js';

/**
 * Pure cell-formatter catalogue for the `table` element (T1). Every formatter is
 * config-driven (`FormatterDef` lives in the column JSON) — adding a formatter here
 * plus a `config_schema` help entry is all it takes, no renderer special-casing.
 *
 * Localisation goes through `Intl` with the active i18n locale instead of manually
 * configured separators, so `money`/`datetime` follow the platform language.
 */
export interface FormatterDef {
  type: string;
  params?: Record<string, unknown>;
}

export interface FormatCtx {
  locale: string;
  row: Record<string, unknown>;
  /** Display index of the row across pages (0-based, after sorting/filtering). */
  rowIndex: number;
  /**
   * Appearance generation of the place (ADR 0474) — from 2 on, link and progress bar carry the accent
   * of the app (ADR 0475). Without it 1: the formatters stay pure functions, the caller reads
   * the generation from the context (`useOptikGeneration`) and passes it in.
   */
  generation?: number;
}

const str = (v: unknown): string => String(v ?? '');

/**
 * Text of a cell without a formatter of its own. `String` handles arrays and numbers acceptably, but an
 * object not: a JSON column (e.g. the typed properties of a note) ended up as
 * `[object Object]` in the table. So `key: value · key: value` is shown — readable
 * without configuration, because the keys of a JSON column differ from case to case and therefore
 * cannot be given as columns.
 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((v) => cellText(v)).join(', ');
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${cellText(v)}`)
      .join(' · ');
  }
  return String(value);
}

/**
 * Allows http(s), mailto and relative URLs; rejects javascript: and other schemes.
 *
 * The address is checked the way the browser reads it (ADR 0173): it removes tab and
 * line break everywhere — `java\tscript:` is `javascript:` to it —, and `//host` or `\\host`
 * is not a relative address, but a foreign machine with the scheme of the page.
 */
export function sanitizeUrl(url: string): string | null {
  // eslint-disable-next-line no-control-regex
  const trimmed = url.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (trimmed === '') return null;
  if (/^[\\/]{2}/.test(trimmed)) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme === undefined) return trimmed;
  return ['http', 'https', 'mailto'].includes(scheme) ? trimmed : null;
}

/**
 * A badge for a value — display text from `labels`, color from `colors` (preset names or, since
 * ADR 0484, tone names: `kritisch`, `warnung`, `gut`, `info`, `neutral`).
 *
 * **Generation 1** literally as before (fixed steps from `ROW_FORMAT_STYLES`, round, gray without color).
 * **From generation 2 on** it reads the tone tokens (`ton.ts`): `red` → `kritisch`, `yellow` → `warnung`, `green`
 * → `gut`, `blue` → `info`, `gray` and without color → `neutral`; rounding from `--plakette-rundung` (fallback
 * “sachlich” (plain) 4 px, like the tab counter). A free class from the existing data stays as it is.
 */
function badgeFor(
  value: unknown,
  params: Record<string, unknown> | undefined,
  generation = 1
): ReactNode {
  const colorMap = params?.['colors'] as Record<string, string> | undefined;
  // `labels`: display text per value — a remote system delivers identifiers (`stale`, `agent`), the
  // human is supposed to read “Überfällig” (overdue) and “Von der KI” (by the AI). Unknown values stay as they are.
  const labelMap = params?.['labels'] as Record<string, unknown> | undefined;
  const label = labelMap?.[str(value)];
  const text = typeof label === 'string' && label !== '' ? label : str(value);
  // Nothing to say, nothing to draw: a pill without text looks like a stain (ADR 0639). Whoever wants
  // to show that a value is missing gives the empty value a name: `labels: { "": "offen" }`.
  if (text === '') return '';
  // A color is a named preset (`red`, `green`, …) — the same dark-mode-safe classes
  // as the conditional formatting. Free classes remain allowed out of consideration for the existing data,
  // but appear only if Tailwind finds them somewhere in the source text (no safelist).
  const roh = colorMap?.[str(value)];
  const farbe = roh !== undefined && istTon(roh) ? TON_PRESET[roh] : roh;
  if (generation >= 2) {
    const ton: Ton | null =
      farbe === undefined ? 'neutral' : farbe in PRESET_TON ? PRESET_TON[farbe]! : null;
    return (
      <span
        className={`inline-block px-2 py-0.5 rounded-[var(--plakette-rundung,4px)] text-xs font-medium whitespace-nowrap ${
          ton ? tonKlassen(ton).plakette : farbe
        }`}
        data-ton={ton ?? undefined}
      >
        {text}
      </span>
    );
  }
  const cls =
    farbe && farbe in ROW_FORMAT_STYLES
      ? ROW_FORMAT_STYLES[farbe as RowFormatStyle]
      : (farbe ?? 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200');
  return <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${cls}`}>{text}</span>;
}

/** A tone name as a generation 1 preset — so that `colors: {"offen": "warnung"}` colors everywhere. */
const TON_PRESET: Readonly<Record<Ton, RowFormatStyle>> = {
  kritisch: 'red',
  warnung: 'yellow',
  gut: 'green',
  info: 'blue',
  neutral: 'gray',
};

/**
 * Marks terms in a text (pure, without HTML): case does not matter, longer terms
 * first, so that “Rechnungsnummer” (invoice number) does not fall apart into “Rechnung” (invoice) + remainder.
 */
export function highlightTerms(text: string, terms: string[]): ReactNode {
  const clean = [...new Set(terms.map((t) => t.toLowerCase()))].sort((a, b) => b.length - a.length);
  if (clean.length === 0 || text === '') return text;
  const escaped = clean.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded bg-yellow-100 px-0.5 text-inherit dark:bg-yellow-900/60">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

/** Resolves `${row.<field>}` placeholders against the current row (URL-/label-templates). */
export function resolveRowTemplate(template: string, row: Record<string, unknown>): string {
  return template.replace(/\$\{row\.([A-Za-z0-9_]+)\}/g, (_m, field: string) => str(row[field]));
}

/** Truthy check for tickCross: real booleans plus common string/number spellings. */
export function isTruthyCell(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return ['1', 'true', 'ja', 'yes', 'x', 'wahr'].includes(str(value).trim().toLowerCase());
}

/** Maps a cell value onto a traffic-light bucket (case-insensitive), or null. */
export function trafficBucket(
  value: unknown,
  params: Record<string, unknown> | undefined
): 'green' | 'yellow' | 'red' | null {
  const needle = str(value).trim().toLowerCase();
  for (const bucket of ['green', 'yellow', 'red'] as const) {
    const list = params?.[bucket];
    if (Array.isArray(list) && list.some((v) => str(v).trim().toLowerCase() === needle)) {
      return bucket;
    }
  }
  return null;
}

/** Validates a CSS hex color (#rgb / #rrggbb), returns it normalized or null. */
export function safeHexColor(value: unknown): string | null {
  const s = str(value).trim();
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(s) ? s : null;
}

export function formatMoney(
  value: unknown,
  params: Record<string, unknown> | undefined,
  locale: string
): string {
  const n = typeof value === 'number' ? value : parseFloat(str(value));
  if (Number.isNaN(n)) return str(value);
  const precision = typeof params?.['precision'] === 'number' ? params['precision'] : undefined;
  return n.toLocaleString(locale, {
    style: 'currency',
    currency: (params?.['currency'] as string | undefined) ?? currentCurrency(),
    ...(precision !== undefined
      ? { minimumFractionDigits: precision, maximumFractionDigits: precision }
      : {}),
  });
}

/**
 * Number with the separators of the display language.
 *
 * Without it every number column shows what the database delivers: `1234567`. The difference
 * between `1234567` and `1.234.567` is, at a glance, the order of magnitude.
 *
 * `suffix` appends a unit (“ h”, “ m²”). Without it a build assistant for hours reached for the
 * money formatting and showed “6,50 €” (demo finding A3).
 */
export function formatNumber(
  value: unknown,
  params: Record<string, unknown> | undefined,
  locale: string
): string {
  const n = typeof value === 'number' ? value : parseFloat(str(value));
  if (Number.isNaN(n)) return str(value);
  const p = typeof params?.['precision'] === 'number' ? params['precision'] : undefined;
  const suffix = typeof params?.['suffix'] === 'string' ? params['suffix'] : '';
  return (
    n.toLocaleString(locale, {
      ...(p !== undefined ? { minimumFractionDigits: p, maximumFractionDigits: p } : {}),
    }) + suffix
  );
}

/**
 * Unit per row (ADR 0477, spike G9): `suffixField` names the column that carries the unit of the row
 * — “250 m” next to “120 Stk” (pcs) in the same column; a fixed `suffix` cannot do that. If the
 * field of the row is empty, `suffix` applies (or nothing). Without `suffixField` the parameters stay as they
 * are: an existing column calculates unchanged.
 */
export function mitEinheitDerZeile(
  params: Record<string, unknown> | undefined,
  row: Record<string, unknown>
): Record<string, unknown> | undefined {
  const feld = params?.['suffixField'];
  if (typeof feld !== 'string' || feld === '') return params;
  const einheit = cellText(row[feld]).trim();
  return einheit === '' ? params : { ...params, suffix: ` ${einheit}` };
}

/**
 * Share as percent. `factor: true` (default) means: 0.42 is already a share and becomes
 * 42 %. Whoever stores whole percents (42 for 42 %) sets it to `false` — both notations
 * occur in the same installation, and from the value alone it cannot be told which is meant.
 */
export function formatPercent(
  value: unknown,
  params: Record<string, unknown> | undefined,
  locale: string
): string {
  const n = typeof value === 'number' ? value : parseFloat(str(value));
  if (Number.isNaN(n)) return str(value);
  const anteil = params?.['factor'] === false ? n / 100 : n;
  const p = typeof params?.['precision'] === 'number' ? params['precision'] : 1;
  return anteil.toLocaleString(locale, {
    style: 'percent',
    minimumFractionDigits: p,
    maximumFractionDigits: p,
  });
}

/** Amount of data in the unit a human reads: 1536 → “1,5 kB”. */
export function formatBytes(
  value: unknown,
  params: Record<string, unknown> | undefined,
  locale: string
): string {
  const n = typeof value === 'number' ? value : parseFloat(str(value));
  if (Number.isNaN(n)) return str(value);
  const einheiten = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
  let rest = Math.abs(n);
  let i = 0;
  while (rest >= 1000 && i < einheiten.length - 1) {
    rest /= 1000;
    i += 1;
  }
  const p = typeof params?.['precision'] === 'number' ? params['precision'] : i === 0 ? 0 : 1;
  const zahl = (n < 0 ? -rest : rest).toLocaleString(locale, {
    minimumFractionDigits: p,
    maximumFractionDigits: p,
  });
  return `${zahl} ${einheiten[i]}`;
}

/**
 * Duration in the unit that fits the size: 840 → “840 ms”, 12394 → “12,4 s”, 90000 → “1,5 min”.
 *
 * Milliseconds are the unit of measuring, not of reading: `duration_ms: 12394` says
 * nothing at a glance, “12,4 s” immediately.
 */
export function formatDuration(
  value: unknown,
  params: Record<string, unknown> | undefined,
  locale: string
): string {
  const roh = typeof value === 'number' ? value : parseFloat(str(value));
  if (Number.isNaN(roh)) return str(value);
  const ms = params?.['unit'] === 's' ? roh * 1000 : roh;
  const zeig = (n: number, e: string, p: number) =>
    `${n.toLocaleString(locale, { minimumFractionDigits: p, maximumFractionDigits: p })} ${e}`;
  const abs = Math.abs(ms);
  if (abs < 1000) return zeig(ms, 'ms', 0);
  if (abs < 60_000) return zeig(ms / 1000, 's', 1);
  if (abs < 3_600_000) return zeig(ms / 60_000, 'min', 1);
  return zeig(ms / 3_600_000, 'h', 1);
}

/**
 * Point in time as a distance to now (“vor 5 Min.” (5 min. ago)), via `Intl.RelativeTimeFormat`.
 *
 * An ISO timestamp answers “when exactly”, but a list of runs the question “how old”.
 * The exact value is kept as a tooltip — whoever needs it hovers over it.
 */
export function formatRelativeTime(value: unknown, locale: string, jetzt = Date.now()): string {
  const d = parseCellDate(value);
  if (!d) return str(value);
  const sekunden = (d.getTime() - jetzt) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const stufen: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [einheit, teiler] of stufen) {
    if (Math.abs(sekunden) >= teiler) return rtf.format(Math.round(sekunden / teiler), einheit);
  }
  return rtf.format(Math.round(sekunden), 'second');
}

/** The first characters of an identifier — enough to recognize it, short enough for a column. */
export function kuerzeId(value: unknown, laenge = 8): string {
  const t = str(value);
  return t.length > laenge ? `${t.slice(0, laenge)}…` : t;
}

export function formatDatetime(
  value: unknown,
  params: Record<string, unknown> | undefined,
  locale: string
): string {
  if (value === null || value === undefined || value === '') return '';
  // Calendar day as local time, `TT.MM.JJJJ` (DD.MM.YYYY) as a German date (ADR 0262, 0266).
  const date = parseCellDate(value);
  if (!date) return (params?.['invalidPlaceholder'] as string) ?? '–';
  const dateStyle = (params?.['dateStyle'] as Intl.DateTimeFormatOptions['dateStyle']) ?? 'medium';
  const timeStyle = params?.['timeStyle'] as Intl.DateTimeFormatOptions['timeStyle'] | undefined;
  return date.toLocaleString(locale, { dateStyle, ...(timeStyle ? { timeStyle } : {}) });
}

const TRAFFIC_DOT: Record<'green' | 'yellow' | 'red', string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-400',
  red: 'bg-red-500',
};

/** Renders a cell value through its configured formatter. */
export function formatCell(
  value: unknown,
  formatter: FormatterDef | undefined,
  ctx: FormatCtx
): ReactNode {
  if (!formatter) return cellText(value);
  const params = formatter.params;

  switch (formatter.type) {
    case 'money':
      return formatMoney(value, params, ctx.locale);

    case 'datetime':
      return formatDatetime(value, params, ctx.locale);

    case 'number':
      return formatNumber(value, mitEinheitDerZeile(params, ctx.row), ctx.locale);

    case 'percent':
      return formatPercent(value, params, ctx.locale);

    case 'bytes':
      return formatBytes(value, params, ctx.locale);

    case 'duration':
      return formatDuration(value, params, ctx.locale);

    case 'relativeTime': {
      // The exact point in time stays as a tooltip: “vor 5 Min.” (5 min. ago) answers the question at a
      // glance, “when exactly” is answered only by the value itself.
      const genau = formatDatetime(value, params, ctx.locale);
      return <span title={genau}>{formatRelativeTime(value, ctx.locale)}</span>;
    }

    case 'shortId': {
      // An identifier is there for recognizing and passing on — it needs neither in
      // full length in the column, but complete on the clipboard.
      const voll = str(value);
      if (!voll) return '';
      const laenge = typeof params?.['length'] === 'number' ? params['length'] : 8;
      return <ShortId value={voll} laenge={laenge} />;
    }

    case 'tickCross': {
      if ((value === null || value === undefined || value === '') && params?.['allowEmpty']) {
        return '';
      }
      return isTruthyCell(value) ? '✓' : '✗';
    }

    case 'badge': {
      // A list (e.g. the signals of a search hit) becomes one badge per entry.
      if (Array.isArray(value)) {
        return (
          <span className="inline-flex flex-wrap gap-1">
            {value.map((v, i) => (
              <span key={i}>{badgeFor(v, params, ctx.generation ?? 1)}</span>
            ))}
          </span>
        );
      }
      return badgeFor(value, params, ctx.generation ?? 1);
    }

    case 'highlight': {
      // `termsField`: field of the row with the search terms (list or text) — they are marked in the value.
      // Pure text split, no HTML: a hit cannot smuggle in code.
      const termsField = params?.['termsField'] as string | undefined;
      const raw = termsField ? ctx.row[termsField] : params?.['terms'];
      const terms = (Array.isArray(raw) ? raw.map(str) : str(raw).split(/[\s,]+/))
        .map((t) => t.trim())
        .filter((t) => t.length > 1);
      return highlightTerms(cellText(value), terms);
    }

    case 'link': {
      const urlField = params?.['urlField'] as string | undefined;
      const labelField = params?.['labelField'] as string | undefined;
      const raw = urlField ? str(ctx.row[urlField]) : str(params?.['url'] ?? value ?? '');
      const href = sanitizeUrl(raw);
      const label = labelField ? str(ctx.row[labelField]) : str(value);
      if (!href) return label;
      const target = (params?.['target'] as string | undefined) ?? '_blank';
      return (
        <a
          href={href}
          className={`${akzentKlasse('verweis', ctx.generation ?? 1)} hover:underline`}
          target={target}
          rel="noreferrer"
        >
          {label}
        </a>
      );
    }

    case 'traffic': {
      const bucket = trafficBucket(value, params);
      return (
        <span className="inline-flex items-center gap-1.5">
          {bucket && (
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${TRAFFIC_DOT[bucket]}`} />
          )}
          {str(value)}
        </span>
      );
    }

    case 'progress': {
      const n = typeof value === 'number' ? value : parseFloat(str(value));
      if (Number.isNaN(n)) return str(value);
      const min = typeof params?.['min'] === 'number' ? params['min'] : 0;
      const max = typeof params?.['max'] === 'number' ? params['max'] : 100;
      const pct = max > min ? Math.min(100, Math.max(0, ((n - min) / (max - min)) * 100)) : 0;
      const color = safeHexColor(params?.['color']);
      const legend = params?.['legend'] as string | undefined;
      const legendText =
        legend === 'percent' ? `${Math.round(pct)} %` : legend === 'value' ? str(value) : null;
      return (
        <span className="flex items-center gap-2">
          <span className="h-2 min-w-12 flex-1 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
            <span
              className={`block h-full rounded-full ${akzentKlasse('fortschritt', ctx.generation ?? 1)}`}
              // dynamic width/custom bar color — not expressible as a static class
              style={{
                width: `${pct}%`,
                ...(safeCssColor(color) ? { backgroundColor: safeCssColor(color)! } : {}),
              }}
            />
          </span>
          {legendText !== null && (
            <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{legendText}</span>
          )}
        </span>
      );
    }

    case 'star': {
      const total = Math.min(10, Math.max(1, Number(params?.['stars'] ?? 5)));
      const n = Math.min(total, Math.max(0, Math.round(Number(value ?? 0)) || 0));
      return (
        <span className="text-amber-400" aria-label={`${n}/${total}`}>
          {'★'.repeat(n)}
          <span className="text-gray-300 dark:text-gray-600">{'☆'.repeat(total - n)}</span>
        </span>
      );
    }

    case 'image': {
      const prefix = (params?.['urlPrefix'] as string | undefined) ?? '';
      const src = sanitizeUrl(prefix + str(value));
      if (!src) return null;
      const width = Number(params?.['width'] ?? 40);
      const height = Number(params?.['height'] ?? 40);
      return (
        <img
          src={src}
          alt={(params?.['alt'] as string | undefined) ?? ''}
          width={width}
          height={height}
          loading="lazy"
          className="rounded object-contain"
        />
      );
    }

    case 'color': {
      const hex = safeHexColor(value);
      if (!hex) return str(value);
      return (
        <span className="inline-flex items-center gap-1.5">
          {/* dynamic, validated hex swatch — not expressible as a static class */}
          <span
            className="h-4 w-4 shrink-0 rounded border border-gray-200 dark:border-gray-700"
            style={{ ...(safeCssColor(hex) ? { backgroundColor: safeCssColor(hex)! } : {}) }}
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">{hex}</span>
        </span>
      );
    }

    case 'rownum':
      return String(ctx.rowIndex + 1);

    case 'downloadLink': {
      const urlTemplate = params?.['urlTemplate'] as string | undefined;
      if (!urlTemplate) return str(value);
      const href = sanitizeUrl(resolveRowTemplate(urlTemplate, ctx.row));
      const labelTemplate = params?.['labelTemplate'] as string | undefined;
      const label = labelTemplate ? resolveRowTemplate(labelTemplate, ctx.row) : str(value);
      if (!href) return label;
      const icon = params?.['icon'] as string | undefined;
      return (
        <a
          href={href}
          className={`inline-flex items-center gap-1 ${akzentKlasse('verweis', ctx.generation ?? 1)} hover:underline`}
          target={(params?.['target'] as string | undefined) ?? '_blank'}
          rel="noreferrer"
        >
          {icon && <Icon value={icon} className="h-3.5 w-3.5" />}
          {label}
        </a>
      );
    }

    default:
      return str(value);
  }
}
