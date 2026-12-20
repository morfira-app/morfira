import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from '../ai/ai-usage.js';
import { isUserSessionRevoked } from '../auth/revoked-tokens.js';
import { getInstanceSetting } from '../instance-settings.js';
import { kalendertag } from '../records/datums-ausdruecke.js';
import { text as katalogText, spracheVon } from '../texte/index.js';
import { einstellungen, inRuhezeit, ortszeit } from './einstellungen.js';

/**
 * **Reminders a person sets for themselves** (ADR 0571).
 *
 * "Erinnere mich Freitag an das Angebot Kaiser" (remind me on Friday about the Kaiser offer) is a row, not a run: at the time it
 * reports **once** in the bell, after that it stays under "Fällig" (Due) on "Heute" (Today) until the person
 * completes it. No model, no effect except on one's own bell — that is why the assistant may
 * create it directly (E28 a), not only suggest it. The single exception: a **tainted** run (Core
 * ADR-102). What injected text demands becomes a suggestion that the person adopts.
 *
 * It is never reported to a locked account and never after "Sitzungen beenden" (end sessions). During the person's
 * quiet hours a reminder waits until the quiet hours are over — it is not lost.
 */

/** A person has at most this many open reminders (created, not completed). */
export const ERINNERUNGEN_MAX = 50;
/** At most this far ahead. */
export const ERINNERUNG_HOECHSTENS_TAGE = 366;
export const ERINNERUNG_TEXT_MAX = 500;

export interface Bezug {
  app: string;
  tabelle?: string;
  schluessel?: string;
}

export interface Erinnerung {
  id: number;
  text: string;
  faelligAm: string;
  ganztags: boolean;
  bezug: Bezug | null;
  quelle: 'person' | 'assistent';
  vorschlag: boolean;
  auftrag: string | null;
  gemeldetAm: string | null;
  erledigtAm: string | null;
  /** Conditional resubmission (ADR 0581): only report if the data state still holds then. */
  nurWenn: NurWenn | null;
  /** Why it lapsed without a report — set when the condition no longer held. */
  entfallen: string | null;
  /**
   * The zone in which the time is meant — the person's, otherwise the instance's. The page shows the
   * time in it, not in the browser's zone: otherwise "08:00" would show up where "09:00" was entered
   * as soon as browser and person are in different zones (acceptance 5B, 2026-12-02).
   */
  zeitzone?: string;
}

interface Zeile {
  id: string;
  text: string;
  faellig_am: Date;
  ganztags: boolean;
  bezug: Bezug | null;
  quelle: 'person' | 'assistent';
  vorschlag: boolean;
  auftrag: string | null;
  gemeldet_am: Date | null;
  erledigt_am: Date | null;
  nur_wenn: NurWenn | null;
  entfallen: string | null;
}

const SPALTEN =
  'id, text, faellig_am, ganztags, bezug, quelle, vorschlag, auftrag, gemeldet_am, erledigt_am, ' +
  'nur_wenn, entfallen';

function aus(z: Zeile): Erinnerung {
  return {
    id: Number(z.id),
    text: z.text,
    faelligAm: new Date(z.faellig_am).toISOString(),
    ganztags: z.ganztags,
    bezug: z.bezug,
    quelle: z.quelle,
    vorschlag: z.vorschlag,
    auftrag: z.auftrag,
    gemeldetAm: z.gemeldet_am ? new Date(z.gemeldet_am).toISOString() : null,
    erledigtAm: z.erledigt_am ? new Date(z.erledigt_am).toISOString() : null,
    nurWenn: z.nur_wenn ?? null,
    entfallen: z.entfallen ?? null,
  };
}

// ── Conditional resubmission (ADR 0581) ───────────────────────────────────────────────────────

/**
 * "Only if the offer is still open then": a field of a record against a value. Deliberately
 * only equal/unequal on **one** field — a resubmission needs no more, and every further
 * form would be a query language that nobody checks.
 */
export interface NurWenn {
  app: string;
  tabelle: string;
  schluessel: string;
  feld: string;
  vergleich: 'gleich' | 'ungleich';
  wert: string;
}

export function nurWennPruefen(b: unknown): NurWenn | null {
  if (b === null || b === undefined) return null;
  if (typeof b !== 'object' || Array.isArray(b)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'nurWenn: { app, tabelle, schluessel, feld, vergleich, wert }'
    );
  }
  const r = b as Record<string, unknown>;
  const wort = (name: string, max = 200): string => {
    const v = r[name];
    if (typeof v !== 'string' || !v.trim() || v.length > max) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `nurWenn.${name}: text up to ${max} characters`
      ).withMessageKey('serverErrors.erinnerungen.nurWennText', { name, max });
    }
    return v.trim();
  };
  const vergleich = r['vergleich'] ?? 'gleich';
  if (vergleich !== 'gleich' && vergleich !== 'ungleich') {
    throw new AppError(400, 'BAD_REQUEST', 'nurWenn.vergleich: gleich or ungleich').withMessageKey(
      'serverErrors.erinnerungen.nurWennVergleich'
    );
  }
  const feld = wort('feld', 100);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(feld)) {
    throw new AppError(400, 'BAD_REQUEST', 'nurWenn.feld: a field name').withMessageKey(
      'serverErrors.erinnerungen.nurWennFeld'
    );
  }
  const wert = r['wert'];
  if (typeof wert !== 'string' && typeof wert !== 'number' && typeof wert !== 'boolean') {
    throw new AppError(400, 'BAD_REQUEST', 'nurWenn.wert: text, number or yes/no').withMessageKey(
      'serverErrors.erinnerungen.nurWennWert'
    );
  }
  return {
    app: wort('app'),
    tabelle: wort('tabelle'),
    schluessel: wort('schluessel'),
    feld,
    vergleich,
    wert: String(wert).slice(0, 200),
  };
}

/** Does the condition hold for this value? Comparison as text, case-insensitive (pure). */
export function bedingungGilt(n: NurWenn, ist: unknown): boolean {
  const a = String(ist ?? '')
    .trim()
    .toLowerCase();
  const b = n.wert.trim().toLowerCase();
  return n.vergleich === 'gleich' ? a === b : a !== b;
}

/** The reason a reminder lapses, in the person's language — for the "Heute" (Today) page (pure). */
export function entfallGrund(n: NurWenn, ist: unknown, sprache: string = 'de'): string {
  const wert =
    ist === null || ist === undefined || ist === ''
      ? katalogText(sprache, 'heute.entfallLeer')
      : String(ist);
  return katalogText(
    sprache,
    n.vergleich === 'gleich' ? 'heute.entfallGleich' : 'heute.entfallUngleich',
    { feld: n.feld, ist: wert.slice(0, 120), soll: n.wert.slice(0, 120) }
  ).slice(0, 300);
}

// ── Time ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Day, optionally with a time. Seconds (and fractions) are accepted by the check and dropped:
 * a model wrote `2026-12-03 09:00:00` in acceptance — a reminder to the second does not
 * exist, yet it was rejected (ADR 0571, addendum).
 */
const WANN = /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?)?$/;

/** How far `zone` deviates from UTC at time `t`, in milliseconds (pure). */
function versatz(t: number, zone: string): number {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(t));
  const n = (art: string) => Number(p.find((x) => x.type === art)?.value ?? 0);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - t;
}

/**
 * Local time `tag` `stunde`:`minute` in `zone` as a point in time (pure). Approximated twice so that the
 * day of the clock change is also right; a time that does not exist on that day slips forward.
 */
export function zeitpunktInZone(tag: string, stunde: number, minute: number, zone: string): Date {
  const [j, m, d] = tag.split('-').map(Number) as [number, number, number];
  const wand = Date.UTC(j, m - 1, d, stunde, minute);
  let t = wand - versatz(wand, zone);
  t = wand - versatz(t, zone);
  return new Date(t);
}

/**
 * From `JJJJ-MM-TT` or `JJJJ-MM-TT HH:MM` (YYYY-MM-DD, also with `T`, also with seconds; local time of the person) the point in time (pure). A day without
 * a time reports at the hour at which the person gets their summary.
 */
export function wannAus(
  wann: string,
  lage: { zone: string; stunde: number; jetzt: Date }
): { faelligAm: Date; ganztags: boolean } {
  const m = WANN.exec(wann.trim());
  if (!m) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'faellig: expected YYYY-MM-DD or YYYY-MM-DD HH:MM, e.g. 2026-12-04 09:00'
    ).withMessageKey('serverErrors.erinnerungen.faelligFormat');
  }
  const [, tag, hh, mm] = m;
  const probe = new Date(`${tag!}T12:00:00Z`);
  if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== tag) {
    throw new AppError(400, 'BAD_REQUEST', `faellig: ${tag!} is not a calendar day`).withMessageKey(
      'serverErrors.erinnerungen.faelligNoDay',
      { day: tag! }
    );
  }
  const ganztags = hh === undefined;
  const faelligAm = zeitpunktInZone(
    tag!,
    ganztags ? lage.stunde : Number(hh),
    Number(mm ?? 0),
    lage.zone
  );
  // A day without a time may be today even if the hour has passed — then it reports right away.
  const heute = kalendertag(lage.jetzt, lage.zone);
  if (ganztags ? tag! < heute : faelligAm.getTime() < lage.jetzt.getTime() - 60_000) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `faellig is in the past — today is ${heute} (${lage.zone})`
    ).withMessageKey('serverErrors.erinnerungen.faelligPast', { today: heute, zone: lage.zone });
  }
  if (faelligAm.getTime() > lage.jetzt.getTime() + ERINNERUNG_HOECHSTENS_TAGE * 86_400_000) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `faellig is more than ${ERINNERUNG_HOECHSTENS_TAGE} days ahead`
    ).withMessageKey('serverErrors.erinnerungen.faelligTooFar', {
      days: ERINNERUNG_HOECHSTENS_TAGE,
    });
  }
  return { faelligAm, ganztags };
}

/** The person's time zone and hour — their own, otherwise the instance's and 7 o'clock. */
async function lageDer(person: string): Promise<{ zone: string; stunde: number }> {
  const [eigene, instanz] = await Promise.all([
    einstellungen(person),
    getInstanceSetting(AI_USAGE_TIMEZONE_KEY),
  ]);
  return {
    zone: eigene.zeitzone ? validTimezone(eigene.zeitzone) : validTimezone(instanz),
    stunde: eigene.stunde,
  };
}

// ── Creating and maintaining ──────────────────────────────────────────────────────────────────

export interface NeueErinnerung {
  text: string;
  faellig: string;
  bezug?: Bezug | null;
  quelle: 'person' | 'assistent';
  vorschlag?: boolean;
  auftrag?: string | null;
  nurWenn?: NurWenn | null;
}

function bezugPruefen(b: unknown): Bezug | null {
  if (b === null || b === undefined) return null;
  if (typeof b !== 'object' || Array.isArray(b)) {
    throw new AppError(400, 'BAD_REQUEST', 'bezug: { app, tabelle?, schluessel? }');
  }
  const r = b as Record<string, unknown>;
  const wort = (v: unknown, name: string): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string' || v.length > 200) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `bezug.${name}: text up to 200 characters`
      ).withMessageKey('serverErrors.erinnerungen.bezugText', { name });
    }
    return v;
  };
  const app = wort(r['app'], 'app');
  if (!app) {
    throw new AppError(400, 'BAD_REQUEST', 'bezug.app is missing').withMessageKey(
      'serverErrors.erinnerungen.bezugAppMissing'
    );
  }
  const tabelle = wort(r['tabelle'], 'tabelle');
  const schluessel = wort(r['schluessel'], 'schluessel');
  return { app, ...(tabelle ? { tabelle } : {}), ...(schluessel ? { schluessel } : {}) };
}

export async function legeAn(
  person: string,
  neu: NeueErinnerung,
  jetzt: Date = new Date()
): Promise<Erinnerung> {
  const text = typeof neu.text === 'string' ? neu.text.trim() : '';
  if (!text || text.length > ERINNERUNG_TEXT_MAX) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `text: 1 to ${ERINNERUNG_TEXT_MAX} characters`
    ).withMessageKey('serverErrors.erinnerungen.textLength', { max: ERINNERUNG_TEXT_MAX });
  }
  if (typeof neu.faellig !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'faellig is missing').withMessageKey(
      'serverErrors.erinnerungen.faelligMissing'
    );
  }
  const bezug = bezugPruefen(neu.bezug);
  const nurWenn = nurWennPruefen(neu.nurWenn);
  const lage = await lageDer(person);
  const { faelligAm, ganztags } = wannAus(neu.faellig, { ...lage, jetzt });
  const offen = await pool.query<{ n: string }>(
    'SELECT count(*) AS n FROM app.erinnerung WHERE person = $1 AND erledigt_am IS NULL',
    [person]
  );
  if (Number(offen.rows[0]?.n ?? 0) >= ERINNERUNGEN_MAX) {
    throw new AppError(
      409,
      'CONFLICT',
      `At most ${ERINNERUNGEN_MAX} open reminders — complete or delete one first`
    ).withMessageKey('serverErrors.erinnerungen.tooMany', { max: ERINNERUNGEN_MAX });
  }
  const { rows } = await pool.query<Zeile>(
    `INSERT INTO app.erinnerung
       (person, text, faellig_am, ganztags, bezug, quelle, vorschlag, auftrag, nur_wenn)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${SPALTEN}`,
    [
      person,
      text,
      faelligAm,
      ganztags,
      bezug ? JSON.stringify(bezug) : null,
      neu.quelle,
      neu.vorschlag === true,
      neu.auftrag ? neu.auftrag.slice(0, 2000) : null,
      nurWenn ? JSON.stringify(nurWenn) : null,
    ]
  );
  return { ...aus(rows[0]!), zeitzone: lage.zone };
}

/** What has lapsed without a report in the last seven days (ADR 0581) — newest first. */
export async function entfallene(person: string): Promise<Erinnerung[]> {
  const { rows } = await pool.query<Zeile>(
    `SELECT ${SPALTEN} FROM app.erinnerung
      WHERE person = $1 AND entfallen IS NOT NULL AND erledigt_am > now() - interval '7 days'
      ORDER BY erledigt_am DESC, id DESC LIMIT 20`,
    [person]
  );
  return rows.map(aus);
}

/** The person's open reminders (not completed), earliest first. */
export async function offene(person: string): Promise<Erinnerung[]> {
  const { rows } = await pool.query<Zeile>(
    `SELECT ${SPALTEN} FROM app.erinnerung
      WHERE person = $1 AND erledigt_am IS NULL
      ORDER BY faellig_am, id`,
    [person]
  );
  const { zone } = await lageDer(person);
  return rows.map((z) => ({ ...aus(z), zeitzone: zone }));
}

/** Changes one's own reminder; someone else's answers like a missing one. */
async function eigene(person: string, id: number, sql: string): Promise<Erinnerung> {
  const { rows } = await pool.query<Zeile>(
    `UPDATE app.erinnerung SET ${sql} WHERE id = $1 AND person = $2 RETURNING ${SPALTEN}`,
    [id, person]
  );
  if (!rows[0]) {
    throw new AppError(404, 'NOT_FOUND', 'Reminder not found').withMessageKey(
      'serverErrors.erinnerungen.notFound'
    );
  }
  return aus(rows[0]);
}

export function erledige(person: string, id: number): Promise<Erinnerung> {
  return eigene(person, id, 'erledigt_am = coalesce(erledigt_am, now())');
}

/** Adopt a suggestion of the assistant — from now on it reports. */
export function uebernimm(person: string, id: number): Promise<Erinnerung> {
  return eigene(person, id, 'vorschlag = false');
}

export async function loesche(person: string, id: number): Promise<void> {
  const { rowCount } = await pool.query(
    'DELETE FROM app.erinnerung WHERE id = $1 AND person = $2',
    [id, person]
  );
  if (!rowCount) {
    throw new AppError(404, 'NOT_FOUND', 'Reminder not found').withMessageKey(
      'serverErrors.erinnerungen.notFound'
    );
  }
}

/**
 * What is under "Fällig" (Due): reported and due, not completed reminders (no suggestions).
 * A suggestion that is adopted after its time has passed shows up immediately.
 */
export async function faelligeFuerHeute(person: string, jetzt: Date): Promise<Erinnerung[]> {
  const { rows } = await pool.query<Zeile>(
    `SELECT ${SPALTEN} FROM app.erinnerung
      WHERE person = $1 AND erledigt_am IS NULL AND NOT vorschlag AND faellig_am <= $2
      ORDER BY faellig_am, id`,
    [person, jetzt]
  );
  return rows.map(aus);
}

// ── Delivering ───────────────────────────────────────────────────────────────────────────────

export interface Melder {
  (
    person: string,
    m: { angelegenheit: string; titel: string; text: string | null; url: string; level: 'info' }
  ): Promise<void>;
}

/**
 * Reports every due reminder **once** in the bell. The row is claimed before the report
 * (`gemeldet_am`) — a second server at the same instant finds it already claimed. Whoever is locked,
 * has done "Sitzungen beenden" (end sessions) or is in their quiet hours gets nothing; the reminder stays
 * open and reports on the first pass afterwards.
 */
export async function erinnerungenZustellen(jetzt: Date, melde: Melder): Promise<number> {
  const { rows } = await pool.query<{
    id: string;
    person: string;
    text: string;
    locked: boolean | null;
    zeitzone: string | null;
    ruhe_von: number | null;
    ruhe_bis: number | null;
    zuletzt_da: Date | null;
    nur_wenn: NurWenn | null;
    gruppen: string[] | null;
  }>(
    `SELECT e.id, e.person, e.text, k.locked, s.zeitzone, s.ruhe_von, s.ruhe_bis, s.zuletzt_da,
            e.nur_wenn, s.gruppen
       FROM app.erinnerung e
       LEFT JOIN app.user_account k ON lower(k.login) = lower(e.person)
       LEFT JOIN app.heute_stand s ON s.person = e.person
      WHERE e.gemeldet_am IS NULL AND NOT e.vorschlag AND e.erledigt_am IS NULL
        AND e.faellig_am <= $1
      ORDER BY e.faellig_am, e.id
      LIMIT 500`,
    [jetzt]
  );
  if (rows.length === 0) return 0;
  const instanz = validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY));
  let gemeldet = 0;
  for (const r of rows) {
    // No account (deleted) or locked: report nothing — account deletion clears the row away.
    if (r.locked !== false) continue;
    if (isUserSessionRevoked(r.person, undefined, r.zuletzt_da?.getTime())) continue;
    const ort = ortszeit(jetzt, r.zeitzone ? validTimezone(r.zeitzone) : instanz);
    if (inRuhezeit(ort.stunde, r.ruhe_von, r.ruhe_bis)) continue;
    const sprache = await spracheVon(r.person);
    // Conditional resubmission (ADR 0581): look it up with the person's rights, without a model. If the
    // condition no longer holds, the reminder lapses silently; if nothing is readable, it reminds anyway.
    let zusatz: string | null = null;
    if (r.nur_wenn) {
      const stand = await nachsehen(r.person, r.nur_wenn, r.gruppen ?? []);
      if (stand.lesbar && !bedingungGilt(r.nur_wenn, stand.ist)) {
        await pool.query(
          `UPDATE app.erinnerung SET erledigt_am = $2, entfallen = $3
            WHERE id = $1 AND gemeldet_am IS NULL AND erledigt_am IS NULL`,
          [r.id, jetzt, entfallGrund(r.nur_wenn, stand.ist, sprache)]
        );
        continue;
      }
      if (!stand.lesbar) zusatz = katalogText(sprache, 'heute.erinnerungBedingungUnpruefbar');
    }
    const belegt = await pool.query(
      'UPDATE app.erinnerung SET gemeldet_am = $2 WHERE id = $1 AND gemeldet_am IS NULL',
      [r.id, jetzt]
    );
    if (!belegt.rowCount) continue;
    try {
      await melde(r.person, {
        angelegenheit: `erinnerung:${r.id}`,
        titel: katalogText(sprache, 'heute.erinnerungTitel', {
          text: r.text.length > 120 ? `${r.text.slice(0, 117)}…` : r.text,
        }),
        text: [r.text.length > 120 ? r.text : null, zusatz].filter(Boolean).join(' ') || null,
        url: '/heute',
        level: 'info',
      });
      gemeldet += 1;
    } catch (err) {
      // Claimed but not reported: it is still under "Fällig" (Due) — do not repeat, otherwise
      // it rings twice on a half failure.
      logger.warn({ err, person: r.person }, 'reminder: delivery failed');
    }
  }
  return gemeldet;
}

/**
 * Read the data state of a condition with the person's rights — the same path as the replay
 * of the routines (`spielNach`): access on behalf, page permission of the person, no model.
 */
async function nachsehen(
  person: string,
  n: NurWenn,
  gruppen: string[]
): Promise<{ lesbar: boolean; ist: unknown }> {
  try {
    const { spielNach } = await import('./routinen.js');
    const e = await spielNach(
      person,
      [
        {
          tool: 'apps_query_records',
          args: {
            app: n.app,
            collection: n.tabelle,
            filters: { record_key: n.schluessel },
            limit: 1,
          },
        },
      ],
      gruppen
    );
    const zeile = e.fehler ? undefined : e.schritte[0]?.zeilen[0];
    if (!zeile || !(n.feld in zeile)) return { lesbar: false, ist: null };
    return { lesbar: true, ist: zeile[n.feld] };
  } catch (err) {
    logger.warn({ err, person }, 'reminder: condition could not be checked');
    return { lesbar: false, ist: null };
  }
}
