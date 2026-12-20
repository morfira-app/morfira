import type { TFunction } from 'i18next';
import type { ConnectorOAuthStatus } from '@morfira/zod-schemas';

import { tokenFehlerSatz, type TokenFehler } from './token-fehler.js';

/**
 * Shared parts for connecting an account (`oauth2_user`, ADR 0442): the way back after completion
 * and the sentence for a failed connect — both sides (list and callback page) need it.
 */

/** Where the callback page leads back to after completion — per tab, transient. */
export const RUECKWEG_KEY = 'morfira-connector-oauth-return';

export function merkeRueckweg(pfad: string): void {
  try {
    sessionStorage.setItem(RUECKWEG_KEY, pfad);
  } catch {
    // Without storage the callback page leads to the instance's connections — no loss.
  }
}

/** Only a path of this interface — never a foreign address (`//host`, `https:`). */
export function holeRueckweg(): string {
  let pfad: string | null;
  try {
    pfad = sessionStorage.getItem(RUECKWEG_KEY);
    sessionStorage.removeItem(RUECKWEG_KEY);
  } catch {
    pfad = null;
  }
  return pfad && pfad.startsWith('/') && !pfad.startsWith('//')
    ? pfad
    : '/admin-global/connections?tab=data-sources';
}

/** What the callback address carries — taken from it before any redirect (K1). */
export interface Rueckruf {
  schluessel: string;
  state: string;
  code?: string;
  error?: string;
  errorDescription?: string;
  iss?: string;
}

const RUECKRUF_KEY = 'morfira-connector-oauth-rueckruf';
/** A remembered callback is not kept longer — the `state` applies on the server for only 10 minutes anyway. */
const RUECKRUF_GUELTIG_MS = 10 * 60_000;

/** The fields of the callback address (RFC 6749 section 4.1.2); without `state` nothing. */
export function rueckrufAusAdresse(search: string, schluessel: string): Rueckruf | null {
  const p = new URLSearchParams(search);
  const state = p.get('state');
  if (!state) return null;
  const code = p.get('code');
  const error = p.get('error');
  // The provider's text is shortened, not rejected (K6).
  const desc = p.get('error_description')?.slice(0, 1000);
  const iss = p.get('iss');
  return {
    schluessel,
    state,
    ...(code ? { code } : {}),
    ...(error ? { error: error.slice(0, 200) } : {}),
    ...(desc ? { errorDescription: desc } : {}),
    ...(iss ? { iss } : {}),
  };
}

/**
 * Put the callback from the address into the tab's `sessionStorage` and return the clean address
 * (or `null` if the address carried nothing). Once only: `nimmRueckruf` deletes it.
 */
export function merkeRueckruf(search: string, schluessel: string): string | null {
  const r = rueckrufAusAdresse(search, schluessel);
  if (!r) return null;
  try {
    sessionStorage.setItem(RUECKRUF_KEY, JSON.stringify({ ...r, at: Date.now() }));
  } catch {
    // Without storage the only option is to complete without a detour — with a session that works anyway.
  }
  return `/oauth/connector-callback/${encodeURIComponent(schluessel)}`;
}

/** Fetch the remembered callback — once, only for this key, only fresh. */
export function nimmRueckruf(schluessel: string): Rueckruf | null {
  let roh: string | null;
  try {
    roh = sessionStorage.getItem(RUECKRUF_KEY);
    sessionStorage.removeItem(RUECKRUF_KEY);
  } catch {
    roh = null;
  }
  if (!roh) return null;
  try {
    const r = JSON.parse(roh) as Rueckruf & { at?: number };
    if (r.schluessel !== schluessel || !r.at || Date.now() - r.at > RUECKRUF_GUELTIG_MS)
      return null;
    return {
      schluessel: r.schluessel,
      state: r.state,
      ...(r.code ? { code: r.code } : {}),
      ...(r.error ? { error: r.error } : {}),
      ...(r.errorDescription ? { errorDescription: r.errorDescription } : {}),
      ...(r.iss ? { iss: r.iss } : {}),
    };
  } catch {
    return null;
  }
}

/** The parts of a failed connect, as they travel in `details`. */
export interface VerbindenFehler {
  grund?: string;
  /** On `invalid_descriptor`: the path of the finding in the stored declaration. */
  path?: string[];
  /** `authorize_origin`: no issuer declared, the origin of the authorization was expected. */
  expectedArt?: string;
  /** What arrived as the issuer (N4) — shortened and sanitized by the server. */
  received?: string;
  expected?: string;
  error?: string;
  description?: string;
  token?: TokenFehler;
}

/**
 * The sentence for a failed connect — own sentences translated; what the provider says
 * (`error`, `error_description`) stays verbatim behind it.
 */
export function verbindenFehlerSatz(f: VerbindenFehler, t: TFunction): string {
  if (f.grund === 'exchange_failed' && f.token) {
    const basis = t('connectorOAuth.fail.exchange_failed', {
      message: tokenFehlerSatz(f.token, t),
    });
    // A rejected code exchange is usually a wrong callback address or a used-up code.
    return f.token.error === 'invalid_grant'
      ? `${basis} ${t('connectorOAuth.fail.hintInvalidGrant')}`
      : basis;
  }
  const key = `connectorOAuth.fail.${f.grund ?? 'unknown'}`;
  const satz = t(key);
  if (f.grund === 'issuer_mismatch' && f.received) {
    return `${satz} ${t(
      f.expectedArt === 'authorize_origin'
        ? 'connectorOAuth.fail.issuerReceivedOrigin'
        : 'connectorOAuth.fail.issuerReceived',
      { received: f.received, expected: f.expected ?? '' }
    )}`;
  }
  if (f.grund === 'invalid_descriptor') {
    return t('connectorOAuth.fail.invalid_descriptor', { feld: kontoFeldLabel(f.path ?? [], t) });
  }
  const basis = satz === key ? t('connectorOAuth.fail.unknown') : satz;
  const anbieter = [f.error, f.description].filter(Boolean).join(': ');
  return anbieter ? `${basis} — ${anbieter}` : basis;
}

/** Why reconnecting is necessary, as a sentence. */
export function grundSatz(s: ConnectorOAuthStatus, t: TFunction): string {
  // Which field has changed since connecting, instead of a catch-all sentence.
  if (s.reason === 'config_changed' && s.changedFields && s.changedFields.length > 0) {
    return t('connectorOAuth.reason.config_changed_fields', {
      felder: s.changedFields.map((f) => kontoFeldLabel([f], t)).join(', '),
    });
  }
  const key = `connectorOAuth.reason.${s.reason ?? 'unknown'}`;
  const satz = t(key);
  return satz === key ? t('connectorOAuth.reason.unknown') : satz;
}

/** The label of a field of the sign-in with a connected account — from a path (`auth.tokenUrl`). */
const KONTO_FELDER: Record<string, string> = {
  authorizeUrl: 'connectorOAuth.authorizeUrlLabel',
  tokenUrl: 'httpConnectors.tokenUrlLabel',
  revocationUrl: 'connectorOAuth.revocationUrlLabel',
  issuer: 'connectorOAuth.issuerLabel',
  clientIdRef: 'httpConnectors.clientIdRefLabel',
  clientSecretRef: 'connectorOAuth.clientSecretRefLabel',
  scope: 'httpConnectors.scopeLabel',
  authorizeParams: 'connectorOAuth.authorizeParamsLabel',
  tokenParams: 'httpConnectors.tokenParamsLabel',
};

export function kontoFeldLabel(pfad: Array<string | number>, t: TFunction): string {
  const feld = [...pfad].reverse().find((p) => typeof p === 'string' && p in KONTO_FELDER);
  return typeof feld === 'string' ? t(KONTO_FELDER[feld]!) : pfad.join('.') || '—';
}
