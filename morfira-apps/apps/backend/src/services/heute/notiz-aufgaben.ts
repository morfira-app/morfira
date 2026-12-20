import { createHash } from 'node:crypto';

import type { ContextTree } from '@morfira/types';
import { dueState, parseTaskMeta, type DueState } from '@morfira/zod-schemas';

import { logger } from '../../logger.js';
import { normalizeFolder, notebookConfigured, notebookTasks } from '../knowledge/notebook.js';
import type { SeitenElement } from '../seitenrecht/elemente.js';

/**
 * **Tasks from notes** for the "Heute" (Today) page (ADR 0548).
 *
 * A task is a line of text in a note (Core ADR-068); due date and person are in the
 * line (`📅 2026-12-01 @anna`, ADR 0520). It is read via the **notebooks the person sees in
 * their apps** — the same path as in the element, with their identity: what they may read is
 * decided by the Core. There is no second access to the knowledge next to that of the elements.
 *
 * Which tasks count:
 *
 * - **assigned to me** (`@ich`) — always, with or without a due date;
 * - **assigned to nobody**, but with a due date within seven days — it belongs to everyone who reads the note;
 * - **assigned to someone else** — never.
 */

/** A collector run reads at most this many notebook areas. */
export const NOTIZBUECHER_MAX = 8;

export interface NotizAufgabe {
  /** Stable across line shifts: note and wording, not the line number. */
  schluessel: string;
  noteId: string;
  notizTitel: string;
  text: string;
  frist: string | null;
  dringlichkeit: DueState | null;
  zugewiesen: boolean;
  appSlug: string;
  appName: string;
  pageSlug: string;
  /** The address parameter from which this notebook reads the open page. */
  noteParam: string;
}

export type NotizenStand = 'ok' | 'teilweise' | 'nicht-erreichbar' | 'keine';

/** What the notebook element calls the open page in the address when nothing else is said. */
export const NOTE_PARAM = 'note';

export interface NotizbuchOrt {
  appId: number;
  appSlug: string;
  appName: string;
  pageSlug: string;
  scope: string | null;
  /**
   * The address parameter with the open page (`config.noteParam`, default `note`) — it belongs to the
   * element, not to the platform: a link with the wrong name lands in the notebook, but not at
   * the note (acceptance 2026-11-29: the app "Wissen" reads `note_id`).
   */
  noteParam: string;
}

/** The notebooks of an app that do not hang on a record (pure) — one per area. */
export function notizbuchOrte(
  app: { id: number; slug: string; name: string },
  elemente: readonly SeitenElement[]
): NotizbuchOrt[] {
  const orte = new Map<string, NotizbuchOrt>();
  for (const e of elemente) {
    if (e.elementType !== 'notebook') continue;
    // A notebook at the workplace (ADR 0384) shows the pages of a record — no overview.
    const tabelle = e.config['collection'];
    if (typeof tabelle === 'string' && tabelle.trim() !== '') continue;
    const scope = normalizeFolder(e.config['scope']);
    const param = e.config['noteParam'];
    const k = scope ?? '';
    if (!orte.has(k)) {
      orte.set(k, {
        appId: app.id,
        appSlug: app.slug,
        appName: app.name,
        pageSlug: e.pageSlug,
        scope,
        noteParam: (typeof param === 'string' && param.trim()) || NOTE_PARAM,
      });
    }
  }
  return [...orte.values()];
}

/** Does this task count for the person — and how urgent (pure)? */
export function aufgabeFuer(
  text: string,
  person: string,
  heute: string
): {
  clean: string;
  frist: string | null;
  dringlichkeit: DueState | null;
  zugewiesen: boolean;
} | null {
  const meta = parseTaskMeta(text);
  const zugewiesen = meta.assignee?.toLowerCase() === person.toLowerCase();
  if (meta.assignee && !zugewiesen) return null;
  const dringlichkeit = meta.due ? dueState(meta.due, heute) : null;
  if (!zugewiesen && (dringlichkeit === null || dringlichkeit === 'later')) return null;
  return { clean: meta.clean, frist: meta.due, dringlichkeit, zugewiesen };
}

const kennung = (noteId: string, clean: string) =>
  `notiz:${noteId}:${createHash('sha1').update(clean).digest('hex').slice(0, 12)}`;

/**
 * The person's tasks from the notebooks `orte`. A Core that does not answer does not break the
 * page: the state says so, the other parts stay.
 */
export async function notizAufgaben(
  orte: readonly NotizbuchOrt[],
  person: string,
  heute: string,
  kontext: (appId: number) => Promise<ContextTree>
): Promise<{ aufgaben: NotizAufgabe[]; stand: NotizenStand }> {
  if (orte.length === 0) return { aufgaben: [], stand: 'keine' };
  const gelesen = orte.slice(0, NOTIZBUECHER_MAX);
  const gesehen = new Map<string, NotizAufgabe>();
  let fehler = 0;
  let eingerichtet = 0;
  for (const ort of gelesen) {
    try {
      const call = { appId: ort.appId, context: await kontext(ort.appId), scope: ort.scope };
      if (!(await notebookConfigured(call))) continue;
      eingerichtet += 1;
      for (const t of await notebookTasks(call)) {
        const passt = aufgabeFuer(t.text, person, heute);
        if (!passt || !passt.clean) continue;
        const schluessel = kennung(t.id, passt.clean);
        // Two apps can show the same notebook — the task appears once, at the first place.
        if (gesehen.has(schluessel)) continue;
        gesehen.set(schluessel, {
          schluessel,
          noteId: t.id,
          notizTitel: t.title,
          text: passt.clean,
          frist: passt.frist,
          dringlichkeit: passt.dringlichkeit,
          zugewiesen: passt.zugewiesen,
          appSlug: ort.appSlug,
          appName: ort.appName,
          pageSlug: ort.pageSlug,
          noteParam: ort.noteParam,
        });
      }
    } catch (err) {
      fehler += 1;
      logger.warn({ err, appId: ort.appId }, 'heute: Aufgaben aus Notizen nicht abrufbar');
    }
  }
  const stand: NotizenStand =
    eingerichtet === 0 && fehler === 0
      ? 'keine'
      : fehler > 0 && gesehen.size === 0
        ? 'nicht-erreichbar'
        : fehler > 0 || orte.length > gelesen.length
          ? 'teilweise'
          : 'ok';
  return { aufgaben: [...gesehen.values()], stand };
}
