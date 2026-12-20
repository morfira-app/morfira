import type { Request } from 'express';

import { pool, schemaOfApp } from '../db/pool.js';
import {
  ALL_ROWS,
  anyProtectedSchema,
  currentRowScope,
  isProtectedSchema,
  NO_ROWS,
  protectedSchemaNames,
  runWithRowScope,
  withApp,
  type AppRowScope,
  type RowScope,
} from '../db/row-scope.js';
import { getUserAppRole } from '../middleware/rbac.js';
import { eigeneZeile } from './app-variables.js';
import { rollenDerPerson } from './fachrollen.js';
import { ansichtFuer } from './seitenrecht/ansicht.js';

/**
 * What a person is in one app, as far as row rules care (ADR 0625) — `null` if the app has no table
 * with a row rule (then nothing is asked, and nothing costs).
 *
 * - The manager of the app (a role at level `admin`) sees every row (decision E4).
 * - In “Ansehen als Rolle” (ADR 0334) the viewed role counts, never the person: the manager sees
 *   what a member of that role would see — without an own row, which the preview does not resolve.
 * - Otherwise the app roles of the person and their row in the app's people table.
 */
export async function appZeilensicht(
  appId: number,
  auth: NonNullable<Request['auth']>
): Promise<AppRowScope | null> {
  // Without a single protected table on the instance nothing is asked — not even the app's schema.
  if (!anyProtectedSchema() || !isProtectedSchema(await schemaOfApp(appId))) return null;
  const ansicht = ansichtFuer(auth, appId);
  if (ansicht) {
    // “Ansehen als Person” (ADR 0629): the own rows of that member of the role.
    const self = ansicht.person ? await eigeneZeile(appId, ansicht.person) : undefined;
    return { all: ansicht.stufe === 'admin', roles: [ansicht.rolle], ...(self ? { self } : {}) };
  }
  if ((await getUserAppRole(appId, auth.username)) === 'admin') return { all: true, roles: [] };
  const [roles, self] = await Promise.all([
    rollenDerPerson(appId, auth.username),
    eigeneZeile(appId, auth.username),
  ]);
  return { all: false, roles, ...(self ? { self } : {}) };
}

/**
 * Runs `fn` with the row scope of this person in this app added — for a path that knows the app but
 * not through `requireRole`: the bar's scope “this app” (ADR 0604) asks the user assistant with
 * `pruefeAppRolle` only (ADR 0627). Where the route has set it already, it is set once more, alike.
 */
export async function mitAppZeilensicht<T>(
  appId: number,
  auth: NonNullable<Request['auth']>,
  fn: () => Promise<T>
): Promise<T> {
  const sicht = await appZeilensicht(appId, auth);
  if (!sicht) return fn();
  return runWithRowScope(withApp(currentRowScope(), appId, sicht), fn);
}

export interface PersonenSichtOptionen {
  /**
   * The manager of an app sees all of its rows (E4) — in the person's own collection (“Heute”),
   * **not** for their agent: an agent never acts as manager (ADR 0423, E16), so it sees the rows a
   * member of the person's roles sees.
   */
  verwalterSiehtAlles: boolean;
  /** Sees every row everywhere — only the instance admin in their own session. */
  alle?: boolean;
}

/**
 * **Who a person is in every app with a protected table** (ADR 0627) — for the paths that act in
 * a person's name across apps, without a request to one app: their agent over MCP, the routines and
 * the evidence replayed on their behalf, the collection “Heute” with and without a session. Apps
 * without a protected table are not asked; an app in which the person has no level is left out —
 * there a protected table shows them nothing.
 */
export async function personenZeilensicht(
  person: string,
  opts: PersonenSichtOptionen
): Promise<RowScope> {
  const apps = new Map<number, AppRowScope>();
  if (anyProtectedSchema()) {
    const { rows } = await pool.query<{ id: number }>(
      'SELECT id FROM app.application WHERE db_schema = ANY($1::text[])',
      [protectedSchemaNames()]
    );
    const sichten = await Promise.all(
      rows.map(async ({ id }): Promise<[number, AppRowScope] | null> => {
        const stufe = await getUserAppRole(id, person);
        if (!stufe) return null;
        if (stufe === 'admin' && opts.verwalterSiehtAlles) return [id, { all: true, roles: [] }];
        const [roles, self] = await Promise.all([
          rollenDerPerson(id, person),
          eigeneZeile(id, person),
        ]);
        return [id, { all: false, roles, ...(self ? { self } : {}) }];
      })
    );
    for (const s of sichten) if (s) apps.set(s[0], s[1]);
  }
  return { all: opts.alle === true, login: person, apps };
}

/** Runs `fn` as this person sees rows — see {@link personenZeilensicht}. */
export async function alsPerson<T>(
  person: string,
  opts: PersonenSichtOptionen,
  fn: () => Promise<T>
): Promise<T> {
  return runWithRowScope(await personenZeilensicht(person, opts), fn);
}

/**
 * The row scope of an MCP access (ADR 0627, decision E9): the agent of a person sees what that
 * person's roles see, never as manager; an access without a person — a project's access, the house
 * key — sees no row of a protected table, unless the instance admin has given it “all rows”.
 */
export async function zugangsZeilensicht<T>(
  zugang: { person: string | null; alleZeilen?: true | undefined },
  fn: () => Promise<T>
): Promise<T> {
  if (zugang.person) return alsPerson(zugang.person, { verwalterSiehtAlles: false }, fn);
  return runWithRowScope(zugang.alleZeilen ? ALL_ROWS : NO_ROWS, fn);
}
