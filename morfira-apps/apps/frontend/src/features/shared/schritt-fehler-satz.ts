import type { TFunction } from 'i18next';

/** The structured parts of a step error (ADR 0440) — like `SchrittFehlerInfo` in the backend. */
export interface SchrittFehlerTeile {
  art: string;
  teile: Record<string, string | number>;
  /** What the remote system said — only reaches admins. */
  gegenstelle?: string;
  /** The translation key of the server's message (`art: 'meldung'`, ADR 0591 AP4e). */
  schluessel?: string;
}

/** Are these parts of a step error? (From SSE and run responses, hence of unknown shape.) */
export function istSchrittFehler(v: unknown): v is SchrittFehlerTeile {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as { art?: unknown }).art === 'string' &&
    !!(v as { teile?: unknown }).teile &&
    typeof (v as { teile?: unknown }).teile === 'object'
  );
}

/**
 * The sentence for a step error from translations (`stepFail.<kind>`), like the mail messages
 * (ADR 0438): own sentences never come as text from the server; what the remote system said
 * follows verbatim. Without parts — or for a kind without a translation — the server's text stays.
 */
export function schrittFehlerSatz(
  text: string,
  info: SchrittFehlerTeile | null | undefined,
  t: TFunction
): string {
  if (!istSchrittFehler(info)) return text;
  // A stored server message with a key: in the reader's language, the stored English text as fallback.
  if (typeof info.schluessel === 'string' && info.schluessel !== '') {
    return t(info.schluessel, { ...info.teile, defaultValue: '' }) || text;
  }
  const typ = info.teile['type'];
  const satz = t(`stepFail.${info.art}`, {
    ...info.teile,
    ...(typeof typ === 'string'
      ? { type: t(`connectorOps.type.${typ}`, { defaultValue: typ }) }
      : {}),
    defaultValue: '',
  });
  if (satz === '') return text;
  return info.gegenstelle ? `${satz} — ${t('stepFail.gegenstelle')}: ${info.gegenstelle}` : satz;
}
