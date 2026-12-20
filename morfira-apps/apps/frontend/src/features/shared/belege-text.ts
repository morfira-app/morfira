import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { istRelativesDatum, loeseRelativesDatum } from '@morfira/builder-shared';
import {
  cellText,
  formatCell,
  formatDatetime,
  formatNumber,
} from '../elements/table/formatters.js';
import type { Beleg, BelegLesung, BelegSpalte } from './belege-typen.js';

/**
 * Texts of the evidence below an answer (ADR 0600) — pure, so that the
 * component only arranges what is computed here.
 */

type T = TFunction;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What to call a reading before it is read: the page of a view, the name of a table (pure). */
export function zielTitel(beleg: Pick<Beleg, 'args'>): string {
  const roh = String(beleg.args['view'] ?? beleg.args['collection'] ?? '');
  const seite = roh.split('.')[0] ?? roh;
  const wort = seite.replace(/[-_]+/g, ' ').trim();
  return wort ? wort.charAt(0).toUpperCase() + wort.slice(1) : roh;
}

/**
 * A value of a condition: a relative date (`today`, `month_start` …) resolved against the day of
 * the answer, a calendar day as a date of the person's language (pure).
 */
function wertText(v: unknown, locale: string, tag?: string): string {
  const w = tag && istRelativesDatum(v) ? loeseRelativesDatum(v, tag) : v;
  if (typeof w === 'string' && ISO_DAY.test(w)) return formatDatetime(w, undefined, locale);
  return cellText(w);
}

/** One condition as a sentence fragment: “Status ≠ Bezahlt”, “Fällig am vor 11.12.2026” (pure). */
export function bedingungText(
  f: BelegLesung['filters'][number],
  t: T,
  locale: string,
  tag?: string
): string {
  const werte = (f.values ?? []).map((v) => wertText(v, locale, tag));
  return t(`belege.op.${f.op}`, {
    feld: f.title,
    wert: wertText(f.value, locale, tag),
    von: werte[0] ?? '',
    bis: werte[1] ?? '',
    liste: werte.join(', '),
    defaultValue: `${f.title} ${f.op} ${werte.length ? werte.join(', ') : wertText(f.value, locale, tag)}`,
  });
}

/**
 * The conditions before the evidence is read — from the arguments as the model wrote them, with
 * field names instead of titles (the titles come with the reading) (pure).
 */
export function bedingungenKurz(
  beleg: Pick<Beleg, 'tool' | 'args' | 'day'>,
  t: T,
  locale: string
): string[] {
  const a = beleg.args;
  const liste = beleg.tool === 'apps_query_view' ? a['filters'] : a['where'];
  const out: string[] = [];
  if (Array.isArray(liste)) {
    for (const f of liste as Array<Record<string, unknown>>) {
      if (!f || typeof f['field'] !== 'string') continue;
      out.push(
        bedingungText(
          {
            field: f['field'],
            title: f['field'],
            op: typeof f['op'] === 'string' ? f['op'] : 'eq',
            ...(f['value'] !== undefined ? { value: f['value'] } : {}),
            ...(Array.isArray(f['values']) ? { values: f['values'] as unknown[] } : {}),
          },
          t,
          locale,
          beleg.day
        )
      );
    }
  }
  const gleich = beleg.tool === 'apps_query_records' ? a['filters'] : undefined;
  if (gleich && typeof gleich === 'object' && !Array.isArray(gleich)) {
    for (const [field, value] of Object.entries(gleich as Record<string, unknown>)) {
      out.push(bedingungText({ field, title: field, op: 'eq', value }, t, locale, beleg.day));
    }
  }
  return out;
}

/** A number column without a formatter of its own still reads like one (pure). */
function istZahl(spalte: BelegSpalte): boolean {
  return spalte.type === 'number' || spalte.type === 'integer' || spalte.type === 'decimal';
}

/**
 * A cell as on the page: through the table's formatter where there is one, otherwise by field type
 * (number with separators and unit, date as a date), otherwise as text with unit.
 */
export function zelle(
  value: unknown,
  spalte: BelegSpalte,
  row: Record<string, unknown>,
  rowIndex: number,
  locale: string
): ReactNode {
  if (spalte.formatter) return formatCell(value, spalte.formatter, { locale, row, rowIndex });
  if (value === null || value === undefined || value === '') return '';
  const einheit = spalte.unit ? ` ${spalte.unit}` : '';
  if (istZahl(spalte)) return formatNumber(value, { suffix: einheit }, locale);
  if (spalte.type === 'date' || spalte.type === 'datetime') {
    return formatDatetime(
      value,
      spalte.type === 'datetime' ? { timeStyle: 'short' } : undefined,
      locale
    );
  }
  return cellText(value) + einheit;
}

/** Is the column right-aligned: by the table, or because it holds numbers (pure). */
export function rechtsbuendig(spalte: BelegSpalte): boolean {
  return spalte.align
    ? spalte.align === 'right'
    : istZahl(spalte) || spalte.formatter?.type === 'money';
}

/**
 * The metrics of a reading with column title and the column's display: `brutto:sum` →
 * “Summe Brutto: 99.946,95 €” (pure).
 */
export function kennzahlen(
  lesung: Pick<BelegLesung, 'aggregates' | 'columns'>,
  t: T,
  locale: string
): string[] {
  if (!lesung.aggregates) return [];
  return Object.entries(lesung.aggregates).map(([schluessel, wert]) => {
    const [feld = '', art = ''] = schluessel.split(':');
    const spalte = lesung.columns.find((c) => c.field === feld);
    // A formatter that draws (badge, traffic light) is no number display — then plain separators.
    const gezeichnet = art !== 'count' && spalte ? zelle(wert, spalte, {}, 0, locale) : null;
    const anzeige =
      typeof gezeichnet === 'string' ? gezeichnet : formatNumber(wert, undefined, locale);
    return t(`belege.kennzahl.${art}`, {
      feld: spalte?.title ?? feld,
      wert: anzeige,
      defaultValue: `${art} ${spalte?.title ?? feld}: ${anzeige}`,
    });
  });
}

/**
 * Which columns give way first when the panel is narrow (B2 of the browser proof): the first column
 * (the identifier) and amounts and numbers never; dates late; other text from the right. The
 * `DataTable` moves what gives way into an expandable detail row (pure).
 */
export function weichtRang(spalte: BelegSpalte, index: number): number | undefined {
  if (index === 0 || rechtsbuendig(spalte)) return undefined;
  const datum =
    spalte.formatter?.type === 'datetime' || spalte.type === 'date' || spalte.type === 'datetime';
  return datum ? 1 : 2 + index;
}
