import { checkActionParams, normalizeActionConfig } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { elementeDerSeiten } from '../seitenrecht/elemente.js';
import { sichtbareSeiten, type Seitensicht } from '../seitenrecht/sichtbar.js';

/**
 * **The button is the permission** (ADR 0253).
 *
 * `POST /api/apps/:appId/actions/:actionId/run` required `editor` and the action's `minRole` —
 * but not that the action is offered on any page of the app at all. An editor
 * could thus trigger any action of the app with arbitrary parameters, even one that exists only in the
 * action editor. For the user assistant, which is supposed to run "the actions of its pages",
 * exactly this relationship is the boundary — the same one workflows have had since audit S-12
 * (`appWorkflowIds`: an app starts what its pages embed).
 *
 * An action belongs to the pages if an **active element of an active page** references it —
 * also via a fragment (there by name, bound as with page load). The search covers
 * every field `actionId` or `…ActionId` in the element configuration, at any depth: button,
 * row and header actions, saving the table, form, note editor, Knowledge elements. A
 * new element with a new field following the same naming rule is thus covered without further effort.
 */

/** Where an action is offered on the pages — for the assistant the information "what for". */
export interface Verwendung {
  pageSlug: string;
  pageTitle: string;
  elementType: string;
  elementRef: string | null;
  /** Label of the button or row action, if it carries one. */
  label?: string;
  /** Fixed parameters that the element passes along (may contain `${row.*}`). */
  vorgaben?: Record<string, string>;
}

/** A hit in the element: the identifier and the object that carries it (button action, row action …). */
interface Fund {
  actionId: number;
  traeger: Record<string, unknown>;
}

const IST_AKTIONS_FELD = (k: string) => k === 'actionId' || /[a-z]ActionId$/.test(k);

/** All action identifiers of an element configuration, with the respective carrying object (pure). */
export function aktionsVerweise(config: unknown): Fund[] {
  const out: Fund[] = [];
  const besuche = (wert: unknown, tiefe: number) => {
    if (tiefe > 12 || !wert || typeof wert !== 'object') return;
    if (Array.isArray(wert)) {
      for (const w of wert) besuche(w, tiefe + 1);
      return;
    }
    const obj = wert as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (IST_AKTIONS_FELD(k) && typeof v === 'number' && Number.isSafeInteger(v) && v > 0) {
        out.push({ actionId: v, traeger: obj });
      } else besuche(v, tiefe + 1);
    }
  };
  besuche(config, 0);
  return out;
}

function text(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function vorgabenVon(traeger: Record<string, unknown>): Record<string, string> | undefined {
  const p = traeger['params'];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    out[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The actions that the pages of this app offer — per action, where. Since ADR 0331 only the pages
 * that `sicht` allows, since ADR 0335 without those it may only read: an action that stands solely on a
 * locked page offers this person nothing. Fragments count too, bound as with page load (`elementeDerSeiten`).
 */
export async function seitenAktionen(
  appId: number,
  sicht: Seitensicht
): Promise<Map<number, Verwendung[]>> {
  const out = new Map<number, Verwendung[]>();
  for (const e of await elementeDerSeiten(appId, sicht)) {
    // A page the person may only read offers no action (ADR 0335).
    if (e.nurLesen) continue;
    for (const fund of aktionsVerweise(e.config)) {
      const label =
        text(fund.traeger['label']) ?? text(e.config['label']) ?? text(e.config['title']);
      const vorgaben = vorgabenVon(fund.traeger);
      const v: Verwendung = {
        pageSlug: e.pageSlug,
        pageTitle: e.pageTitle,
        elementType: e.elementType,
        elementRef: e.refName,
        ...(label ? { label } : {}),
        ...(vorgaben ? { vorgaben } : {}),
      };
      out.set(fund.actionId, [...(out.get(fund.actionId) ?? []), v]);
    }
  }
  return out;
}

/**
 * The check at the route: whoever is not a global admin triggers only actions that a page
 * offers **that they may see** (ADR 0331). The admin stays free — they also test in the action editor
 * actions that are not yet on any page.
 */
export async function assertAktionAufSeite(
  appId: number,
  actionId: number,
  auth: { isAdmin: boolean; username: string }
): Promise<void> {
  if (auth.isAdmin) return;
  if (!(await seitenAktionen(appId, await sichtbareSeiten(appId, auth))).has(actionId)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'This action is not offered on any page you may see, so it cannot be triggered'
    ).withMessageKey('serverErrors.seitenAktionen.notTriggerable');
  }
}

/**
 * The parameter contract at the route (ADR 0252 introduced it, but it was only checked in the
 * assistant). Requiredness and type of the contractual keys apply to every caller; the remaining
 * parameters of the page travel along unchecked (`unknown: 'ignore'`).
 */
export async function assertVertragErfuellt(
  appId: number,
  actionId: number,
  params: Record<string, unknown>
): Promise<void> {
  const res = await pool.query<{ config: unknown }>(
    'SELECT config FROM app.application_action WHERE id = $1 AND app_id = $2',
    [actionId, appId]
  );
  const roh = res.rows[0]?.config;
  if (roh === undefined) return; // does not exist — the engine reports that as before
  let vertrag;
  try {
    vertrag = normalizeActionConfig(roh).params;
  } catch {
    return; // a broken config fails in the engine with its own message
  }
  const { problems, issues } = checkActionParams(vertrag, params, { unknown: 'ignore' });
  if (problems.length > 0) {
    // The findings travel in the shape of a rejected record (ADR 0641): the page names the field by its
    // label and says what is wrong in the person's language.
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `The parameters do not match the action's contract: ${problems.join('; ')}`,
      { record: { issues } }
    ).withMessageKey('serverErrors.seitenAktionen.paramsMismatch');
  }
}
