// ── Write mask: which tables do the visible pages offer — and how? (ADR 0332) ──────────────────
// `POST/DELETE /records` wrote with level `editor` into **every** table of the app — unlike reading
// (ADR 0166) and actions (ADR 0253), the route did not ask whether an element offers it. Now the
// same pattern applies: what is allowed is what an element of a page offers that the person may see
// — and **separated by kind** (decision 2026-10-26): a form that only creates does not open up
// deleting.
//
// Only the stored configuration is read, no runtime knowledge (spike V2): what writes through
// the record route today is the form without its own action, the default actions of the
// table and dragging in the calendar — all of them name their table in the configuration.
//
// An element of a page the person may only read (ADR 0335) still shows its tables,
// but offers no writing — no uploads either. The same goes for an element with `readOnly` (this is how
// the page load delivers form and upload on such a page, `lesendeKonfig`).

import { AppError } from '../../middleware/error-handler.js';
import { elementeDerSeiten, type SeitenElement } from './elemente.js';
import type { Seitensicht } from './sichtbar.js';

export type Schreibart = 'anlegen' | 'aendern' | 'loeschen';

/** What the visible pages offer with the tables of the app. */
export interface Tabellenangebot {
  /** Tables an element shows or describes — schema and reference selection. */
  gezeigt: Set<string>;
  anlegen: Set<string>;
  aendern: Set<string>;
  loeschen: Set<string>;
  /** An element that uploads files (`file-upload`, `knowledge` with intake) is visible. */
  uploads: boolean;
}

/** Default actions of the table (`builtin-actions-record.ts`) and what they write. */
const STANDARD_AKTIONEN: Record<string, Schreibart> = {
  record_create: 'anlegen',
  record_duplicate: 'anlegen',
  record_save_cell: 'aendern',
  record_reorder: 'aendern',
  record_delete: 'loeschen',
  record_delete_selected: 'loeschen',
};

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** All default actions of a configuration, at any depth (`builtin`, `saveBuiltin`). */
function standardAktionen(config: unknown): Schreibart[] {
  const out: Schreibart[] = [];
  const besuche = (wert: unknown, tiefe: number) => {
    if (tiefe > 12 || !wert || typeof wert !== 'object') return;
    if (Array.isArray(wert)) {
      for (const w of wert) besuche(w, tiefe + 1);
      return;
    }
    for (const [k, v] of Object.entries(wert as Record<string, unknown>)) {
      if ((k === 'builtin' || k === 'saveBuiltin') && typeof v === 'string') {
        const art = STANDARD_AKTIONEN[v];
        if (art) out.push(art);
      } else besuche(v, tiefe + 1);
    }
  };
  besuche(config, 0);
  return out;
}

/** The table of a `record` source — or `''`. */
function quellTabelle(e: SeitenElement): string {
  return e.dataSource?.['type'] === 'record' ? text(e.dataSource['collection']) : '';
}

/** The offer of the given elements — pure, testable on its own. */
export function tabellenAngebot(elemente: readonly SeitenElement[]): Tabellenangebot {
  const a: Tabellenangebot = {
    gezeigt: new Set(),
    anlegen: new Set(),
    aendern: new Set(),
    loeschen: new Set(),
    uploads: false,
  };
  const zeige = (c: string) => c && a.gezeigt.add(c);
  const gib = (c: string, ...arten: Schreibart[]) => {
    if (!c) return;
    a.gezeigt.add(c);
    for (const art of arten) a[art].add(c);
  };
  for (const e of elemente) {
    const cfg = e.config;
    const opts = (cfg['options'] ?? {}) as Record<string, unknown>;
    const editing = (opts['editing'] ?? {}) as Record<string, unknown>;
    zeige(quellTabelle(e));
    if (e.nurLesen || cfg['readOnly'] === true) {
      zeige(text(cfg['collection']));
      zeige(text(cfg['resourceCollection']));
      zeige(text(cfg['targetCollection']));
      zeige(text(editing['targetCollection']));
      continue;
    }
    zeige(text(cfg['collection']));
    zeige(text(cfg['resourceCollection']));
    switch (e.elementType) {
      case 'record-form':
        // Without its own action the form writes itself: create new or change the loaded record;
        // delete only with its own button (`allowDelete`).
        if (typeof cfg['submitActionId'] !== 'number') {
          gib(text(cfg['collection']), 'anlegen', 'aendern');
          if (cfg['allowDelete'] === true) gib(text(cfg['collection']), 'loeschen');
        }
        break;
      case 'table': {
        // Same rule as `tableWriteCollection` in the browser (ADR 0228).
        const ziel = quellTabelle(e) || text(editing['targetCollection']);
        zeige(text(editing['targetCollection']));
        gib(ziel, ...standardAktionen(cfg));
        break;
      }
      case 'calendar': {
        // Dragging changes appointments (ADR 0305) — target as with the table.
        const ziel = quellTabelle(e) || text(cfg['targetCollection']);
        zeige(text(cfg['targetCollection']));
        if (cfg['editable'] === true) gib(ziel, 'aendern');
        break;
      }
      case 'file-upload':
        a.uploads = true;
        break;
      case 'knowledge':
        // Uploads a document and hands it to its intake action (ADR 0158).
        if (typeof cfg['uploadActionId'] === 'number') a.uploads = true;
        break;
    }
  }
  return a;
}

/** The table offer of the pages that `sicht` allows. */
export async function tabellenDerSeiten(
  appId: number,
  sicht: Seitensicht
): Promise<Tabellenangebot> {
  return tabellenAngebot(await elementeDerSeiten(appId, sicht));
}

const ART_TEXT: Record<Schreibart, { text: string; key: string }> = {
  anlegen: { text: 'Creating records in', key: 'serverErrors.tabellen.writeNoPageCreate' },
  aendern: { text: 'Changing records in', key: 'serverErrors.tabellen.writeNoPageChange' },
  loeschen: { text: 'Deleting records in', key: 'serverErrors.tabellen.writeNoPageDelete' },
};

/** The check at the route: 403 if no visible page offers this kind of writing. */
export function pruefeSchreiben(
  angebot: Tabellenangebot,
  collection: string,
  art: Schreibart
): void {
  if (!angebot[art].has(collection)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `${ART_TEXT[art].text} "${collection}" is not offered by any page you can see`
    ).withMessageKey(ART_TEXT[art].key, { collection });
  }
}

/** Schema and references: only for tables that a visible page shows or describes. */
export function pruefeGezeigt(angebot: Tabellenangebot, collection: string): void {
  if (!angebot.gezeigt.has(collection)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `The table "${collection}" is not shown by any page you can see`
    ).withMessageKey('serverErrors.tabellen.tableNotShown', { collection });
  }
}
