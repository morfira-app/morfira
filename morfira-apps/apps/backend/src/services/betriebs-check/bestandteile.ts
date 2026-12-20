import { BESTANDTEILE } from '@morfira/zod-schemas';

import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { PROZESS_START } from '../werk-abgleich.js';
import { registerBetriebsCheck, type CheckBefund } from './register.js';

/**
 * Operations check “Bestandteile auf dem Stand der Version” (built-in parts at the version's state) (ADR 0451). The reconciliation at startup
 * never throws — so that a failed one does not stay silent, it appears here: errors, missing Core keys and
 * a run that is not yet finished in this process. None of that is `ok`: a built-in part about
 * which the reconciliation has (yet) said nothing is `unbekannt`.
 */

export interface AbgleichZeile {
  system_key: string;
  fassung: number | null;
  software: string | null;
  letzter_fehler: string | null;
  geheimnisse: string | null;
  geprueft_am: Date | string;
  app_id: number | null;
}

const APPS = '/admin-global/apps';

/** Pure evaluation — order: errors before “still running” before missing keys before ok. */
export function bewerteBestandteile(
  zeilen: readonly AbgleichZeile[],
  prozessStart: Date,
  schluessel: readonly string[] = BESTANDTEILE.map((b) => b.schluessel)
): CheckBefund {
  const je = new Map(zeilen.map((z) => [z.system_key, z]));
  const fehler: string[] = [];
  const offen: string[] = [];
  const ohneSchluessel: string[] = [];
  let fehltApp = false;
  const stand: string[] = [];
  for (const key of schluessel) {
    const z = je.get(key);
    if (z?.letzter_fehler && new Date(z.geprueft_am) >= prozessStart) {
      fehler.push(`${key}: ${z.letzter_fehler}`);
      if (z.app_id === null) fehltApp = true;
      continue;
    }
    if (!z || new Date(z.geprueft_am) < prozessStart) {
      offen.push(key);
      continue;
    }
    if (z.geheimnisse) ohneSchluessel.push(`${key}: ${z.geheimnisse}`);
    stand.push(`${key}: ${z.fassung ?? '?'}${z.software ? ` (${z.software})` : ''}`);
  }
  if (fehler.length > 0) {
    return {
      status: 'todo',
      grund: 'fehler',
      detail: fehler.join(' · '),
      href: APPS,
      // If a built-in part is missing entirely, Morfira lacks half its UI.
      schwere: fehltApp ? 'muss' : 'sollte',
    };
  }
  if (offen.length > 0) return { status: 'unbekannt', grund: 'laeuft', detail: offen.join(', ') };
  if (ohneSchluessel.length > 0) {
    return { status: 'warn', grund: 'geheimnisse', detail: ohneSchluessel.join(' · '), href: APPS };
  }
  return { status: 'ok', detail: stand.join(' · ') };
}

registerBetriebsCheck({
  key: 'bestandteile',
  thema: 'betrieb',
  schwere: 'sollte',
  async pruefe() {
    // Switched off (development, apps without Core): not checkable — but not an open item.
    if (!config.bestandteileAbgleich) return { status: 'unbekannt', grund: 'aus', schwere: 'info' };
    const res = await pool.query<AbgleichZeile>(
      `SELECT b.system_key, b.fassung, b.software, b.letzter_fehler, b.geheimnisse, b.geprueft_am,
              a.id AS app_id
         FROM app.bestandteil_abgleich b
         LEFT JOIN app.application a ON a.system_key = b.system_key`
    );
    return bewerteBestandteile(res.rows, PROZESS_START);
  },
});
