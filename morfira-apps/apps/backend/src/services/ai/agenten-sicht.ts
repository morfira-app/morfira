import type { AppRole } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { getUserAppRole } from '../../middleware/rbac.js';
import {
  listeAgenten,
  type CoreAgentSummary,
  type Person,
  type RollenJeApp,
} from './core-agenten.js';

/**
 * **Whose agents a person sees in the cockpit** (Apps ADR 0593, Core ADR-113).
 *
 * Core delivers activity and figures only for a **named scope** and fails closed without one.
 * Which scope a person gets is decided here — the one place for both data sources:
 *
 * - **Figures** of an agent: the instance admin; whoever is responsible for it; the manager of its
 *   app (role `admin`); the owner of a personal agent. Nobody sees figures of someone else's
 *   personal agent — Core withholds those from the admin too.
 * - **Runs**: additionally the runs a person started herself — only those, no figures.
 * - **Question and answer** of a run: whoever started it, is responsible for it, or is instance
 *   admin. The manager of the app sees that the run happened, not what was said.
 */

/** Core accepts at most this many names in one call (`agent=` of `/agent-metrics`). */
export const AGENTEN_JE_AUFRUF = 200;

/** The person's role in the app with this slug (`null`: none, or the app does not exist). */
export function rollenJeApp(username: string): RollenJeApp {
  const cache = new Map<string, Promise<AppRole | null>>();
  return (slug) => {
    let r = cache.get(slug);
    if (!r) {
      r = pool
        .query<{ id: number }>('SELECT id FROM app.application WHERE slug = $1', [slug])
        .then((q) => (q.rows[0] ? getUserAppRole(q.rows[0].id, username) : null));
      cache.set(slug, r);
    }
    return r;
  };
}

/** May this person see the figures of this agent? */
export async function siehtKennzahlen(
  a: Pick<CoreAgentSummary, 'owner' | 'responsible' | 'app_slug' | 'is_template'>,
  p: Person,
  rolle: RollenJeApp
): Promise<boolean> {
  if (a.owner) return a.owner === p.username;
  if (p.isAdmin) return true;
  if (a.is_template) return false;
  if (a.responsible === p.username) return true;
  if (a.app_slug) return (await rolle(a.app_slug)) === 'admin';
  return false;
}

export interface AgentenWahl {
  /** Only the agents of this app (slug). */
  appSlug?: string | null;
  /** Only this agent. */
  agent?: string | null;
}

export interface AgentenUmfang {
  /** The agents the person sees figures of, within the choice. */
  agenten: CoreAgentSummary[];
  /** Query for `/agent-metrics` — `null`: the person sees no figures here. */
  kennzahlen: URLSearchParams | null;
  /** Query for `/agent-activity`. Never `null`: a person always sees the runs she started. */
  aktivitaet: URLSearchParams;
}

/** Pure: the two queries from what the person may see. */
export function umfangAus(
  p: Person,
  wahl: AgentenWahl,
  sichtbar: CoreAgentSummary[],
  verwalteteApps: string[]
): Pick<AgentenUmfang, 'kennzahlen' | 'aktivitaet'> {
  const eng = new URLSearchParams();
  if (wahl.appSlug) eng.set('app', wahl.appSlug);
  if (wahl.agent) eng.append('agent', wahl.agent);

  const aktivitaet = new URLSearchParams(eng);
  if (p.isAdmin) {
    aktivitaet.set('all_agents', 'true');
  } else {
    aktivitaet.set('visible_to', p.username);
    for (const slug of verwalteteApps) aktivitaet.append('visible_app', slug);
  }

  let kennzahlen: URLSearchParams | null;
  if (p.isAdmin) {
    kennzahlen = new URLSearchParams(eng);
    kennzahlen.set('all_agents', 'true');
  } else if (sichtbar.length === 0) {
    kennzahlen = null;
  } else {
    // Non-admins never ask for "all": every agent is named, so a forgotten check cannot widen it.
    kennzahlen = new URLSearchParams();
    for (const a of sichtbar.slice(0, AGENTEN_JE_AUFRUF)) kennzahlen.append('agent', a.name);
  }
  return { kennzahlen, aktivitaet };
}

/** What this person may see of the agents — as the queries Core understands. */
export async function agentenUmfang(p: Person, wahl: AgentenWahl = {}): Promise<AgentenUmfang> {
  const { agents } = await listeAgenten();
  const rolle = rollenJeApp(p.username);
  const inWahl = agents.filter(
    (a) => (!wahl.appSlug || a.app_slug === wahl.appSlug) && (!wahl.agent || a.name === wahl.agent)
  );
  const gesehen = await Promise.all(inWahl.map((a) => siehtKennzahlen(a, p, rolle)));
  const sichtbar = inWahl.filter((_, i) => gesehen[i]);

  let verwaltet: string[] = [];
  if (!p.isAdmin) {
    const slugs = [...new Set(agents.map((a) => a.app_slug).filter((s): s is string => !!s))]
      .filter((s) => !wahl.appSlug || s === wahl.appSlug)
      .sort();
    const rollen = await Promise.all(slugs.map((s) => rolle(s)));
    verwaltet = slugs.filter((_, i) => rollen[i] === 'admin');
  }
  return { agenten: sichtbar, ...umfangAus(p, wahl, sichtbar, verwaltet) };
}

/**
 * May this person pause this agent and let it continue? (ADR 0594)
 *
 * Whoever may edit it — and the person responsible, who may otherwise only oversee: stopping what
 * one answers for is oversight, not rebuilding. It is the same set of people that sees the
 * figures, minus templates (a template does not run).
 */
export async function darfPausieren(
  a: Pick<CoreAgentSummary, 'owner' | 'responsible' | 'app_slug' | 'is_template'>,
  p: Person,
  rolle: RollenJeApp
): Promise<boolean> {
  if (a.is_template) return false;
  return siehtKennzahlen(a, p, rolle);
}

/** May this person read question and answer of this run? (E4) */
export function siehtInhalt(
  lauf: { responsible?: string | null; started_by?: string | null },
  p: Person
): boolean {
  return p.isAdmin || lauf.started_by === p.username || lauf.responsible === p.username;
}
