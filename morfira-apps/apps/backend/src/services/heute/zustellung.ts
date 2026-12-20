import { routinenLauf } from './routinen.js';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from '../ai/ai-usage.js';
import { runWithEndUser } from '../ai/end-user-context.js';
import { alsPerson } from '../zeilen-sicht.js';
import { applyAppVariables } from '../app-variables.js';
import { isUserSessionRevoked } from '../auth/revoked-tokens.js';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { buildSystemContextTree } from '../context.js';
import { isEmailConfigured, sendEmail } from '../email.js';
import { assistentErlaubt, getInstanceSetting } from '../instance-settings.js';
import { sendToUser } from '../sse-manager.js';
import { spracheVon, text as katalogText, zahl } from '../texte/index.js';
import { pushZurMeldung } from '../push/push.js';
import {
  adresseErlaubt,
  emailDomains,
  empfaengt,
  inRuhezeit,
  ortszeit,
  zustellZeilen,
  type ZustellZeile,
} from './einstellungen.js';
import { erinnerungenZustellen } from './erinnerungen.js';
import { NOTE_PARAM } from './notiz-aufgaben.js';
import { sammle, type Heute, type HeuteEintrag } from './sammler.js';
import {
  abdruckDerEintraege,
  abdruckDesEintrags,
  hatNeues,
  zusammenfassung,
} from './zusammenfassung.js';

/**
 * **Matters and delivery** (ADR 0549; spike V3).
 *
 * The assistant reports in two ways, both computed and without a model:
 *
 * - **the daily summary** — once per person and day at the chosen hour, and only if
 *   the collection is not empty **and something essential has changed since the last one**: an
 *   entry came, went or became more urgent, or there are new changes;
 * - **urgent items** ("Dringendes") — a matter that has become overdue: once, and again only if
 *   its state changes. Never during the person's quiet hours.
 *
 * **One matter, one key, one state** (`heute_meldung`). Whether it is reported is decided by
 * a single statement to the database: insert, or update **if** the fingerprint is a different
 * one. If no row comes back, it has already been reported — even if a second server tries the same
 * at the same instant. There is no state in the process.
 *
 * **Without a session, with the person's rights:** their roles from the database, their groups from
 * the snapshot of the last session (E12), never as admin.
 */

/** The run checks every so many minutes. */
export const INTERVALL_MINUTEN = 5;

/** After this many days Morfira forgets what was reported. */
const GEDAECHTNIS_TAGE = 90;

/** Fixed key: the fingerprint of the most recently delivered summary. */
const ZUSAMMENFASSUNG = 'zusammenfassung';
const laufSchluessel = (tag: string) => `lauf:${tag}`;

/**
 * "Report this matter in this state" — `true` if it is new or its state differs from
 * the last report. The row is at the same time the lock across processes.
 */
export async function merkeMeldung(
  person: string,
  schluessel: string,
  abdruck: string,
  jetzt: Date
): Promise<boolean> {
  // The time comes from the run, not from the database: a pass has exactly one clock.
  const { rowCount } = await pool.query(
    `INSERT INTO app.heute_meldung (person, schluessel, abdruck, gemeldet_am)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (person, schluessel) DO UPDATE
       SET abdruck = EXCLUDED.abdruck, gemeldet_am = EXCLUDED.gemeldet_am
     WHERE app.heute_meldung.abdruck IS DISTINCT FROM EXCLUDED.abdruck`,
    [person, schluessel, abdruck, jetzt]
  );
  return (rowCount ?? 0) > 0;
}

/** A message into the person's bell — without an app, with the key of their matter. */
export async function melde(
  person: string,
  m: {
    angelegenheit: string;
    titel: string;
    text: string | null;
    url: string;
    level: 'info' | 'warning';
  }
): Promise<void> {
  const { rows } = await pool.query<{ id: number; created_at: Date }>(
    `INSERT INTO app.application_notification
       (app_id, recipient, level, title, body, payload, angelegenheit)
     VALUES (NULL, $1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
    [person, m.level, m.titel, m.text, JSON.stringify({ url: m.url }), m.angelegenheit]
  );
  sendToUser(person, 'notification', {
    id: rows[0]!.id,
    appId: null,
    level: m.level,
    title: m.titel,
    createdAt: new Date(rows[0]!.created_at).toISOString(),
    ...(m.text ? { body: m.text } : {}),
    url: m.url,
  });
  // Web push prototype (ADR 0576, spike V6): only with the switch and a signed-in device; the bell
  // remains the binding path. Not awaited — a slow push service does not hold up a run.
  void pushZurMeldung(person, { titel: m.titel, text: m.text, url: m.url, tag: m.angelegenheit });
}

/** The collection of the person without a session: their rights from the database, their groups from E12. */
export function sammleOhneSitzung(
  zeile: Pick<ZustellZeile, 'person' | 'gruppen'>,
  jetzt: Date,
  neuFruehestens?: Date
): Promise<Heute> {
  // The rows the person sees (ADR 0627) — the delivery job itself sees every row (E5), the
  // collection of one person must not.
  return runWithEndUser({ username: zeile.person, groups: zeile.gruppen }, () =>
    alsPerson(zeile.person, { verwalterSiehtAlles: true }, () =>
      sammle({
        // Never as admin: whether someone is admin is in the token, and a run has none (ADR 0423).
        auth: { username: zeile.person, roles: zeile.gruppen, isAdmin: false },
        kontext: async (appId) => {
          const context = buildSystemContextTree({
            appId,
            username: zeile.person,
            isAdmin: false,
          });
          await applyAppVariables(context, appId);
          return context;
        },
        jetzt,
        ...(neuFruehestens ? { neuFruehestens } : {}),
      })
    )
  );
}

/** Where a message about an entry leads — like on the page. */
export function zielVon(e: HeuteEintrag): string {
  if (!e.ort) return '/aufsicht';
  const seite = e.ort.pageSlug ? `/${e.ort.appSlug}/${e.ort.pageSlug}` : `/${e.ort.appSlug}`;
  if (!e.ort.note) return seite;
  // The notebook names the parameter — not every one reads `note` (ADR 0548, addendum).
  const param = encodeURIComponent(e.ort.noteParam ?? NOTE_PARAM);
  return `${seite}?${param}=${encodeURIComponent(e.ort.note)}`;
}

async function letzteZusammenfassung(person: string): Promise<Date | undefined> {
  const { rows } = await pool.query<{ gemeldet_am: Date }>(
    'SELECT gemeldet_am FROM app.heute_meldung WHERE person = $1 AND schluessel = $2',
    [person, ZUSAMMENFASSUNG]
  );
  return rows[0]?.gemeldet_am;
}

export type ZusammenfassungAusgang = 'gemeldet' | 'schon-gelaufen' | 'leer' | 'unveraendert';

/**
 * The daily summary of a person for day `tag`. The row `lauf:<tag>` locks the
 * day **before** computing — a run that fails does not fire anew every five minutes.
 */
export async function taeglicheZusammenfassung(
  zeile: ZustellZeile,
  tag: string,
  jetzt: Date
): Promise<ZusammenfassungAusgang> {
  if (!(await merkeMeldung(zeile.person, laufSchluessel(tag), 'lief', jetzt))) {
    return 'schon-gelaufen';
  }
  const sammlung = await sammleOhneSitzung(zeile, jetzt, await letzteZusammenfassung(zeile.person));
  const text = zusammenfassung(sammlung, await spracheVon(zeile.person));
  if (!text) return 'leer';
  // It is reported if something changed in the entries or there are new changes.
  // The same entries in the same state and nothing new: it stays silent.
  const geaendert = await merkeMeldung(
    zeile.person,
    ZUSAMMENFASSUNG,
    abdruckDerEintraege(sammlung),
    jetzt
  );
  if (!geaendert && !hatNeues(sammlung)) return 'unveraendert';
  // From now on "Neu" (New) counts for the next summary — even if the fingerprint stayed the same.
  await pool.query(
    'UPDATE app.heute_meldung SET gemeldet_am = $3 WHERE person = $1 AND schluessel = $2',
    [zeile.person, ZUSAMMENFASSUNG, jetzt]
  );
  await melde(zeile.person, {
    angelegenheit: `heute:${tag}`,
    titel: text.titel,
    text: text.text,
    url: '/heute',
    level: 'info',
  });
  await perEmail(zeile, text.titel, text.text);
  return 'gemeldet';
}

/** The summary by e-mail (E13) — only to an address in an approved domain. */
async function perEmail(zeile: ZustellZeile, betreff: string, text: string): Promise<void> {
  if (!zeile.perEmail || !zeile.email || !isEmailConfigured()) return;
  // Checked anew on every send: if the operator withdraws a domain, nothing goes there anymore.
  if (!adresseErlaubt(zeile.email, await emailDomains())) return;
  try {
    await sendEmail({ to: zeile.email, subject: betreff, body: text });
  } catch (err) {
    logger.warn({ err, person: zeile.person }, 'heute: summary by e-mail failed');
  }
}

/**
 * Has the workflow's deadline reminder (ADR 0417) of the person already reported this run as overdue?
 * Then the assistant does not report it again.
 */
async function schonErinnert(person: string, e: HeuteEintrag): Promise<boolean> {
  if (e.art !== 'aufgabe') return false;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM app.application_notification
      WHERE recipient = $1 AND level = 'warning' AND angelegenheit IS NULL
        AND payload->>'runId' = $2 LIMIT 1`,
    [person, e.schluessel.slice('aufgabe:'.length)]
  );
  return (rowCount ?? 0) > 0;
}

/** More overdue items at once than this become **one** message — otherwise the dial would be a flood. */
export const DRINGEND_EINZELN_MAX = 3;

/**
 * What has become overdue and has not yet been reported (in this state). Returns the number of
 * **messages**: up to three matters one each, above that a joint one.
 */
export async function dringendes(zeile: ZustellZeile, jetzt: Date): Promise<number> {
  const sammlung = await sammleOhneSitzung(zeile, jetzt);
  const sprache = await spracheVon(zeile.person);
  const neu: HeuteEintrag[] = [];
  for (const e of sammlung.faellig) {
    if (e.dringlichkeit !== 'ueberfaellig') continue;
    if (!(await merkeMeldung(zeile.person, e.schluessel, abdruckDesEintrags(e), jetzt))) continue;
    if (await schonErinnert(zeile.person, e)) continue;
    neu.push(e);
  }
  if (neu.length > DRINGEND_EINZELN_MAX) {
    const gezeigt = neu.slice(0, 5).map((e) => `– ${e.titel}`);
    if (neu.length > gezeigt.length) {
      gezeigt.push(
        katalogText(sprache, 'heute.dringendRest', {
          n: zahl(sprache, neu.length - gezeigt.length),
        })
      );
    }
    await melde(zeile.person, {
      angelegenheit: 'heute:dringend',
      titel: katalogText(sprache, 'heute.dringendSammelTitel', { n: zahl(sprache, neu.length) }),
      text: gezeigt.join('\n'),
      url: '/heute',
      level: 'warning',
    });
    return 1;
  }
  for (const e of neu) {
    await melde(zeile.person, {
      angelegenheit: e.schluessel,
      titel: katalogText(sprache, 'heute.dringendEinzelTitel', { titel: e.titel }),
      text: [e.zusatz, e.ort?.appName].filter(Boolean).join(' · ') || null,
      url: zielVon(e),
      level: 'warning',
    });
  }
  return neu.length;
}

export interface LaufErgebnis {
  personen: number;
  zusammenfassungen: number;
  dringend: number;
  erinnerungen: number;
  routinen: number;
}

/**
 * One pass over everyone who has turned on a delivery. The summary comes at the
 * chosen hour **or after** on the same day — if the server stood still at seven, it comes at
 * eight. Urgent items are checked once per hour and never during quiet hours; what becomes overdue
 * during them is reported by the first pass afterwards.
 */
export async function zustellLauf(jetzt: Date = new Date()): Promise<LaufErgebnis> {
  const ergebnis: LaufErgebnis = {
    personen: 0,
    zusammenfassungen: 0,
    dringend: 0,
    erinnerungen: 0,
    routinen: 0,
  };
  if (!(await assistentErlaubt())) return ergebnis;
  // Reminders (ADR 0571) report at the scheduled time — also with the dial "off": the person has
  // explicitly ordered them. They do not depend on the summary.
  try {
    ergebnis.erinnerungen = await erinnerungenZustellen(jetzt, melde);
  } catch (err) {
    logger.warn({ err }, 'heute: reminders not delivered');
  }
  // Routines (ADR 0572, E25): in the same cycle — they do not depend on the dial, only on the assistant.
  try {
    ergebnis.routinen = await routinenLauf(jetzt, melde);
  } catch (err) {
    logger.warn({ err }, 'heute: routines did not run');
  }
  const instanz = validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY));
  const zurVollenStunde = jetzt.getUTCMinutes() < INTERVALL_MINUTEN;
  for (const zeile of await zustellZeilen()) {
    try {
      const konto = (
        await pool.query<{ locked: boolean }>(
          'SELECT locked FROM app.user_account WHERE lower(login) = lower($1)',
          [zeile.person]
        )
      ).rows[0];
      const darf = empfaengt(zeile, {
        gesperrt: konto?.locked === true,
        sitzungenBeendet: isUserSessionRevoked(zeile.person, undefined, zeile.zuletztDa?.getTime()),
        jetzt,
      });
      if (!darf) continue;
      ergebnis.personen += 1;
      const ort = ortszeit(jetzt, zeile.zeitzone ? validTimezone(zeile.zeitzone) : instanz);
      if (ort.stunde >= zeile.stunde) {
        const ausgang = await taeglicheZusammenfassung(zeile, ort.tag, jetzt);
        if (ausgang === 'gemeldet') ergebnis.zusammenfassungen += 1;
      }
      if (
        zeile.regler === 'zusammenfassung-und-dringendes' &&
        zurVollenStunde &&
        !inRuhezeit(ort.stunde, zeile.ruheVon, zeile.ruheBis)
      ) {
        ergebnis.dringend += await dringendes(zeile, jetzt);
      }
    } catch (err) {
      // A person whose run fails does not hold up the others.
      logger.warn({ err, person: zeile.person }, 'heute: delivery for one person failed');
    }
  }
  await pool.query('DELETE FROM app.heute_meldung WHERE gemeldet_am < $1', [
    new Date(jetzt.getTime() - GEDAECHTNIS_TAGE * 86_400_000),
  ]);
  return ergebnis;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Only in the running server (`index.ts`), never in tests. */
export function initHeuteZustellung(): void {
  if (timer) return;
  timer = setInterval(() => {
    void alsBetrieb('heute', () => zustellLauf()).catch((err: unknown) =>
      logger.warn({ err: String(err) }, 'heute: delivery run failed')
    );
  }, INTERVALL_MINUTEN * 60_000);
  timer.unref?.();
}

export function stopHeuteZustellung(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
