import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import { entfernen, stand } from './assistent.js';
import { gedaechtnis, vergessenFuer } from './assistent-gedaechtnis.js';
import { einstellungen } from './heute/einstellungen.js';
import { geraeteVon } from './push/push.js';
import { storedUserLocale } from './locale.js';

/**
 * **My data at the assistant** (ADR 0578): self-disclosure under Art. 15 GDPR and “delete
 * everything” — for the person themselves, without IT.
 *
 * **One list for three paths.** What belongs to the person is stated here exactly once: the disclosure reads
 * it, “delete everything” and account deletion (`raeumePersonAuf`) delete it via
 * `loescheDatenDerPerson`. A new table of the assistant belongs in **both** lists here; the
 * guard `assistent-auskunft.test.ts` compares them with the `DELETE`s.
 *
 * Deliberately not included: personal MCP accesses and specialist agents derived from templates (they
 * belong to foreign agents of the person, E38 — account deletion clears them additionally), messages in
 * the bell (the person deletes those there), and the endpoints and keys of their push devices: an
 * endpoint is a capability address that has no place in a downloaded file —
 * the disclosure names device and service.
 */

/** Tables with a `person` column that belong entirely to the person — read and deleted. */
export const TABELLEN_DER_PERSON = [
  'heute_stand',
  'heute_meldung',
  'heute_spaeter',
  'erinnerung',
  'routine',
  'lauf_spur',
  'push_abo',
  'assistent_auswahl',
  'user_preference',
] as const;

async function zeilen(sql: string, person: string): Promise<unknown[]> {
  const { rows } = await pool.query<{ zeile: unknown }>(sql, [person]);
  return rows.map((r) => r.zeile);
}

export interface Auskunft {
  erstelltAm: string;
  person: string;
  hinweis: string;
  assistent: unknown;
  einstellungenHeute: unknown;
  gedaechtnis: unknown;
  gespraeche: unknown[];
  erinnerungen: unknown[];
  routinen: unknown[];
  laufSpur: unknown[];
  heuteGemeldet: unknown[];
  heuteZurueckgestellt: unknown[];
  vorlagen: unknown[];
  pushGeraete: unknown[];
  rueckfragen: unknown[];
  /** The language the person chose explicitly (ADR 0589); `null` = none chosen. */
  sprache: string | null;
}

export async function auskunft(person: string): Promise<Auskunft> {
  const assistent = await stand(person);
  let gedaechtnisTeil: unknown;
  try {
    gedaechtnisTeil = await gedaechtnis(person);
  } catch (err) {
    logger.warn({ err }, 'Auskunft: Gedächtnis nicht lesbar');
    gedaechtnisTeil = { verfuegbar: false, fehler: 'Das Gedächtnis war nicht erreichbar.' };
  }
  return {
    erstelltAm: new Date().toISOString(),
    person,
    hinweis:
      'Alles, was Morfira zu dir beim persönlichen Assistenten speichert (Art. 15 DSGVO). ' +
      'Meldungen in der Glocke und persönliche Zugänge für fremde Agenten stehen an ihrem Ort.',
    assistent: {
      eingerichtet: assistent.eingerichtet,
      pausiert: assistent.pausiert,
      anweisung: assistent.anweisung,
      apps: assistent.apps,
    },
    einstellungenHeute: await einstellungen(person),
    gedaechtnis: gedaechtnisTeil,
    gespraeche: await zeilen(
      `SELECT jsonb_build_object('id', id, 'titel', title, 'angelegt', created_at,
                                 'geaendert', updated_at, 'beitraege', messages) AS zeile
         FROM app.ai_conversation WHERE username = $1 AND kind = 'persoenlich' ORDER BY id`,
      person
    ),
    erinnerungen: await zeilen(
      "SELECT to_jsonb(t) - 'person' AS zeile FROM app.erinnerung t WHERE person = $1 ORDER BY id",
      person
    ),
    routinen: await zeilen(
      "SELECT to_jsonb(t) - 'person' AS zeile FROM app.routine t WHERE person = $1 ORDER BY id",
      person
    ),
    laufSpur: await zeilen(
      "SELECT to_jsonb(t) - 'person' AS zeile FROM app.lauf_spur t WHERE person = $1",
      person
    ),
    heuteGemeldet: await zeilen(
      `SELECT jsonb_build_object('angelegenheit', schluessel, 'gemeldetAm', gemeldet_am) AS zeile
         FROM app.heute_meldung WHERE person = $1 ORDER BY gemeldet_am`,
      person
    ),
    heuteZurueckgestellt: await zeilen(
      `SELECT jsonb_build_object('angelegenheit', schluessel, 'bis', bis) AS zeile
         FROM app.heute_spaeter WHERE person = $1 ORDER BY bis`,
      person
    ),
    vorlagen: await zeilen(
      `SELECT jsonb_build_object('id', id, 'aktion', aktion_name, 'werte', params,
                                 'begruendung', begruendung, 'auftrag', auftrag, 'stand', stand,
                                 'erstellt', erstellt_am, 'entschieden', entschieden_am) AS zeile
         FROM app.aktion_vorlage WHERE fuer_person = $1 ORDER BY id`,
      person
    ),
    pushGeraete: await geraeteVon(person),
    rueckfragen: await zeilen(
      `SELECT jsonb_build_object('frage', frage, 'antworten', optionen, 'am', angelegt_am) AS zeile
         FROM app.assistent_auswahl WHERE person = $1 ORDER BY id`,
      person
    ),
    sprache: await storedUserLocale(person),
  };
}

export interface Geloescht {
  gedaechtnis: 'geloescht' | 'ohne-core' | 'nicht-geloescht';
  gespraeche: number;
  vorlagen: number;
}

/**
 * Deletes what belongs to the person at the assistant — except the assistant itself (the
 * caller does that beforehand, because account deletion removes specialist agents in between). If Core fails,
 * it is in the result; the tables in Apps are emptied anyway.
 */
export async function loescheDatenDerPerson(person: string): Promise<Geloescht> {
  let gedaechtnisStand: Geloescht['gedaechtnis'] = 'geloescht';
  try {
    // Even without an assistant: specialist agents may have noted something about the person.
    await vergessenFuer(person);
  } catch (err) {
    if (err instanceof AppError && err.code === 'CORE_NOT_CONNECTED')
      gedaechtnisStand = 'ohne-core';
    else {
      gedaechtnisStand = 'nicht-geloescht';
      logger.warn({ err, person }, 'Gedächtnis im Core nicht gelöscht');
    }
  }
  const { rowCount } = await pool.query(
    `DELETE FROM app.ai_conversation WHERE username = $1 AND kind = 'persoenlich'`,
    [person]
  );
  for (const tabelle of TABELLEN_DER_PERSON) {
    await pool.query(`DELETE FROM app.${tabelle} WHERE person = $1`, [person]);
  }
  // Templates of their assistant (ADR 0562/0568): nobody else may release them (E21) — pending ones
  // lapse. Their wording is a sentence of the person and goes along (E17); action, values and
  // decision stay as evidence.
  const vorlagen = await pool.query(
    `UPDATE app.aktion_vorlage
        SET auftrag = NULL,
            stand = CASE WHEN stand = 'wartet' THEN 'verfallen' ELSE stand END
      WHERE fuer_person = $1`,
    [person]
  );
  return {
    gedaechtnis: gedaechtnisStand,
    gespraeche: rowCount ?? 0,
    vorlagen: vorlagen.rowCount ?? 0,
  };
}

/** “Delete everything” of the person themselves: the assistant with memory, then everything else. */
export async function allesLoeschen(person: string): Promise<Geloescht & { assistent: boolean }> {
  let assistent = false;
  try {
    assistent = await entfernen(person, { gedaechtnisLoeschen: true });
  } catch (err) {
    logger.warn({ err, person }, 'Alles löschen: Assistent nicht entfernt');
  }
  return { assistent, ...(await loescheDatenDerPerson(person)) };
}
