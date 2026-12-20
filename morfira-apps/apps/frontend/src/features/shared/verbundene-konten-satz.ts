import type { TFunction } from 'i18next';

/**
 * What restoring an app version did to connected accounts (ADR 0442, N2) — as a sentence for the
 * result message. Empty if none were affected. The server's response carries `oauthEnded` (ended,
 * revoked at the provider where a revocation address was recorded) and
 * `oauthKeptConnected` (stayed connected).
 *
 * Plus what restoring ended in **grants**: a released stylesheet whose source the version changed
 * is off (`erhalten.stylesheetsAusgeschaltet`, ADR 0458) — the grant applied to the old source.
 * Without the sentence the app would look different, silently, after restoring.
 */
export function verbundeneKontenSatz(antwort: unknown, t: TFunction): string {
  const d = ((antwort as { data?: unknown } | null)?.data ?? antwort) as {
    oauthEnded?: unknown;
    oauthKeptConnected?: unknown;
    erhalten?: { stylesheetsAusgeschaltet?: unknown } | null;
  } | null;
  const liste = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  const beendet = liste(d?.oauthEnded);
  const behalten = liste(d?.oauthKeptConnected);
  const stylesheets = liste(d?.erhalten?.stylesheetsAusgeschaltet);
  return [
    beendet.length > 0 ? t('restoreOAuth.ended', { names: beendet.join(', ') }) : '',
    behalten.length > 0 ? t('restoreOAuth.kept', { names: behalten.join(', ') }) : '',
    stylesheets.length > 0 ? t('restoreStylesheet.aus', { names: stylesheets.join(', ') }) : '',
  ]
    .filter(Boolean)
    .join(' ');
}
