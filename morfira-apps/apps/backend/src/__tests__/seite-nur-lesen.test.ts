import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Write permission on the page (ADR 0335): `meta.writeRoles` names
 * who writes via a page; whoever sees it without having one of these roles only reads.
 *
 * The whole chain is checked — the view (`sichtAus`), the writing derivations (write mask,
 * actions, workflow start), the elements' read configuration and the routes. Plus the guard:
 * across all elements of all bundles the read configuration offers nothing for writing anymore.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const writeRecord = vi.fn().mockResolvedValue({ recordKey: 'a1', created: false });
vi.mock('../services/records/record-store.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  writeRecord: (...a: unknown[]) => writeRecord(...a),
}));
vi.mock('../services/records/collection-table.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveCollectionTable: vi.fn().mockResolvedValue({ ident: 'app_dach.auftraege', schema: {} }),
}));
vi.mock('../services/data-source.js', async () => ({
  ...(await vi.importActual<object>('../services/data-source.js')),
  runDataSourceQuery: vi.fn().mockResolvedValue({ rows: [] }),
}));

const { lesendeKonfig } = await import('@morfira/builder-shared');
const { sichtAus } = await import('../services/seitenrecht/sichtbar.js');
const { tabellenAngebot } = await import('../services/seitenrecht/tabellen.js');
const { aktionsVerweise, seitenAktionen } = await import('../services/actions/seiten-aktionen.js');
const { appWorkflowIds } = await import('../services/app-scope.js');
const { elementActionsToIds } = await import('../services/element-action-refs.js');
const { rechteHinweise, seitenRechte } = await import('../services/seitenrecht/rechte.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

type Json = Record<string, unknown>;
const el = (
  elementType: string,
  config: Json,
  dataSource: Json | null = null,
  nurLesen = false
) => ({
  id: 1,
  pageId: 1,
  pageSlug: 's',
  pageTitle: 'S',
  elementType,
  refName: null,
  config,
  dataSource,
  nurLesen,
});
const schreibt = (a: ReturnType<typeof tabellenAngebot>) =>
  [...a.anlegen, ...a.aendern, ...a.loeschen].length > 0 || a.uploads;

describe('sichtAus — wer liest nur?', () => {
  // 1 Scheduling (everyone sees, only office writes), 2 its subpage (inherits), 3 master data (only
  // office sees), 4 construction site (everyone sees and writes).
  const seiten = [
    { id: 1, parentId: null, roles: null, writeRoles: ['buero'] },
    { id: 2, parentId: 1, roles: null, writeRoles: null },
    { id: 3, parentId: null, roles: ['buero'], writeRoles: null },
    { id: 4, parentId: null, roles: null, writeRoles: null },
  ];
  const ids = (s: Set<number>) => [...s].sort();

  it('der Geselle liest die Einsatzplanung samt Unterseite; gesperrte Seiten zählen nicht', () => {
    const sicht = sichtAus(seiten, ['geselle']);
    expect(ids(sicht.gesperrt)).toEqual([3]);
    expect(ids(sicht.nurLesen)).toEqual([1, 2]);
  });

  it('das Büro schreibt überall, wo es sieht — auch neben einer zweiten Rolle', () => {
    expect(ids(sichtAus(seiten, ['buero']).nurLesen)).toEqual([]);
    expect(ids(sichtAus(seiten, ['geselle', 'buero']).nurLesen)).toEqual([]);
  });

  it('ohne writeRoles bleibt alles beim Alten', () => {
    const ohne = seiten.map((s) => ({ ...s, writeRoles: null }));
    expect(ids(sichtAus(ohne, ['geselle']).nurLesen)).toEqual([]);
  });
});

describe('Rechte-Übersicht mit Schreibrecht', () => {
  const zeilen = [
    {
      id: 1,
      slug: 'einsatzplanung',
      parent_id: null,
      sort_order: 1,
      is_active: true,
      meta: { writeRoles: ['buero'] },
    },
    { id: 2, slug: 'woche', parent_id: 1, sort_order: 2, is_active: true, meta: {} },
    {
      id: 3,
      slug: 'stammdaten',
      parent_id: null,
      sort_order: 3,
      is_active: true,
      meta: { roles: ['buero'], writeRoles: ['geselle', 'leser'] },
    },
  ];
  const rollen = [
    { name: 'buero', level: 'editor', builtin: false, startPage: null, members: ['b'] },
    { name: 'geselle', level: 'editor', builtin: false, startPage: null, members: ['g'] },
    { name: 'leser', level: 'viewer', builtin: false, startPage: null, members: ['l'] },
  ] as never;

  it('erbt die Schreib-Angabe an die Unterseite und nennt ihre Herkunft', () => {
    const [einsatz, woche] = seitenRechte(zeilen);
    expect(einsatz).toMatchObject({ writeRoles: ['buero'], schreibWirksam: ['buero'] });
    expect(woche).toMatchObject({
      writeRoles: [],
      schreibWirksam: ['buero'],
      schreibGeerbtVon: 'einsatzplanung',
    });
  });

  it('Hinweise: Schreibrolle ohne Sicht, Schreibrolle mit Stufe viewer', () => {
    const codes = rechteHinweise(rollen, seitenRechte(zeilen))
      .filter((h) => h.page === 'stammdaten')
      .map((h) => `${h.code}:${(h.roles ?? []).join(',')}`);
    expect(codes).toContain('schreibrolle-sieht-nicht:geselle,leser');
    expect(codes).toContain('schreibrolle-nur-lesen:leser');
  });
});

describe('tabellenAngebot — eine Seite nur zum Lesen zeigt, schreibt aber nicht', () => {
  it('Kalender, Formular und Upload einer Lese-Seite: gezeigt, keine Schreibart', () => {
    const a = tabellenAngebot([
      el('calendar', { editable: true, targetCollection: 'auftraege' }, null, true),
      el('record-form', { collection: 'auftraege', allowDelete: true }, null, true),
      el('file-upload', {}, null, true),
    ]);
    expect(schreibt(a)).toBe(false);
    expect([...a.gezeigt]).toEqual(['auftraege']);
  });

  it('ein Formular mit readOnly schreibt nicht — so kommt es auf einer Lese-Seite an', () => {
    expect(
      schreibt(tabellenAngebot([el('record-form', { collection: 'x', readOnly: true })]))
    ).toBe(false);
    // Counter-check: without readOnly it creates and changes.
    expect(schreibt(tabellenAngebot([el('record-form', { collection: 'x' })]))).toBe(true);
  });
});

describe('lesendeKonfig — die Elemente in ihrer Lese-Form', () => {
  it('Kalender: nicht ziehbar, kein Anlegen per Tag-Klick, Öffnen bleibt', () => {
    const vorher = {
      editable: true,
      onDayClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
      onItemClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
    };
    const cfg = lesendeKonfig('calendar', vorher);
    expect(cfg['editable']).toBe(false);
    expect(cfg['onDayClick']).toBeUndefined();
    expect(cfg['onItemClick']).toEqual(vorher.onItemClick);
    expect(vorher.editable).toBe(true); // no mutation
  });

  it('Tabelle: kein Bearbeiten, Umsortieren und keine schreibenden Aktionen; Navigation bleibt', () => {
    const cfg = lesendeKonfig('table', {
      options: {
        editing: { saveBuiltin: 'record_save_cell', addRow: { builtin: 'record_create' } },
        rowReorder: { field: 'pos', builtin: 'record_reorder' },
        rowActions: [
          { type: 'navigate', url: '/x', label: 'Öffnen' },
          { type: 'run_action', actionId: 4, label: 'Abschließen' },
          { builtin: 'record_delete', label: 'Löschen' },
        ],
        pageSize: 20,
      },
    });
    const options = cfg['options'] as Json;
    expect(options['editing']).toBeUndefined();
    expect(options['rowReorder']).toBeUndefined();
    expect(options['rowActions']).toEqual([{ type: 'navigate', url: '/x', label: 'Öffnen' }]);
    expect(options['pageSize']).toBe(20);
  });

  it('Knopf mit Server-Aktion: gesperrt und ohne Kennung; ein Navigations-Knopf bleibt', () => {
    const cfg = lesendeKonfig('button', {
      label: 'Los',
      action: { type: 'run_action', actionId: 7 },
    });
    expect(cfg['disabled']).toBe(true);
    expect(cfg['action']).toEqual({ type: 'run_action' });
    expect(lesendeKonfig('button', { action: { type: 'navigate', url: '/a' } })['disabled']).toBe(
      undefined
    );
  });

  it('Formular, Upload, Notiz und Workflow-Elemente: readOnly', () => {
    for (const typ of ['record-form', 'file-upload', 'note-editor', 'workflow-trigger']) {
      expect(lesendeKonfig(typ, { saveActionId: 3 })).toEqual({ readOnly: true });
    }
    expect(lesendeKonfig('text', { content: 'x' })).toEqual({ content: 'x' });
  });
});

// ── Guard: across all bundles the read configuration offers nothing for writing anymore ────────
const bundlesDir = fileURLToPath(new URL('../../../../bundles/', import.meta.url));
const bundles = readdirSync(bundlesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => `${bundlesDir}${d.name}/${d.name}.json`)
  .filter((f) => existsSync(f));
type BElement = { element_type: string; config?: Json; data_source?: Json | null };
// A bundle names actions by name (`_saveActionName` …); once imported, identifiers are there instead —
// and only by those does the derivation recognize an action. So translate like the import.
const kennungen = new Map<string, number>();
const kennung = (name: string) => {
  if (!kennungen.has(name)) kennungen.set(name, kennungen.size + 1);
  return kennungen.get(name);
};
const eingespielt = (e: BElement): BElement => ({
  ...e,
  config: elementActionsToIds(e.config ?? {}, kennung),
});
const buendelElemente: BElement[] = bundles.flatMap((f) => {
  const b = JSON.parse(readFileSync(f, 'utf8')) as {
    pages: { elements: BElement[] }[];
    fragments?: { config?: { elements?: BElement[] } }[];
  };
  return [
    ...b.pages.flatMap((p) => p.elements),
    ...(b.fragments ?? []).flatMap((fr) => fr.config?.elements ?? []),
  ].map(eingespielt);
});
// The scheduling from `/dach` (the live app is not in the repo) — the occasion for phase 8.
const einsatzplanung: BElement[] = [
  {
    element_type: 'calendar',
    config: {
      editable: true,
      targetCollection: 'auftraege',
      onDayClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
    },
    data_source: { type: 'record', collection: 'auftraege' },
  },
  { element_type: 'record-form', config: { collection: 'auftraege', allowDelete: true } },
];

describe('Wächter: Lese-Konfiguration aller Bündel-Elemente bietet nichts zum Schreiben an', () => {
  const alle = [...buendelElemente, ...einsatzplanung];
  const alsElement = (e: BElement, config: Json) =>
    el(e.element_type, config, (e.data_source ?? null) as Json | null);

  it('Gegenprobe: im Original schreiben viele Elemente oder lösen Aktionen aus', () => {
    const aktiv = alle.filter(
      (e) =>
        schreibt(tabellenAngebot([alsElement(e, e.config ?? {})])) ||
        aktionsVerweise(e.config ?? {}).length > 0
    );
    expect(bundles.length).toBeGreaterThanOrEqual(2);
    expect(aktiv.length).toBeGreaterThanOrEqual(20);
  });

  it.each(alle.map((e, i) => [i, e.element_type, e] as const))('#%i %s', (_i, typ, e) => {
    const cfg = lesendeKonfig(typ, e.config ?? {});
    expect(schreibt(tabellenAngebot([alsElement(e, cfg)]))).toBe(false);
    expect(aktionsVerweise(cfg)).toEqual([]);
  });
});

// ── Derivations and routes against a mock database ────────────────────────────────────────────
const EINSATZ = 80;
const BAUSTELLE = 81;

/** Two pages: scheduling is written only by the office, the construction site by everyone. */
function datenbank(rolle: 'geselle' | 'buero') {
  const elemente = [
    {
      id: 5,
      page_id: EINSATZ,
      element_type: 'calendar',
      ref_name: 'calendar_1',
      config: { editable: true, targetCollection: 'auftraege' },
      data_source: { type: 'record', collection: 'auftraege' },
      sort_order: 0,
      slug: 'einsatzplanung',
      meta: { title: 'Einsatzplanung', writeRoles: ['buero'] },
    },
    {
      id: 6,
      page_id: EINSATZ,
      element_type: 'button',
      ref_name: 'abschliessen',
      config: { action: { type: 'run_action', actionId: 7 } },
      data_source: null,
      sort_order: 1,
      slug: 'einsatzplanung',
      meta: { title: 'Einsatzplanung', writeRoles: ['buero'] },
    },
    {
      id: 7,
      page_id: EINSATZ,
      element_type: 'workflow-trigger',
      ref_name: 'start',
      config: { workflowId: 12 },
      data_source: null,
      sort_order: 2,
      slug: 'einsatzplanung',
      meta: { title: 'Einsatzplanung', writeRoles: ['buero'] },
    },
  ];
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: 'editor' }] };
    if (sql.includes('app.app_role_member') && sql.includes('r.level')) {
      return { rows: [{ name: rolle, level: 'editor' }] };
    }
    if (/SELECT id, parent_id, meta FROM app\.application_page WHERE app_id = \$1/.test(sql)) {
      return {
        rows: [
          { id: EINSATZ, parent_id: null, meta: { writeRoles: ['buero'] } },
          { id: BAUSTELLE, parent_id: null, meta: {} },
        ],
      };
    }
    if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(sql)) {
      const id = params[1] === 'einsatzplanung' ? EINSATZ : BAUSTELLE;
      return { rows: [{ id, app_id: 3, slug: params[1], meta: { title: String(params[1]) } }] };
    }
    if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(sql)) {
      return { rows: [{ id: 3, name: 'Dach' }] };
    }
    if (/FROM app\.application_page_element e/.test(sql)) return { rows: elemente };
    if (/FROM app\.application_page_element WHERE page_id = \$1/.test(sql)) {
      return { rows: elemente.filter((e) => e.page_id === params[0]) };
    }
    if (/SELECT 1 FROM app_dach\.auftraege WHERE record_key/.test(sql)) {
      return { rows: [{ '?column?': 1 }] };
    }
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  queryMock.mockReset();
  writeRecord.mockClear();
});

describe('Ableitungen über eine Seite nur zum Lesen', () => {
  const lesend = { gesperrt: new Set<number>(), nurLesen: new Set([EINSATZ]) };
  const frei = { gesperrt: new Set<number>(), nurLesen: new Set<number>() };

  it('keine Aktion: der Knopf der Einsatzplanung bietet sie dem Leser nicht an', async () => {
    datenbank('geselle');
    expect([...(await seitenAktionen(3, lesend)).keys()]).toEqual([]);
    expect([...(await seitenAktionen(3, frei)).keys()]).toEqual([7]);
  });

  it('Workflows: lesen ja, starten nein', async () => {
    datenbank('geselle');
    expect(await appWorkflowIds(3, lesend)).toEqual([12]);
    expect(await appWorkflowIds(3, lesend, { schreibend: true })).toEqual([]);
    expect(await appWorkflowIds(3, frei, { schreibend: true })).toEqual([12]);
  });
});

describe('Routen: der Geselle liest die Einsatzplanung, das Büro schreibt', () => {
  const app = createApp();
  const token = (username: string) =>
    signToken({
      userId: 3,
      username,
      displayName: username,
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });

  it('Seiten-Load: NUR_LESEN im Kontext und der Kalender in seiner Lese-Konfiguration', async () => {
    datenbank('geselle');
    const res = await request(app)
      .get('/api/apps/3/pages/einsatzplanung')
      .set('Authorization', `Bearer ${token('geselle')}`);
    expect(res.status).toBe(200);
    expect(res.body.data.contextSnapshot.page.NUR_LESEN).toBe(true);
    const kalender = res.body.data.elements.find((e: Json) => e['element_type'] === 'calendar');
    expect(kalender.config.editable).toBe(false);
    const knopf = res.body.data.elements.find((e: Json) => e['element_type'] === 'button');
    expect(knopf.config.disabled).toBe(true);
  });

  it('Gegenprobe: das Büro bekommt die Seite unverändert', async () => {
    datenbank('buero');
    const res = await request(app)
      .get('/api/apps/3/pages/einsatzplanung')
      .set('Authorization', `Bearer ${token('buero')}`);
    expect(res.body.data.contextSnapshot.page.NUR_LESEN).toBeUndefined();
    const kalender = res.body.data.elements.find((e: Json) => e['element_type'] === 'calendar');
    expect(kalender.config.editable).toBe(true);
  });

  it('Umplanen (ändern in auftraege): Geselle 403, Büro 200', async () => {
    const umplanen = (wer: string) =>
      request(app)
        .post('/api/apps/3/records/auftraege')
        .set('Authorization', `Bearer ${token(wer)}`)
        .send({ recordKey: 'a1', data: { termin_start: '2026-10-27' } });
    datenbank('geselle');
    const geselle = await umplanen('geselle');
    expect(geselle.status).toBe(403);
    expect(writeRecord).not.toHaveBeenCalled();
    datenbank('buero');
    expect((await umplanen('buero')).status).toBe(200);
    expect(writeRecord).toHaveBeenCalledTimes(1);
  });

  it('Aktion und Workflow-Start von der Lese-Seite: Geselle abgelehnt', async () => {
    datenbank('geselle');
    const aktion = await request(app)
      .post('/api/apps/3/actions/7/run')
      .set('Authorization', `Bearer ${token('geselle')}`)
      .send({ params: {} });
    expect(aktion.status).toBe(403);
    const workflow = await request(app)
      .post('/api/apps/3/workflows/12/run')
      .set('Authorization', `Bearer ${token('geselle')}`)
      .send({});
    expect(workflow.status).toBe(404);
  });
});
