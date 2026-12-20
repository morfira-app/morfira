import { describe, expect, it } from 'vitest';
import type { CollectionRowAccess } from '@morfira/zod-schemas';

import type { SeitenElement } from '../services/seitenrecht/elemente.js';
import { zeilenHinweise } from '../services/seitenrecht/zeilen-hinweise.js';

/**
 * Hints on row access (ADR 0625) in the permissions overview and `check_app`: a filter by the person
 * is no boundary, the people table decides who “me” is; an action with system view and a public app
 * showing a protected table are named (ADR 0627).
 */

const el = (over: Partial<SeitenElement> & Pick<SeitenElement, 'pageSlug'>): SeitenElement => ({
  id: 1,
  pageId: 1,
  pageTitle: over.pageSlug,
  elementType: 'table',
  refName: null,
  config: {},
  dataSource: null,
  ...over,
});

const eigene: CollectionRowAccess = { see: { own: { field: 'mitarbeiter' } } };

describe('zeilenHinweise', () => {
  it('names a filter by the person on a table without a rule — once per page and table', () => {
    const quelle = {
      type: 'record',
      collection: 'zeiten',
      filters: { mitarbeiter: '${user.RECORD}' },
    };
    const h = zeilenHinweise(
      [
        el({ pageSlug: 'meine-zeiten', refName: 'liste', dataSource: quelle }),
        el({ pageSlug: 'meine-zeiten', refName: 'summe', dataSource: quelle }),
        el({ pageSlug: 'alle', dataSource: { type: 'record', collection: 'zeiten' } }),
      ],
      new Map(),
      'mitarbeitende'
    );
    expect(h).toEqual([
      {
        code: 'filter-ohne-zeilenregel',
        severity: 'info',
        page: 'meine-zeiten',
        element: 'liste',
        collection: 'zeiten',
      },
    ]);
  });

  it('is quiet once the table carries a rule', () => {
    const quelle = {
      type: 'record',
      collection: 'zeiten',
      filters: { mitarbeiter: '${user.RECORD}' },
    };
    expect(
      zeilenHinweise(
        [el({ pageSlug: 'p', dataSource: quelle })],
        new Map([['zeiten', eigene]]),
        null
      )
    ).toEqual([]);
  });

  it('names a page that writes the people table a rule relies on', () => {
    const formular = el({
      pageSlug: 'personal',
      elementType: 'record-form',
      config: { collection: 'mitarbeitende' },
    });
    expect(zeilenHinweise([formular], new Map([['zeiten', eigene]]), 'mitarbeitende')).toEqual([
      {
        code: 'personen-tabelle-schreibbar',
        severity: 'info',
        page: 'personal',
        collection: 'mitarbeitende',
      },
    ]);
    // Read-only, or no rule relies on the people table (the loader passes `null` then): nothing to say.
    expect(
      zeilenHinweise(
        [{ ...formular, nurLesen: true }],
        new Map([['zeiten', eigene]]),
        'mitarbeitende'
      )
    ).toEqual([]);
    expect(zeilenHinweise([formular], new Map([['zeiten', eigene]]), null)).toEqual([]);
  });

  it('names an action with system view while the app has a rule', () => {
    expect(
      zeilenHinweise([], new Map([['zeiten', eigene]]), null, { systemsicht: ['naechste-nummer'] })
    ).toEqual([{ code: 'aktion-systemsicht', severity: 'info', action: 'naechste-nummer' }]);
    // Without a rule in the app the switch changes nothing — nothing to say.
    expect(zeilenHinweise([], new Map(), null, { systemsicht: ['naechste-nummer'] })).toEqual([]);
  });

  it('says that a public app shows a protected table empty', () => {
    const quelle = { type: 'record', collection: 'zeiten' };
    const seite = el({ pageSlug: 'start', dataSource: quelle });
    expect(
      zeilenHinweise([seite], new Map([['zeiten', eigene]]), null, { oeffentlich: true })
    ).toEqual([
      { code: 'oeffentlich-geschuetzt', severity: 'info', page: 'start', collection: 'zeiten' },
    ]);
    expect(zeilenHinweise([seite], new Map([['zeiten', eigene]]), null)).toEqual([]);
  });

  it('names a workflow on a protected table, and a rule without its people table (ADR 0629)', () => {
    expect(
      zeilenHinweise([], new Map([['zeiten', eigene]]), null, {
        ablaeufe: [
          { name: 'Monatsabschluss', collection: 'zeiten' },
          { name: 'Monatsabschluss', collection: 'zeiten' },
          { name: 'Kunden', collection: 'kunden' },
        ],
        ohnePersonen: ['zeiten'],
      })
    ).toEqual([
      {
        code: 'ablauf-liest-geschuetzt',
        severity: 'info',
        workflow: 'Monatsabschluss',
        collection: 'zeiten',
      },
      { code: 'zeilenregel-ohne-personen', severity: 'warning', collection: 'zeiten' },
    ]);
  });

  it('no longer says that the assistant does not see a protected table (ADR 0627)', () => {
    const quelle = { type: 'record', collection: 'zeiten', assistant: { enabled: true } };
    expect(
      zeilenHinweise(
        [el({ pageSlug: 'p', dataSource: quelle })],
        new Map([['zeiten', eigene]]),
        null
      )
    ).toEqual([]);
  });
});
