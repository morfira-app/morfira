import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';
import { isTimezoneName } from '../ai/ai-usage.js';
import { getInstanceSetting } from '../instance-settings.js';

/**
 * **How a person hears from "Heute" (Today)** (ADR 0549).
 *
 * Delivery is **off** until the person turns it on — nobody gets messages they did not
 * order. Everything here belongs to the person: there is no way to read or set the settings of
 * anyone else.
 */

export const REGLER = ['aus', 'zusammenfassung', 'zusammenfassung-und-dringendes'] as const;
export type Regler = (typeof REGLER)[number];

/** Without a sign of life for this many days, Morfira delivers nothing anymore (like E8 for the assistant). */
export const ZUSTELLUNG_LEBENSZEICHEN_TAGE = 30;

/** The domains a summary may be sent to by e-mail (E13) — comma-separated. */
export const EMAIL_DOMAINS_KEY = 'assistent.email.domains';

export interface HeuteEinstellungen {
  regler: Regler;
  /** Hour (0–23) of the daily summary, in the person's time zone. */
  stunde: number;
  /** `null`: the instance's time zone. */
  zeitzone: string | null;
  /** Quiet hours from–to (hours); nothing urgent comes through during them. Both or none. */
  ruheVon: number | null;
  ruheBis: number | null;
  email: string | null;
  perEmail: boolean;
}

export interface ZustellZeile extends HeuteEinstellungen {
  person: string;
  gruppen: string[];
  zuletztDa: Date | null;
}

interface Zeile {
  person: string;
  regler: Regler;
  stunde: number;
  zeitzone: string | null;
  ruhe_von: number | null;
  ruhe_bis: number | null;
  email: string | null;
  per_email: boolean;
  gruppen: string[];
  zuletzt_da: Date | null;
}

const SPALTEN = `person, regler, stunde, zeitzone, ruhe_von, ruhe_bis, email, per_email, gruppen,
  zuletzt_da`;

const VORGABE: HeuteEinstellungen = {
  regler: 'aus',
  stunde: 7,
  zeitzone: null,
  ruheVon: null,
  ruheBis: null,
  email: null,
  perEmail: false,
};

function ausZeile(z: Zeile): ZustellZeile {
  return {
    person: z.person,
    regler: z.regler,
    stunde: z.stunde,
    zeitzone: z.zeitzone,
    ruheVon: z.ruhe_von,
    ruheBis: z.ruhe_bis,
    email: z.email,
    perEmail: z.per_email,
    gruppen: z.gruppen ?? [],
    zuletztDa: z.zuletzt_da,
  };
}

export async function einstellungen(person: string): Promise<HeuteEinstellungen> {
  const { rows } = await pool.query<Zeile>(
    `SELECT ${SPALTEN} FROM app.heute_stand WHERE person = $1`,
    [person]
  );
  if (!rows[0]) return { ...VORGABE };
  const z = ausZeile(rows[0]);
  // Only what belongs to the person as a setting — groups and signs of life are bookkeeping.
  return {
    regler: z.regler,
    stunde: z.stunde,
    zeitzone: z.zeitzone,
    ruheVon: z.ruheVon,
    ruheBis: z.ruheBis,
    email: z.email,
    perEmail: z.perEmail,
  };
}

// ── The address (E13) ─────────────────────────────────────────────────────────────────────────

/** The allowed domains from the instance setting (pure): lowercase, without `@`, without empty ones. */
export function domainsAus(roh: string | null | undefined): string[] {
  return [
    ...new Set(
      (roh ?? '')
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
        .filter((d) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d))
    ),
  ];
}

export async function emailDomains(): Promise<string[]> {
  return domainsAus(await getInstanceSetting(EMAIL_DOMAINS_KEY));
}

const ADRESSE = /^[^\s@<>,;"']+@([a-z0-9-]+(\.[a-z0-9-]+)+)$/i;

/** Is the address in an allowed domain (pure)? Without an allowed domain: never. */
export function adresseErlaubt(adresse: string, domains: readonly string[]): boolean {
  const domain = ADRESSE.exec(adresse)?.[1]?.toLowerCase();
  return !!domain && domains.includes(domain);
}

// ── Setting ───────────────────────────────────────────────────────────────────────────────────

const stunde = (v: unknown, name: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 23) {
    throw new AppError(400, 'BAD_REQUEST', `${name} must be an hour from 0 to 23`).withMessageKey(
      'serverErrors.einstellungen.hourRange',
      { name }
    );
  }
  return v;
};

/**
 * From what the person sends, the new settings (pure, throws 400) — only named fields
 * change. An address must be in an allowed domain; without an allowed domain Morfira
 * accepts none.
 */
export function mitAenderung(
  vorher: HeuteEinstellungen,
  body: Record<string, unknown>,
  domains: readonly string[]
): HeuteEinstellungen {
  const neu = { ...vorher };
  if ('regler' in body) {
    if (!REGLER.includes(body['regler'] as Regler)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `regler must be one of ${REGLER.join(', ')}`
      ).withMessageKey('serverErrors.einstellungen.reglerOneOf', { values: REGLER.join(', ') });
    }
    neu.regler = body['regler'] as Regler;
  }
  if ('stunde' in body) neu.stunde = stunde(body['stunde'], 'stunde');
  if ('zeitzone' in body) {
    const z = body['zeitzone'];
    if (z !== null && (typeof z !== 'string' || !isTimezoneName(z))) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'zeitzone must be a name like Europe/Berlin'
      ).withMessageKey('serverErrors.einstellungen.timezoneName');
    }
    neu.zeitzone = z;
  }
  if ('ruheVon' in body || 'ruheBis' in body) {
    const von = body['ruheVon'] ?? null;
    const bis = body['ruheBis'] ?? null;
    if ((von === null) !== (bis === null)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'A quiet period needs a start and an end'
      ).withMessageKey('serverErrors.einstellungen.quietPeriodBounds');
    }
    neu.ruheVon = von === null ? null : stunde(von, 'ruheVon');
    neu.ruheBis = bis === null ? null : stunde(bis, 'ruheBis');
  }
  if ('email' in body) {
    const e = typeof body['email'] === 'string' ? body['email'].trim() : '';
    if (e === '') neu.email = null;
    else if (e.length > 254 || !adresseErlaubt(e, domains)) {
      throw domains.length === 0
        ? new AppError(
            400,
            'BAD_REQUEST',
            'No domain is approved for e-mail summaries on this instance'
          ).withMessageKey('serverErrors.einstellungen.noEmailDomain')
        : new AppError(
            400,
            'BAD_REQUEST',
            `The address must be in an approved domain: ${domains.join(', ')}`
          ).withMessageKey('serverErrors.einstellungen.emailDomainRequired', {
            domains: domains.join(', '),
          });
    } else neu.email = e;
  }
  if ('perEmail' in body) neu.perEmail = body['perEmail'] === true;
  // By e-mail without an address would be a switch that does nothing.
  if (!neu.email) neu.perEmail = false;
  return neu;
}

export async function setzeEinstellungen(person: string, e: HeuteEinstellungen): Promise<void> {
  await pool.query(
    `INSERT INTO app.heute_stand
       (person, regler, stunde, zeitzone, ruhe_von, ruhe_bis, email, per_email)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (person) DO UPDATE
       SET regler = EXCLUDED.regler, stunde = EXCLUDED.stunde, zeitzone = EXCLUDED.zeitzone,
           ruhe_von = EXCLUDED.ruhe_von, ruhe_bis = EXCLUDED.ruhe_bis, email = EXCLUDED.email,
           per_email = EXCLUDED.per_email, geaendert_am = now()`,
    [person, e.regler, e.stunde, e.zeitzone, e.ruheVon, e.ruheBis, e.email, e.perEmail]
  );
}

// ── Remembering the session (E12) ─────────────────────────────────────────────────────────────

/**
 * The person was here — with these groups. A run without a session computes with them (E12): groups from
 * OIDC and LDAP are only in the sign-in token. Written at most once per hour, unless the
 * groups have changed; if it fails, the call does not fail.
 */
export function merkeSitzung(auth: { username: string; roles: string[] }): void {
  const gruppen = [...new Set(auth.roles)].sort();
  void pool
    .query(
      `INSERT INTO app.heute_stand (person, gruppen, zuletzt_da) VALUES ($1, $2, now())
       ON CONFLICT (person) DO UPDATE SET gruppen = EXCLUDED.gruppen, zuletzt_da = now()
        WHERE app.heute_stand.zuletzt_da IS NULL
           OR app.heute_stand.zuletzt_da < now() - interval '1 hour'
           OR app.heute_stand.gruppen IS DISTINCT FROM EXCLUDED.gruppen`,
      [auth.username, gruppen]
    )
    .catch((err: unknown) => {
      logger.warn({ err }, 'heute: Sitzung konnte nicht gemerkt werden');
    });
}

/** Everyone who has turned on a delivery. */
export async function zustellZeilen(): Promise<ZustellZeile[]> {
  const { rows } = await pool.query<Zeile>(
    `SELECT ${SPALTEN} FROM app.heute_stand WHERE regler <> 'aus' ORDER BY person`
  );
  return rows.map(ausZeile);
}

/**
 * Does this person currently get anything delivered (pure)? Not without a sign of life, not with a
 * locked account, not after "Sitzungen beenden" (end sessions) — the snapshot of their groups is then too
 * old to compute with.
 */
export function empfaengt(
  zeile: Pick<ZustellZeile, 'regler' | 'zuletztDa'>,
  lage: { gesperrt: boolean; sitzungenBeendet: boolean; jetzt: Date }
): boolean {
  if (zeile.regler === 'aus' || !zeile.zuletztDa) return false;
  if (lage.gesperrt || lage.sitzungenBeendet) return false;
  const still = lage.jetzt.getTime() - zeile.zuletztDa.getTime();
  return still <= ZUSTELLUNG_LEBENSZEICHEN_TAGE * 86_400_000;
}

/** Hour and calendar day of `jetzt` in `zeitzone` (pure). */
export function ortszeit(jetzt: Date, zeitzone: string): { tag: string; stunde: number } {
  const teile = new Intl.DateTimeFormat('en-CA', {
    timeZone: zeitzone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(jetzt);
  const t = (art: string) => teile.find((p) => p.type === art)?.value ?? '';
  return { tag: `${t('year')}-${t('month')}-${t('day')}`, stunde: Number(t('hour')) };
}

/** Does `stunde` fall in the quiet hours (pure)? Across midnight (22–6) as during the day (12–14); from = to: never. */
export function inRuhezeit(stunde: number, von: number | null, bis: number | null): boolean {
  if (von === null || bis === null || von === bis) return false;
  return von < bis ? stunde >= von && stunde < bis : stunde >= von || stunde < bis;
}
