/**
 * Evaluations that the operations check and commissioning (`setup-status.ts`) **share** (ADR 0376, E3).
 * Two answers to the same question — “Is the dev login running?”, “Does an alarm arrive?” — would be the
 * sure way to drift apart: until here the commissioning reported `ok` for sign-in
 * as soon as any further provider ran besides the dev login, and `ok` for the alarm recipient as soon as
 * an address was entered — even if not a single mail could leave the house.
 */

/** The dev login (`local`, ADR 0163): a shared password for every name, `admin` = superadmin. */
export function devLoginAktiv(providerTypes: readonly string[]): boolean {
  return providerTypes.includes('local');
}

/** Instance setting with the last successful test mail: `{ email, at }`. */
export const ALARM_TEST_SETTING = 'ops.alertEmailTest';

export interface AlarmTest {
  email: string;
  at: string;
}

export function parseAlarmTest(raw: string | null): AlarmTest | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return typeof v['email'] === 'string' && typeof v['at'] === 'string'
      ? { email: v['email'], at: v['at'] }
      : null;
  } catch {
    return null;
  }
}

/**
 * All successful test mails, the most recent per address (ADR 0465). Since the recipient list a list
 * `[{ email, at }]`; the form before (a single object) is still read.
 */
export function parseAlarmTests(raw: string | null): AlarmTest[] {
  if (!raw) return [];
  let wert: unknown;
  try {
    wert = JSON.parse(raw);
  } catch {
    return [];
  }
  const liste = Array.isArray(wert) ? wert : [wert];
  const je = new Map<string, AlarmTest>();
  for (const v of liste) {
    const t = parseAlarmTest(JSON.stringify(v ?? null));
    if (!t) continue;
    const alt = je.get(t.email.toLowerCase());
    if (!alt || Date.parse(t.at) > Date.parse(alt.at)) je.set(t.email.toLowerCase(), t);
  }
  return [...je.values()];
}

/** The successful test mail to exactly this address — `null` if there was none. */
export function alarmTestFuer(tests: readonly AlarmTest[], email: string): AlarmTest | null {
  return tests.find((t) => t.email.toLowerCase() === email.toLowerCase()) ?? null;
}

export type AlarmEmpfaengerGrund =
  | 'keineAdresse'
  | 'keinVersand'
  | 'versandUnvollstaendig'
  | 'tokenGescheitert'
  | 'anmeldungAbgelehnt'
  | 'anmeldungProtokoll'
  | 'zertifikatNichtVertraut'
  | 'serverNichtErreichbar'
  | 'ungetestet'
  | 'getestet';

/**
 * Pure: does an alarm arrive? `ok` only when an address is entered, a delivery path is set up and
 * a test mail to **this** address has succeeded — “entered” is not “works” (ADR 0377).
 *
 * In addition (ADR 0438): an incomplete OAuth2 configuration of the delivery (`konfig`) is as bad as
 * no delivery, and a delivery that failed at the access **after** the last successful test mail
 * (`stoerung`: token fetch or sign-in) means: alarms are currently not getting out — even if the
 * test mail arrived once. A later successful delivery clears the fault (`email.ts`).
 */
export function bewerteAlarmEmpfaenger(input: {
  email: string | null;
  smtp: boolean;
  test: AlarmTest | null;
  konfig?: string | null;
  stoerung?: {
    at: string;
    stage: 'token' | 'connection' | 'login' | 'protocol';
    art?: string;
  } | null;
}): { status: 'ok' | 'warn' | 'todo'; grund: AlarmEmpfaengerGrund } {
  if (!input.email) return { status: 'todo', grund: 'keineAdresse' };
  if (!input.smtp) return { status: 'todo', grund: 'keinVersand' };
  if (input.konfig) return { status: 'todo', grund: 'versandUnvollstaendig' };
  const s = input.stoerung;
  if (s && (!input.test || Date.parse(s.at) >= Date.parse(input.test.at))) {
    return {
      status: 'todo',
      grund:
        s.stage === 'token'
          ? 'tokenGescheitert'
          : s.stage === 'login'
            ? 'anmeldungAbgelehnt'
            : s.stage === 'connection'
              ? s.art === 'certificate'
                ? 'zertifikatNichtVertraut'
                : 'serverNichtErreichbar'
              : 'anmeldungProtokoll',
    };
  }
  if (input.test?.email.toLowerCase() !== input.email.toLowerCase()) {
    return { status: 'warn', grund: 'ungetestet' };
  }
  return { status: 'ok', grund: 'getestet' };
}

/**
 * Pure: does an alarm arrive at **all** recipients? (ADR 0465) Per address the same evaluation as until
 * here for the single one (`bewerteAlarmEmpfaenger`, with its own test mail); the worst one applies.
 * Without an address `keineAdresse`. `ungetestet` names the addresses without a successful test mail — whoever adds a new
 * address should see that exactly it is not yet proven.
 */
export function bewerteAlarmEmpfaengerListe(input: {
  emails: readonly string[];
  smtp: boolean;
  tests: readonly AlarmTest[];
  konfig?: string | null;
  stoerung?: NonNullable<Parameters<typeof bewerteAlarmEmpfaenger>[0]['stoerung']> | null;
}): { status: 'ok' | 'warn' | 'todo'; grund: AlarmEmpfaengerGrund; ungetestet: string[] } {
  const gemeinsam = {
    smtp: input.smtp,
    konfig: input.konfig ?? null,
    stoerung: input.stoerung ?? null,
  };
  if (input.emails.length === 0) {
    return { ...bewerteAlarmEmpfaenger({ ...gemeinsam, email: null, test: null }), ungetestet: [] };
  }
  const rang = { ok: 0, warn: 1, todo: 2 } as const;
  let schlechteste: ReturnType<typeof bewerteAlarmEmpfaenger> | null = null;
  const ungetestet: string[] = [];
  for (const email of input.emails) {
    const b = bewerteAlarmEmpfaenger({
      ...gemeinsam,
      email,
      test: alarmTestFuer(input.tests, email),
    });
    if (b.grund === 'ungetestet') ungetestet.push(email);
    if (!schlechteste || rang[b.status] > rang[schlechteste.status]) schlechteste = b;
  }
  return { ...schlechteste!, ungetestet };
}

export type HttpsLage = 'https' | 'lokal' | 'offen' | 'unbekannt';

const LOKAL_RE = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;

/**
 * Pure: how do users reach the instance? Authoritative is the public origin (`CORS_ORIGIN`) —
 * the same address that the frontend serves. `http://localhost` is a deliberate local form
 * (without the prod overlay only on 127.0.0.1, ADR 0311), `http://<network address>` sends credentials in
 * plain text through the network.
 */
export function bewerteHttps(origins: string): HttpsLage {
  const liste = origins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (liste.length === 0) return 'unbekannt';
  let lage: HttpsLage = 'https';
  for (const origin of liste) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      return 'unbekannt';
    }
    if (url.protocol === 'https:') continue;
    if (url.protocol !== 'http:') return 'unbekannt';
    if (!LOKAL_RE.test(url.hostname)) return 'offen';
    lage = 'lokal';
  }
  return lage;
}
