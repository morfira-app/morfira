import { readSmtpEnv, type SmtpEnv } from '../config.js';
import { readEnvSecret } from './secrets/index.js';

/**
 * What operations needs to know about mail sending without sending a mail (ADR 0438): the
 * OAuth2 settings from the environment, whether they are complete, and whether the last send failed at the
 * login. Separate from `email.ts`, so that the operations check and setup can read this without
 * loading the sending code (nodemailer).
 */

/** The OAuth2 settings of sending, as soon as `SMTP_OAUTH2_TOKEN_URL` is set. */
export interface SmtpOAuth2 {
  tokenUrl: string;
  clientId: string | undefined;
  scope: string | undefined;
  clientAuth: 'client_secret_post' | 'client_secret_basic';
}

export function smtpOAuth2(env: SmtpEnv): SmtpOAuth2 | null {
  if (!env.oauth2TokenUrl) return null;
  return {
    tokenUrl: env.oauth2TokenUrl,
    clientId: env.oauth2ClientId,
    scope: env.oauth2Scope,
    clientAuth:
      env.oauth2ClientAuth === 'client_secret_basic' ? 'client_secret_basic' : 'client_secret_post',
  };
}

/** A token address from the environment: absolute http(s), without placeholders. */
export function istTokenAdresse(url: string): boolean {
  if (url.includes('${')) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * What is missing from or does not fit the send configuration — `null` if nothing. Only what can be
 * determined without the network is checked (operations check and setup report it before a mail fails): with
 * OAuth2 an identifier, a secret, an absolute http(s) token address without placeholders, the kind of
 * client login and `SMTP_USER` (the mailbox address of the `XOAUTH2` login). Names variables,
 * never values.
 */
export function smtpKonfigBefund(env: SmtpEnv = readSmtpEnv()): string | null {
  if (!env.host || !env.oauth2TokenUrl) return null;
  const fehlt: string[] = [];
  if (!env.user) fehlt.push('SMTP_USER');
  if (!env.oauth2ClientId) fehlt.push('SMTP_OAUTH2_CLIENT_ID');
  if (!readEnvSecret('SMTP_OAUTH2_CLIENT_SECRET')) fehlt.push('SMTP_OAUTH2_CLIENT_SECRET');
  const teile: string[] = [];
  if (fehlt.length > 0) teile.push(`missing: ${fehlt.join(', ')}`);
  if (!istTokenAdresse(env.oauth2TokenUrl)) {
    teile.push('SMTP_OAUTH2_TOKEN_URL is not an absolute http(s) address');
  }
  if (
    env.oauth2ClientAuth &&
    env.oauth2ClientAuth !== 'client_secret_post' &&
    env.oauth2ClientAuth !== 'client_secret_basic'
  ) {
    teile.push('SMTP_OAUTH2_CLIENT_AUTH must be client_secret_post or client_secret_basic');
  }
  return teile.length > 0 ? `SMTP OAuth2 — ${teile.join('; ')}` : null;
}

/**
 * The last send that failed **at the login** (token retrieval, login or protocol) — cleared by the
 * next successful one. In the process only (unknown after a restart) and only a diagnosis, not an
 * authoritative state: the operations check uses it to show that alerts are currently not getting out,
 * instead of learning that only with the next test mail. A rejected recipient does not count.
 */
export interface VersandStoerung {
  at: string;
  stage: 'token' | 'connection' | 'login' | 'protocol';
  /** Finer kind (`certificate`, `no_tls`, …) — the UI translates it. */
  art?: string;
  /** Foreign text for it (server, library) — never a sentence of our own. */
  detail?: string;
  /** English version for the log. */
  message: string;
}
let letzteStoerung: VersandStoerung | null = null;

export function versandStoerung(): VersandStoerung | null {
  return letzteStoerung;
}

export function meldeVersandStoerung(
  stage: 'token' | 'connection' | 'login' | 'protocol',
  message: string,
  teile: { art?: string; detail?: string } = {}
): void {
  letzteStoerung = {
    at: new Date().toISOString(),
    stage,
    ...(teile.art ? { art: teile.art } : {}),
    ...(teile.detail ? { detail: teile.detail.slice(0, 300) } : {}),
    message: message.slice(0, 500),
  };
}

export function versandGelungen(): void {
  letzteStoerung = null;
}
