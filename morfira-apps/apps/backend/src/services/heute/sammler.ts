import type { ContextTree } from '@morfira/types';
import { dueState } from '@morfira/zod-schemas';

import { AI_USAGE_TIMEZONE_KEY, validTimezone } from '../ai/ai-usage.js';
import { agentenAufsicht } from '../aufsicht-agenten.js';
import { appsDerPerson, wartetAufMich, type Aufseher } from '../aufsicht.js';
import { getInstanceSetting } from '../instance-settings.js';
import { kalendertag } from '../records/datums-ausdruecke.js';
import { elementeDerSeiten } from '../seitenrecht/elemente.js';
import { sichtbareSeiten } from '../seitenrecht/sichtbar.js';
import type { MeineAufgabe } from '../workflows/meine-aufgaben.js';
import {
  aenderungenSeit,
  ordneAenderungen,
  seiteDerTabelle,
  tabellenFuerNeu,
} from './aenderungen.js';
import {
  notizAufgaben,
  notizbuchOrte,
  type NotizbuchOrt,
  type NotizenStand,
} from './notiz-aufgaben.js';
import { faelligeFuerHeute } from './erinnerungen.js';
import { zurueckgestellt as zurueckgestelltBis } from './spaeter.js';
import { fenster } from './stand.js';

/**
 * **The collector of the "Heute" (Today) page** (ADR 0548). It assembles for **one person** what is
 * due, what is waiting for them and what has changed — from the database, without a model.
 *
 * **No new permission rule.** Every part calls the function that already decides what someone
 * sees: `wartetAufMich` (templates, workflow tasks), `agentenAufsicht` (approvals of the
 * Core agents), `sichtbareSeiten` → `tabellenFuerNeu` (which tables, ADR 0556), the notebook with the
 * identity of the person (which notes). The collector arranges, it does not extend anything.
 *
 * **Every entry has a stable key** (`aufgabe:17`, `vorlage:4`, `freigabe:…`,
 * `notiz:…`). The page does not need it; it is the matter that part 2B reports on (I4).
 *
 * What is here is computed. A text that a model writes on top later sits **above** it and
 * replaces none of it (spike V2, F3).
 */

export type Dringlichkeit = 'ueberfaellig' | 'heute' | 'bald';

export interface HeuteOrt {
  appSlug: string;
  appName: string;
  pageSlug: string | null;
  /** For a task from a note: the note. */
  note: string | null;
  /** … and the address parameter from which its notebook reads the open page (otherwise `null`). */
  noteParam: string | null;
}

export interface HeuteEintrag {
  schluessel: string;
  art: 'aufgabe' | 'vorlage' | 'freigabe' | 'notiz' | 'erinnerung';
  titel: string;
  /** From where: the workflow, the note, who submitted it. */
  zusatz: string | null;
  /** `null`: it is decided in Oversight. */
  ort: HeuteOrt | null;
  /** Calendar day of the deadline (`YYYY-MM-DD`) in the instance's time zone. */
  frist: string | null;
  dringlichkeit: Dringlichkeit | null;
  /** Since when it has been waiting. */
  seit: string | null;
}

export interface HeuteAenderung {
  appSlug: string;
  appName: string;
  tabelle: string;
  /** Title of the page that shows the table — otherwise the technical name. */
  titel: string;
  pageSlug: string | null;
  neu: number;
  geaendert: number;
  geloescht: number;
  von: string[];
}

export interface HeuteMasse {
  appSlug: string;
  appName: string;
  von: string;
  datensaetze: number;
  tabellen: number;
}

export interface Heute {
  /** The calendar day of the instance and its time zone. */
  tag: string;
  zeitzone: string;
  /** Point in time of the collection — "seen up to here" names exactly it. */
  stand: string;
  faellig: HeuteEintrag[];
  wartet: HeuteEintrag[];
  /**
   * What the person has put off with "später" (later) (ADR 0558) — with the day on which it returns.
   * It is in no other part and does not count for delivery.
   */
  zurueckgestellt: Array<HeuteEintrag & { bis: string }>;
  neu: {
    seit: string;
    gekuerzt: boolean;
    markiert: boolean;
    aenderungen: HeuteAenderung[];
    masse: HeuteMasse[];
  };
  /** What the collector could not read — the page says so, instead of silently omitting a part. */
  quellen: { notizen: NotizenStand; agenten: boolean };
  leer: boolean;
}

export interface SammelAuftrag {
  auth: Aufseher;
  /**
   * The context of an app with which the notebook is read: in the session from the request, in
   * a run without a session from the system.
   */
  kontext: (appId: number) => Promise<ContextTree>;
  jetzt?: Date;
  /**
   * "Neu" (New) begins here at the earliest — the daily summary names the time of its last
   * output (ADR 0549): whoever never moves the mark should not read the same thing every morning.
   */
  neuFruehestens?: Date;
}

const RANG: Record<Dringlichkeit, number> = { ueberfaellig: 0, heute: 1, bald: 2 };

function tagDavor(tag: string): string {
  const d = new Date(`${tag}T12:00:00Z`); // noon: no jump across the clock change
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** From a deadline the urgency (pure): overdue, today, within the next seven days. */
export function dringlichkeitAus(frist: string | null, heute: string): Dringlichkeit | null {
  if (!frist) return null;
  const s = dueState(frist, heute);
  return s === 'overdue' ? 'ueberfaellig' : s === 'today' ? 'heute' : s === 'soon' ? 'bald' : null;
}

/** Due items first by urgency, then by deadline; waiting items by "since when" (pure). */
export function teile(eintraege: readonly HeuteEintrag[]): {
  faellig: HeuteEintrag[];
  wartet: HeuteEintrag[];
} {
  const faellig = eintraege
    .filter((e) => e.dringlichkeit !== null)
    .sort(
      (a, b) =>
        RANG[a.dringlichkeit!] - RANG[b.dringlichkeit!] ||
        (a.frist ?? '').localeCompare(b.frist ?? '') ||
        a.schluessel.localeCompare(b.schluessel)
    );
  const wartet = eintraege
    .filter((e) => e.dringlichkeit === null)
    .sort(
      (a, b) =>
        (a.seit ?? '9').localeCompare(b.seit ?? '9') || a.schluessel.localeCompare(b.schluessel)
    );
  return { faellig, wartet };
}

function text(p: Record<string, unknown>, key: string): string | null {
  const v = p[key];
  return typeof v === 'string' && v ? v : null;
}

export async function sammle(auftrag: SammelAuftrag): Promise<Heute> {
  const { auth } = auftrag;
  const jetzt = auftrag.jetzt ?? new Date();
  const zeitzone = validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY));
  const tag = kalendertag(jetzt, zeitzone);
  const tagVon = (iso: string | null) => (iso ? kalendertag(new Date(iso), zeitzone) : null);

  const [wartet, agenten, zeitraum, apps, spaeter, erinnerungen] = await Promise.all([
    wartetAufMich(auth),
    agentenAufsicht(auth),
    fenster(auth.username, jetzt, tagDavor(tag), zeitzone),
    appsDerPerson(auth),
    zurueckgestelltBis(auth.username, tag),
    faelligeFuerHeute(auth.username, jetzt),
  ]);

  if (auftrag.neuFruehestens && auftrag.neuFruehestens > zeitraum.seit) {
    zeitraum.seit = auftrag.neuFruehestens;
    zeitraum.gekuerzt = false;
  }

  const eintraege: HeuteEintrag[] = [];
  const aufgabe = (a: MeineAufgabe, app: { slug: string; name: string } | null) => {
    const frist = tagVon(a.dueAt);
    eintraege.push({
      schluessel: `aufgabe:${a.runId}`,
      art: 'aufgabe',
      titel: a.label,
      zusatz: a.workflowName,
      ort: app
        ? {
            appSlug: app.slug,
            appName: app.name,
            pageSlug: a.pageSlug,
            note: null,
            noteParam: null,
          }
        : null,
      frist,
      // Only the run knows the time of the deadline: elapsed is elapsed, even on the same day.
      dringlichkeit: a.overdue ? 'ueberfaellig' : dringlichkeitAus(frist, tag),
      seit: a.waitingSince,
    });
  };
  for (const app of wartet.apps) {
    for (const v of app.vorlagen) {
      const frist = tagVon(v.laeuftAbAm);
      eintraege.push({
        schluessel: `vorlage:${v.id}`,
        art: 'vorlage',
        titel: v.aktion,
        zusatz: v.vorgelegtVon,
        ort: null,
        frist,
        dringlichkeit: dringlichkeitAus(frist, tag),
        seit: v.erstelltAm,
      });
    }
    for (const a of app.aufgaben) aufgabe(a, app);
  }
  for (const a of wartet.zugewiesen) aufgabe(a, null);
  for (const f of agenten.freigaben) {
    // Whoever only started it sees the approval in Oversight — it is not waiting for them.
    if (!f.darfEntscheiden) continue;
    const frist = tagVon(f.expires_at);
    eintraege.push({
      schluessel: `freigabe:${f.id}`,
      art: 'freigabe',
      titel: f.action_type,
      zusatz: text(f.payload, 'agent') ?? f.requester,
      ort: null,
      frist,
      dringlichkeit: dringlichkeitAus(frist, tag),
      seit: f.created_at,
    });
  }

  // Reminders (ADR 0571): only once their time has come, and until the person completes them. They are
  // due "today", also on the days after — a reminder does not become overdue, otherwise
  // "Dringendes" (Urgent) would report it a second time.
  for (const e of erinnerungen) {
    const app = e.bezug ? apps.find((a) => a.slug === e.bezug!.app) : undefined;
    eintraege.push({
      schluessel: `erinnerung:${e.id}`,
      art: 'erinnerung',
      titel: e.text,
      zusatz: e.bezug
        ? [e.bezug.tabelle, e.bezug.schluessel].filter(Boolean).join(' ') || null
        : null,
      ort: app
        ? { appSlug: app.slug, appName: app.name, pageSlug: null, note: null, noteParam: null }
        : null,
      frist: tagVon(e.faelligAm),
      dringlichkeit: 'heute',
      seit: e.faelligAm,
    });
  }

  const aenderungen: HeuteAenderung[] = [];
  const masse: HeuteMasse[] = [];
  const orte: NotizbuchOrt[] = [];
  for (const app of apps) {
    const elemente = await elementeDerSeiten(app.id, await sichtbareSeiten(app.id, auth));
    orte.push(...notizbuchOrte(app, elemente));
    // Only tables that a visible page shows — as a source or in a query (ADR 0556) —
    // and that are not filtered by the person: a number over a filtered table would reveal
    // how much happens with the others.
    const { lesbar, abfragen } = tabellenFuerNeu(elemente, app.schema);
    const geordnet = ordneAenderungen(
      await aenderungenSeit(app.id, lesbar, zeitraum.seit, auth.username)
    );
    for (const t of geordnet.tabellen) {
      const seite = seiteDerTabelle(elemente, t.tabelle, abfragen);
      aenderungen.push({
        appSlug: app.slug,
        appName: app.name,
        tabelle: t.tabelle,
        titel: seite?.titel ?? t.tabelle,
        pageSlug: seite?.pageSlug ?? null,
        neu: t.neu,
        geaendert: t.geaendert,
        geloescht: t.geloescht,
        von: t.von,
      });
    }
    for (const m of geordnet.masse) masse.push({ appSlug: app.slug, appName: app.name, ...m });
  }

  const notizen = await notizAufgaben(orte, auth.username, tag, auftrag.kontext);
  for (const n of notizen.aufgaben) {
    eintraege.push({
      schluessel: n.schluessel,
      art: 'notiz',
      titel: n.text,
      zusatz: n.notizTitel,
      ort: {
        appSlug: n.appSlug,
        appName: n.appName,
        pageSlug: n.pageSlug,
        note: n.noteId,
        noteParam: n.noteParam,
      },
      frist: n.frist,
      dringlichkeit: dringlichkeitAus(n.frist, tag),
      seit: null,
    });
  }

  // "Später" (Later) (ADR 0558): what is put off appears only in its own list — the page, the
  // summary, "Dringendes" (Urgent) and the worded text read `faellig` and `wartet`.
  const zurueckgestellt: Array<HeuteEintrag & { bis: string }> = [];
  const sichtbar: HeuteEintrag[] = [];
  for (const e of eintraege) {
    const bis = spaeter.get(e.schluessel);
    if (bis) zurueckgestellt.push({ ...e, bis });
    else sichtbar.push(e);
  }
  zurueckgestellt.sort(
    (a, b) => a.bis.localeCompare(b.bis) || a.schluessel.localeCompare(b.schluessel)
  );
  const { faellig, wartet: uebrige } = teile(sichtbar);
  return {
    tag,
    zeitzone,
    stand: jetzt.toISOString(),
    faellig,
    wartet: uebrige,
    zurueckgestellt,
    neu: {
      seit: zeitraum.seit.toISOString(),
      gekuerzt: zeitraum.gekuerzt,
      markiert: zeitraum.markiert,
      aenderungen,
      masse,
    },
    quellen: { notizen: notizen.stand, agenten: agenten.verfuegbar },
    leer: sichtbar.length === 0 && aenderungen.length === 0 && masse.length === 0,
  };
}
