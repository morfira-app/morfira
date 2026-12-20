import { pool } from '../../db/pool.js';
import { appsDerPerson, type Aufseher } from '../aufsicht.js';
import { elementeDerSeiten } from '../seitenrecht/elemente.js';
import { sichtbareSeiten } from '../seitenrecht/sichtbar.js';
import { offene } from './erinnerungen.js';
import { routinenDer } from './routinen.js';
import type { Heute, HeuteEintrag } from './sammler.js';
import { datum, spracheVon, text as katalogText, type TextKey } from '../texte/index.js';

/**
 * **The handover** (ADR 0573): whoever falls ill, goes on vacation or leaves hands the substitute
 * what is open. Morfira assembles it **without a model** — from "Heute" (Today) (due, waiting, put
 * off), the person's own routines and reminders and what the person stands for (workflows, access
 * of external agents). The memory does not go along (I9).
 *
 * From it a **private note of the person** is made: they add to it and share it themselves. It is created
 * via the notebook routes (with their permissions) in a notebook the person chooses — only
 * those they may write to are listed here.
 */

export interface UebergabeOrt {
  appId: number;
  appSlug: string;
  appName: string;
  pageId: number;
  pageSlug: string;
  pageTitle: string;
  elementId: number;
  /** The address parameter under which the notebook reads the open page (default `note`). */
  noteParam: string;
}

export interface Uebergabe {
  titel: string;
  markdown: string;
  orte: UebergabeOrt[];
}

const TAKT: Record<string, TextKey> = {
  taeglich: 'heute.taktTaeglich',
  werktags: 'heute.taktWerktags',
  woechentlich: 'heute.taktWoechentlich',
  monatlich: 'heute.taktMonatlich',
};

function zeile(e: HeuteEintrag, tag: (iso: string) => string, sprache: string): string {
  const teile = [
    e.zusatz,
    e.ort?.appName,
    e.frist ? katalogText(sprache, 'heute.markeBis', { tag: tag(e.frist) }) : null,
  ].filter(Boolean);
  return `- [ ] ${e.titel}${teile.length ? ` — ${teile.join(' · ')}` : ''}`;
}

/**
 * The text (pure except for the queries): sections only if they contain something. It is in
 * `sprache` — the language of the person it is for (default: looked up for the author).
 */
export async function uebergabe(
  auth: Aufseher,
  heute: Heute,
  name: string,
  jetzt: Date = new Date(),
  sprache?: string
): Promise<Uebergabe> {
  const person = auth.username;
  const lang = sprache ?? (await spracheVon(person));
  const t = (key: TextKey, werte?: Record<string, string | number>) =>
    katalogText(lang, key, werte);
  const tag = (iso: string) =>
    datum(lang, `${iso.slice(0, 10)}T12:00:00Z`, {
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  const [routinen, erinnerungen, workflows, zugaenge, apps] = await Promise.all([
    routinenDer(person),
    offene(person),
    pool.query<{ name: string; trigger_type: string; is_active: boolean }>(
      `SELECT name, trigger_type, is_active FROM app.workflow
        WHERE lower(verantwortlich) = lower($1) ORDER BY name`,
      [person]
    ),
    pool.query<{ name: string }>(
      `SELECT name FROM app.mcp_client
        WHERE revoked_at IS NULL AND besitzer IS NULL AND NOT coalesce(im_auftrag, false)
          AND lower(verantwortlich) = lower($1) ORDER BY name`,
      [person]
    ),
    appsDerPerson(auth),
  ]);

  const titel = t('heute.uebergabeTitel', {
    name,
    datum: datum(lang, jetzt, { day: 'numeric', month: 'numeric', year: 'numeric' }),
  });
  const abschnitte: string[] = [`# ${titel}`, t('heute.uebergabeHinweis')];
  const abschnitt = (ueberschrift: string, zeilen: string[]) => {
    if (zeilen.length) abschnitte.push(`## ${ueberschrift}\n\n${zeilen.join('\n')}`);
  };
  abschnitt(
    t('heute.uebergabeFaellig'),
    heute.faellig.map((e) => zeile(e, tag, lang))
  );
  abschnitt(
    t('heute.uebergabeWartet'),
    heute.wartet.map((e) => zeile(e, tag, lang))
  );
  abschnitt(
    t('heute.uebergabeZurueckgestellt'),
    heute.zurueckgestellt.map(
      (e) => `${zeile(e, tag, lang)} ${t('heute.uebergabeKommtWieder', { tag: tag(e.bis) })}`
    )
  );
  abschnitt(
    t('heute.uebergabeErinnerungen'),
    erinnerungen
      .filter((e) => !e.vorschlag)
      .map(
        (e) =>
          `- [ ] ${e.text} — ${datum(lang, e.faelligAm, {
            dateStyle: 'medium',
            ...(e.ganztags ? {} : { timeStyle: 'short' }),
            // In the person's zone, not the server's (acceptance 5B).
            ...(e.zeitzone ? { timeZone: e.zeitzone } : {}),
          })}`
      )
  );
  abschnitt(
    t('heute.uebergabeRoutinen'),
    routinen
      .filter((r) => r.stand === 'an' || r.stand === 'pausiert')
      .map(
        (r) =>
          `- ${r.titel} — ${TAKT[r.takt] ? t(TAKT[r.takt]!) : r.takt}${
            r.stand === 'pausiert' ? ` ${t('heute.uebergabePausiert')}` : ''
          }`
      )
  );
  abschnitt(
    t('heute.uebergabeWorkflows'),
    workflows.rows.map(
      (w) => `- ${w.name} — ${w.trigger_type}${w.is_active ? '' : t('heute.uebergabeWorkflowAus')}`
    )
  );
  abschnitt(
    t('heute.uebergabeZugaenge'),
    zugaenge.rows.map((z) => `- ${z.name}`)
  );
  if (abschnitte.length === 2) abschnitte.push(t('heute.uebergabeNichtsOffen'));

  // Notebooks the person may write to — without those at the workplace (they show a record).
  const orte: UebergabeOrt[] = [];
  for (const app of apps) {
    for (const e of await elementeDerSeiten(app.id, await sichtbareSeiten(app.id, auth))) {
      if (e.elementType !== 'notebook' || e.nurLesen) continue;
      const tabelle = e.config['collection'];
      if (typeof tabelle === 'string' && tabelle.trim() !== '') continue;
      const param = e.config['noteParam'];
      orte.push({
        appId: app.id,
        appSlug: app.slug,
        appName: app.name,
        pageId: e.pageId,
        pageSlug: e.pageSlug,
        pageTitle: e.pageTitle,
        elementId: e.id,
        noteParam: (typeof param === 'string' && param.trim()) || 'note',
      });
    }
  }
  return { titel, markdown: `${abschnitte.join('\n\n')}\n`, orte };
}
