import type { TFunction } from 'i18next';

/** The parts of a failed token fetch (ADR 0435) — like `OAuth2Fehler` in the backend. */
export interface TokenFehler {
  grund: string;
  host?: string;
  status: number;
  error?: string;
  description?: string;
  ref?: string;
  detail?: string;
}

/**
 * The sentence for the failed token fetch from translations; what the remote system says (`error`,
 * `error_description`) and the technical reason stay verbatim. `freigabeFeld` names the field through
 * which a token URL in the internal network is allowed (connector: “Erlaubte private Hosts” (allowed private hosts), intake:
 * “Token-Adresse im Hausnetz erlauben” (allow token URL in the internal network), ADR 0438) — the default is the connector's field.
 */
export function tokenFehlerSatz(
  f: TokenFehler,
  t: TFunction,
  { freigabeFeld }: { freigabeFeld?: string } = {}
): string {
  // “Neu verbinden nötig” (reconnecting required) (ADR 0442) names the reason in a sentence of its own.
  const key =
    f.grund === 'reconnect_required'
      ? `httpConnectors.tokenFail.reconnect.${f.detail ?? 'unknown'}`
      : `httpConnectors.tokenFail.${f.grund}`;
  const satz = t(key, {
    host: f.host ?? '?',
    status: f.status,
    ref: f.ref ?? '',
    // In the bundle the apps' variables are called `APPS_…` (`docker-compose.morfira.yml`).
    buendel: f.ref ? `APPS_${f.ref}` : '',
    feld: freigabeFeld ?? t('httpConnectors.allowHostsLabel'),
    detail: f.detail ?? '',
  });
  const basis = satz === key ? t('httpConnectors.tokenFail.unknown') : satz;
  const gegenstelle = [f.error, f.description].filter(Boolean).join(': ');
  return gegenstelle ? `${basis} — ${gegenstelle}` : basis;
}

/** What a mail server says about a rejected login (ADR 0438) — like `MailServerAnswer`. */
export interface MailServerAntwort {
  text?: string;
  status?: string;
  schemes?: string;
  scope?: string;
}

/**
 * The mail server's answer in one line: its reply line verbatim, plus the fields of the
 * decoded `XOAUTH2` answer (`status`, `scope`) — the server speaks here, not we; hence
 * untranslated. Empty if it said nothing.
 */
export function mailServerSatz(a: MailServerAntwort): string {
  return [
    a.text,
    a.status ? `status ${a.status}` : '',
    a.schemes ? `schemes ${a.schemes}` : '',
    a.scope ? `scope ${a.scope}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The parts of a failed mail path (ADR 0438) — like `MailFehlerTeile` in the backend. */
export interface MailFehler {
  stage?: 'token' | 'connection' | 'login' | 'protocol' | 'send';
  art?: string;
  server?: MailServerAntwort;
  detail?: string;
  angeboten?: string;
}

/**
 * The sentence for a mail error of the stages `protocol` and `connection` — from translations by
 * kind (own sentences never come as text from the server). What the server said and the library's reason
 * stay verbatim and follow it; for `login` only the server's answer.
 */
export function mailFehlerSatz(f: MailFehler, t: TFunction): string {
  const server = f.server ? mailServerSatz(f.server) : '';
  if (f.stage === 'login') return server;
  const key = `mailFail.${f.art ?? 'unknown'}`;
  const satz = t(key, {
    angeboten: f.angeboten === undefined ? '' : f.angeboten || '—',
  });
  const basis = satz === key ? t('mailFail.unknown') : satz;
  return [
    basis,
    f.detail ? `(${f.detail})` : '',
    server ? `— ${t('mailFail.server')}: ${server}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
