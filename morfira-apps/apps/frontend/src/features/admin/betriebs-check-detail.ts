import type { TFunction } from 'i18next';
import { verbindungsName } from './connections/verbindungs-name.js';

/** The parts of a check result that make up its detail line. */
export interface CheckDetail {
  detail?: string;
  detailKey?: string;
  detailWerte?: Record<string, string | number | boolean>;
}

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;
const ISO_ZEITPUNKT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A raw value for the sentence: ISO dates and points in time in the format of the region (ADR 0590). */
function wert(v: string | number | boolean, locale: string): string | number | boolean {
  if (typeof v !== 'string') return v;
  if (ISO_DATUM.test(v)) {
    const d = new Date(`${v}T12:00:00Z`);
    return Number.isNaN(d.getTime())
      ? v
      : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(d);
  }
  if (ISO_ZEITPUNKT.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime())
      ? v
      : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  }
  return v;
}

/**
 * Pure: the detail line of a check in the person's language (ADR 0591). The server names the case with
 * `detailKey` (`betriebsCheck.detail.<key>`, Core's checks under `core.<key>`) and its raw values; without
 * a key — or with a key this frontend does not know yet (a newer Core) — the English `detail` stays.
 * `geprueftAm` (when Core probed) is appended as its own phrase.
 */
export function checkDetailText(e: CheckDetail, t: TFunction, locale: string): string | undefined {
  const text = rohText(e, t, locale);
  // The built-in env connection by its name in the person's language (Mehrsprachigkeit AP12).
  return text === undefined ? text : verbindungsName(t, text);
}

function rohText(e: CheckDetail, t: TFunction, locale: string): string | undefined {
  if (!e.detailKey) return e.detail;
  const werte: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(e.detailWerte ?? {})) werte[k] = wert(v, locale);
  const satz = t(`betriebsCheck.detail.${e.detailKey}`, { ...werte, defaultValue: '' });
  if (!satz) return e.detail;
  const am = werte['geprueftAm'];
  return am !== undefined ? `${satz} · ${t('betriebsCheck.detail.geprueft', { am })}` : satz;
}
