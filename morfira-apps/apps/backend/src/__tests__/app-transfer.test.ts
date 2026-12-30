import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const {
  layoutRemap,
  childrenRemap,
  actionConnectorsToNames,
  actionConnectorsToIds,
  dataSourceConnectorToName,
  dataSourceConnectorToId,
  dataSourceHttpConnectorToName,
  dataSourceHttpConnectorToId,
  dataSourceToTransfer,
  dataSourceFromTransfer,
  reportConnectorsToNames,
  reportConnectorsToIds,
  elementActionsToNames,
  elementActionsToIds,
  remapElementChildren,
  configReportToName,
  configReportToId,
  fragmentConfigToTransfer,
  fragmentConfigFromTransfer,
} = await import('../services/app-transfer.js');

describe('layoutRemap', () => {
  it('remaps elementId through the map, leaving unmapped items', () => {
    const idx = new Map([
      [10, 0],
      [11, 1],
    ]);
    const out = layoutRemap(
      {
        gridCols: 12,
        items: [
          { elementId: 10, x: 0 },
          { elementId: 99, x: 1 },
        ],
      },
      (id) => idx.get(id)
    );
    expect(out['items']).toEqual([
      { elementId: 0, x: 0 },
      { elementId: 99, x: 1 },
    ]);
    expect(out['gridCols']).toBe(12);
  });

  it('round-trips id → index → newId', () => {
    const toIndex = new Map([
      [10, 0],
      [11, 1],
    ]);
    const exported = layoutRemap({ items: [{ elementId: 10 }, { elementId: 11 }] }, (id) =>
      toIndex.get(id)
    );
    const newIds = [500, 501];
    const imported = layoutRemap(exported, (i) => newIds[i]);
    expect(imported['items']).toEqual([{ elementId: 500 }, { elementId: 501 }]);
  });
});

describe('childrenRemap', () => {
  it('maps each child id and drops unmapped ones', () => {
    const idx = new Map([
      [10, 0],
      [11, 1],
    ]);
    expect(childrenRemap([10, 11, 77], (id) => idx.get(id))).toEqual([0, 1]);
  });
  it('returns undefined for non-arrays', () => {
    expect(childrenRemap(undefined, () => 0)).toBeUndefined();
  });
});

describe('remapElementChildren', () => {
  const idx = new Map([
    [10, 0],
    [11, 1],
    [12, 2],
  ]);
  const m = (id: number) => idx.get(id);

  it('remaps top-level children (container/dialog)', () => {
    expect(remapElementChildren({ children: [10, 11] }, m)).toEqual({ children: [0, 1] });
  });

  it('remaps nested tabs[].children and steps[].children (tabs/wizard)', () => {
    expect(
      remapElementChildren(
        {
          title: 'x',
          tabs: [
            { label: 'A', children: [10] },
            { label: 'B', children: [11, 12] },
          ],
        },
        m
      )
    ).toEqual({
      title: 'x',
      tabs: [
        { label: 'A', children: [0] },
        { label: 'B', children: [1, 2] },
      ],
    });
    expect(remapElementChildren({ steps: [{ label: 'S1', children: [12, 10] }] }, m)).toEqual({
      steps: [{ label: 'S1', children: [2, 0] }],
    });
  });

  it('round-trips wizard steps id → index → newId', () => {
    const exported = remapElementChildren({ steps: [{ label: 'S', children: [10, 11] }] }, m);
    const newIds = [500, 501];
    const imported = remapElementChildren(exported, (i) => newIds[i]);
    expect(imported).toEqual({ steps: [{ label: 'S', children: [500, 501] }] });
  });

  it('leaves configs without children/tabs/steps untouched', () => {
    expect(remapElementChildren({ title: 'x', label: 'y' }, m)).toEqual({ title: 'x', label: 'y' });
  });
});

describe('report connector remap', () => {
  const config = {
    page: { size: 'A4' },
    blocks: [
      { id: 'b1', type: 'heading', content: 'x' },
      { id: 'b2', type: 'table', dataSource: { type: 'sql', query: 'SELECT 1', connectionId: 7 } },
      { id: 'b3', type: 'table', sourceKey: 'rows' },
    ],
  };

  it('replaces table connectionId with _connectorName on export', () => {
    const out = reportConnectorsToNames(config, (id) => (id === 7 ? 'pg' : undefined));
    const blocks = out['blocks'] as Record<string, unknown>[];
    expect((blocks[1]!['dataSource'] as Record<string, unknown>)['_connectorName']).toBe('pg');
    expect((blocks[1]!['dataSource'] as Record<string, unknown>)['connectionId']).toBeUndefined();
    // non-table + vars-sourced blocks untouched
    expect(blocks[0]).toEqual(config.blocks[0]);
    expect(blocks[2]).toEqual(config.blocks[2]);
  });

  it('round-trips name → new connectionId on import', () => {
    const exported = reportConnectorsToNames(config, (id) => (id === 7 ? 'pg' : undefined));
    const imported = reportConnectorsToIds(exported, (name) => (name === 'pg' ? 42 : undefined));
    const blocks = imported['blocks'] as Record<string, unknown>[];
    expect((blocks[1]!['dataSource'] as Record<string, unknown>)['connectionId']).toBe(42);
    expect((blocks[1]!['dataSource'] as Record<string, unknown>)['_connectorName']).toBeUndefined();
  });
});

describe('action connector remap', () => {
  it('round-trips connectorId → name → newId', () => {
    const config = {
      steps: [
        { type: 'query', query: 'SELECT 1', connectorId: 5 },
        { type: 'set_variable', key: 'a', value: 'b' },
      ],
    };
    const idToName = new Map([[5, 'prod-db']]);
    const exported = actionConnectorsToNames(
      config,
      (id) => idToName.get(id),
      () => undefined
    );
    const step0 = (exported['steps'] as Record<string, unknown>[])[0]!;
    expect(step0['connectorId']).toBeUndefined();
    expect(step0['_connectorName']).toBe('prod-db');

    const nameToId = new Map([['prod-db', 88]]);
    const imported = actionConnectorsToIds(
      exported,
      (n) => nameToId.get(n),
      () => undefined
    );
    const back = (imported['steps'] as Record<string, unknown>[])[0]!;
    expect(back['connectorId']).toBe(88);
    expect(back['_connectorName']).toBeUndefined();
  });
});

describe('action http connector remap (L15)', () => {
  it('round-trips httpConnectorId → name → newId', () => {
    const config = {
      steps: [
        { type: 'http_request', method: 'POST', url: '/api/v1/notes', httpConnectorId: 3 },
        { type: 'http_request', method: 'GET', url: 'https://fremd.example/x' },
      ],
    };
    const exported = actionConnectorsToNames(
      config,
      () => undefined,
      (id) => (id === 3 ? 'core-notes' : undefined)
    );
    const [mitConnector, ohneConnector] = exported['steps'] as Record<string, unknown>[];
    expect(mitConnector!['httpConnectorId']).toBeUndefined();
    expect(mitConnector!['_httpConnectorName']).toBe('core-notes');
    // A step without a connector stays untouched.
    expect(ohneConnector!['url']).toBe('https://fremd.example/x');

    const imported = actionConnectorsToIds(
      exported,
      () => undefined,
      (name) => (name === 'core-notes' ? 91 : undefined)
    );
    const zurueck = (imported['steps'] as Record<string, unknown>[])[0]!;
    expect(zurueck['httpConnectorId']).toBe(91);
    expect(zurueck['_httpConnectorName']).toBeUndefined();
  });

  it('lässt die nackte Zahl nicht ins Bündel, wenn der Name fehlt', () => {
    // Otherwise the imported app would point to a foreign connector id — exactly the finding from L15.
    const config = { steps: [{ type: 'http_request', url: '/x', httpConnectorId: 3 }] };
    const exported = actionConnectorsToNames(
      config,
      () => undefined,
      () => undefined
    );
    const step = (exported['steps'] as Record<string, unknown>[])[0]!;
    expect(step['httpConnectorId']).toBeUndefined();
    expect(step['_httpConnectorName']).toBeUndefined();
  });

  it('übersetzt jeden Schritt mit Connector-Kennung, nicht nur http_request (ADR 0347)', () => {
    // The content gardener's test run hangs on the same connector — with the per-type rule
    // an export would have written the bare number into the bundle.
    const config = {
      steps: [{ type: 'knowledge_check', collection: 'wissen', httpConnectorId: 3 }],
    };
    const exported = actionConnectorsToNames(
      config,
      () => undefined,
      (id) => (id === 3 ? 'core-notes' : undefined)
    );
    const step = (exported['steps'] as Record<string, unknown>[])[0]!;
    expect(step['_httpConnectorName']).toBe('core-notes');
    expect(step['httpConnectorId']).toBeUndefined();
    const imported = actionConnectorsToIds(
      exported,
      () => undefined,
      (name) => (name === 'core-notes' ? 91 : undefined)
    );
    expect((imported['steps'] as Record<string, unknown>[])[0]!['httpConnectorId']).toBe(91);
  });
});

describe('data source connector remap', () => {
  it('round-trips connectionId → name → newId', () => {
    const exported = dataSourceConnectorToName(
      { type: 'sql', query: 'x', connectionId: 5 },
      (id) => (id === 5 ? 'prod-db' : undefined)
    );
    expect(exported!['connectionId']).toBeUndefined();
    expect(exported!['_connectorName']).toBe('prod-db');
    const imported = dataSourceConnectorToId(exported, (n) => (n === 'prod-db' ? 88 : undefined));
    expect(imported!['connectionId']).toBe(88);
    expect(imported!['_connectorName']).toBeUndefined();
  });
  it('passes through null / local sources', () => {
    expect(dataSourceConnectorToName(null, () => 'x')).toBeNull();
    expect(dataSourceConnectorToName({ type: 'sql', query: 'x' }, () => 'x')).toEqual({
      type: 'sql',
      query: 'x',
    });
  });
});

describe('element action-ref remap (bundle transport of actionId)', () => {
  const idToName = (id: number) => (id === 5 ? 'Anlegen' : id === 6 ? 'Löschen' : undefined);
  const nameToId = (n: string) => (n === 'Anlegen' ? 91 : n === 'Löschen' ? 92 : undefined);

  it('button action.actionId round-trips via _actionName', () => {
    const cfg = { label: 'Los', action: { type: 'run_action', actionId: 5, params: { x: 1 } } };
    const exp = elementActionsToNames(cfg, idToName);
    const a = exp['action'] as Record<string, unknown>;
    expect(a['actionId']).toBeUndefined();
    expect(a['_actionName']).toBe('Anlegen');
    expect(a['params']).toEqual({ x: 1 }); // andere Felder unangetastet
    const imp = elementActionsToIds(exp, nameToId);
    const a2 = imp['action'] as Record<string, unknown>;
    expect(a2['actionId']).toBe(91);
    expect(a2['_actionName']).toBeUndefined();
  });

  it('both buttons of the page header round-trip', () => {
    // The page header (ADR 0482) was missing here: in every app made from the roofing template the button
    // “Kolonne: 8 Std. Arbeit buchen” called action 7247 — the identifier of the source app (ADR 0639).
    const cfg = {
      title: 'Baustelle',
      primaryAction: { type: 'run_action', label: 'Buchen', actionId: 5, reloadRefs: 'heute' },
      secondaryAction: { type: 'run_action', label: 'Weg', actionId: 6 },
    };
    const exp = elementActionsToNames(cfg, idToName);
    expect(exp).toEqual({
      title: 'Baustelle',
      primaryAction: {
        type: 'run_action',
        label: 'Buchen',
        reloadRefs: 'heute',
        _actionName: 'Anlegen',
      },
      secondaryAction: { type: 'run_action', label: 'Weg', _actionName: 'Löschen' },
    });
    const imp = elementActionsToIds(exp, nameToId);
    expect(imp).toEqual({
      ...cfg,
      primaryAction: { ...cfg.primaryAction, actionId: 91 },
      secondaryAction: { ...cfg.secondaryAction, actionId: 92 },
    });
  });

  it('every action field of the element settings round-trips — read from the schema, not from memory', () => {
    // A new element with an action field is caught here before its button points nowhere after an import.
    const schema = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../../db/schema-export/config-schema.json', import.meta.url)),
        'utf8'
      )
    ) as { fields: { scope: string; field_key: string }[] };
    const fields = schema.fields.filter(
      (f) => f.scope.startsWith('element.') && /actionId$/i.test(f.field_key)
    );
    expect(fields.length).toBeGreaterThan(10);
    const lost = fields.filter(({ field_key }) => {
      const path = field_key.split('.');
      const cfg = path.reduceRight<unknown>((inner, part) => ({ [part]: inner }), 5) as Record<
        string,
        unknown
      >;
      const exp = elementActionsToNames(cfg, idToName);
      const text = JSON.stringify(exp);
      if (/"\w*actionId":/i.test(text) || !text.includes('Anlegen')) return true;
      return (
        JSON.stringify(elementActionsToIds(exp, nameToId)) !==
        JSON.stringify(cfg).replace('5', '91')
      );
    });
    expect(lost.map((f) => `${f.scope}: ${f.field_key}`)).toEqual([]);
  });

  it('record-form submitActionId round-trips', () => {
    const exp = elementActionsToNames({ title: 'F', submitActionId: 5 }, idToName);
    expect(exp['submitActionId']).toBeUndefined();
    expect(exp['_submitActionName']).toBe('Anlegen');
    const imp = elementActionsToIds(exp, nameToId);
    expect(imp['submitActionId']).toBe(91);
    expect(imp['_submitActionName']).toBeUndefined();
  });

  it('die Wissens-Elemente tragen ihre Aktionen über den Namen — beide Richtungen', () => {
    // Until 2026-09-13 `uploadActionId` did not go through the transfer at all: an exported bundle
    // carried the bare number, and after the import the element pointed to an arbitrary foreign
    // action — the same error as back then with `httpConnectorId` (ADR 0156).
    for (const [idFeld, nameFeld] of [
      ['uploadActionId', '_uploadActionName'],
      ['harvestActionId', '_harvestActionName'],
      ['feedbackActionId', '_feedbackActionName'],
    ] as const) {
      const exp = elementActionsToNames({ title: 'W', [idFeld]: 5 }, idToName);
      expect(exp[idFeld], `${idFeld} bleibt als Zahl im Bündel stehen`).toBeUndefined();
      expect(exp[nameFeld]).toBe('Anlegen');
      const imp = elementActionsToIds(exp, nameToId);
      expect(imp[idFeld], `${nameFeld} wird beim Import nicht aufgelöst`).toBe(91);
      expect(imp[nameFeld]).toBeUndefined();
    }
  });

  it('table row/header actions round-trip; unmapped ids drop the name', () => {
    const cfg = {
      options: {
        pagination: true,
        rowActions: [
          { type: 'run_action', label: 'Del', actionId: 6 },
          { type: 'navigate', label: 'Go', url: '/x' },
        ],
        headerActions: [{ type: 'run_action', label: 'New', actionId: 5 }],
      },
    };
    const exp = elementActionsToNames(cfg, idToName);
    const o = exp['options'] as Record<string, unknown>;
    expect((o['rowActions'] as Record<string, unknown>[])[0]!['_actionName']).toBe('Löschen');
    expect((o['rowActions'] as Record<string, unknown>[])[1]).toEqual({
      type: 'navigate',
      label: 'Go',
      url: '/x',
    });
    expect((o['headerActions'] as Record<string, unknown>[])[0]!['_actionName']).toBe('Anlegen');
    expect(o['pagination']).toBe(true);
    const imp = elementActionsToIds(exp, nameToId);
    const o2 = imp['options'] as Record<string, unknown>;
    expect((o2['rowActions'] as Record<string, unknown>[])[0]!['actionId']).toBe(92);
    expect((o2['headerActions'] as Record<string, unknown>[])[0]!['actionId']).toBe(91);
  });

  it('spreadsheet saveActionId round-trips', () => {
    const exp = elementActionsToNames({ saveActionId: 6 }, idToName);
    expect(exp['_saveActionName']).toBe('Löschen');
    expect(elementActionsToIds(exp, nameToId)['saveActionId']).toBe(92);
  });

  it('table inline-edit options.editing.saveActionId + addRow.actionId round-trip', () => {
    const cfg = {
      options: { editing: { saveActionId: 5, addRow: { title: 'Neu', actionId: 6 } } },
    };
    const exp = elementActionsToNames(cfg, idToName);
    const ed = (exp['options'] as Record<string, unknown>)['editing'] as Record<string, unknown>;
    expect(ed['saveActionId']).toBeUndefined();
    expect(ed['_saveActionName']).toBe('Anlegen');
    expect((ed['addRow'] as Record<string, unknown>)['_actionName']).toBe('Löschen');
    const imp = elementActionsToIds(exp, nameToId);
    const ed2 = (imp['options'] as Record<string, unknown>)['editing'] as Record<string, unknown>;
    expect(ed2['saveActionId']).toBe(91);
    expect((ed2['addRow'] as Record<string, unknown>)['actionId']).toBe(92);
  });

  it('configs without action refs pass through unchanged', () => {
    const cfg = { label: 'x', columns: [{ field: 'a' }] };
    expect(elementActionsToNames(cfg, idToName)).toEqual(cfg);
    expect(elementActionsToIds(cfg, nameToId)).toEqual(cfg);
  });

  // ADR 0070: a standard action points to no row in `application_action` — its key
  // is stable across instances. Exactly for that reason the remap must not touch it: if it treated
  // `builtin` like a reference, the action would arrive in the target system without a target.
  it('leaves built-in table actions untouched (they carry no DB id)', () => {
    const cfg = {
      options: {
        rowActions: [{ type: 'run_action', builtin: 'record_delete' }],
        headerActions: [{ type: 'run_action', builtin: 'record_delete_selected', bulk: true }],
        editing: {
          saveBuiltin: 'record_save_cell',
          addRow: { builtin: 'record_create', title: 'Neu' },
        },
      },
    };
    expect(elementActionsToNames(cfg, idToName)).toEqual(cfg);
    expect(elementActionsToIds(cfg, nameToId)).toEqual(cfg);
  });
});

describe('http connector remap (N1 bundle transport)', () => {
  it('round-trips httpConnectorId → name → newId on an api source', () => {
    const exported = dataSourceHttpConnectorToName(
      { type: 'api', path: '/api/v1/admin/models', httpConnectorId: 3 },
      (id) => (id === 3 ? 'core-admin' : undefined)
    );
    expect(exported!['httpConnectorId']).toBeUndefined();
    expect(exported!['_httpConnectorName']).toBe('core-admin');
    // relative path survives untouched
    expect(exported!['path']).toBe('/api/v1/admin/models');
    const imported = dataSourceHttpConnectorToId(exported, (n) =>
      n === 'core-admin' ? 91 : undefined
    );
    expect(imported!['httpConnectorId']).toBe(91);
    expect(imported!['_httpConnectorName']).toBeUndefined();
  });

  it('leaves absolute-URL api sources (no httpConnectorId) untouched', () => {
    const ds = { type: 'api', url: 'https://api.example.com/x' };
    expect(dataSourceHttpConnectorToName(ds, () => 'core-admin')).toEqual(ds);
  });

  it('dataSourceToTransfer/FromTransfer compose SQL + HTTP remap in one pass', () => {
    const sqlNames = new Map([[5, 'pg']]);
    const httpNames = new Map([[3, 'core-admin']]);
    const sql = dataSourceToTransfer(
      { type: 'sql', query: 'x', connectionId: 5 },
      (id) => sqlNames.get(id),
      (id) => httpNames.get(id)
    );
    expect(sql!['_connectorName']).toBe('pg');
    const api = dataSourceToTransfer(
      { type: 'api', path: '/m', httpConnectorId: 3 },
      (id) => sqlNames.get(id),
      (id) => httpNames.get(id)
    );
    expect(api!['_httpConnectorName']).toBe('core-admin');
    const back = dataSourceFromTransfer(
      api,
      () => 88,
      (n) => (n === 'core-admin' ? 91 : undefined)
    );
    expect(back!['httpConnectorId']).toBe(91);
  });

  it('report table blocks round-trip httpConnectorId through the extended report helpers', () => {
    const config = {
      blocks: [
        { id: 'b1', type: 'table', dataSource: { type: 'api', path: '/runs', httpConnectorId: 3 } },
      ],
    };
    const exported = reportConnectorsToNames(
      config,
      () => undefined,
      (id) => (id === 3 ? 'core-admin' : undefined)
    );
    const eBlock = (exported['blocks'] as Record<string, unknown>[])[0]!;
    expect((eBlock['dataSource'] as Record<string, unknown>)['_httpConnectorName']).toBe(
      'core-admin'
    );
    const imported = reportConnectorsToIds(
      exported,
      () => undefined,
      (n) => (n === 'core-admin' ? 91 : undefined)
    );
    const iBlock = (imported['blocks'] as Record<string, unknown>[])[0]!;
    expect((iBlock['dataSource'] as Record<string, unknown>)['httpConnectorId']).toBe(91);
  });
});

describe('element action remap lässt Listen unter `options` Listen', () => {
  // Until 2026-09-17 the remap copied `config.options` by spread — even if it was an array.
  // `{ ...[a, b] }` is `{ "0": a, "1": b }`: every round trip turned a select's option list
  // into an object with digit keys (Core console and Knowledge, each checked in as a bundle).
  const optionen = [
    { label: '1 Stunde', value: '1h' },
    { label: '7 Tage', value: '7d' },
  ];

  it('in beide Richtungen', () => {
    const cfg = { label: 'Zeitfenster', options: optionen };
    expect(elementActionsToNames(cfg, () => undefined)).toEqual(cfg);
    expect(elementActionsToIds(cfg, () => undefined)).toEqual(cfg);
  });

  it('und übersetzt die Tabellen-Optionen weiterhin', () => {
    const cfg = { options: { rowActions: [{ type: 'run_action', actionId: 4 }], pageSize: 25 } };
    expect(elementActionsToNames(cfg, (id) => (id === 4 ? 'löschen' : undefined))).toEqual({
      options: { rowActions: [{ type: 'run_action', _actionName: 'löschen' }], pageSize: 25 },
    });
  });
});

describe('Berichtsverweise reisen per Name', () => {
  // Found while building the template “Rechnungen (Handwerk)” (invoices (trades)): `render_report.reportId` traveled as a
  // bare number — after import or version rollback the PDF button pointed to a foreign report.
  const reportIdToName = (id: number) => (id === 2 ? 'Rechnung' : undefined);
  const reportNameToId = (n: string) => (n === 'Rechnung' ? 57 : undefined);

  it('render_report: Kennung → Name → neue Kennung', () => {
    const config = {
      nodes: [
        { id: 'n1', type: 'render_report', reportId: 2, filename: 'r.pdf' },
        { id: 'n2', type: 'query', query: 'SELECT 1' },
      ],
    };
    const exported = actionConnectorsToNames(
      config,
      () => undefined,
      () => undefined,
      reportIdToName
    );
    const [bericht] = exported['nodes'] as Record<string, unknown>[];
    expect(bericht).toEqual({
      id: 'n1',
      type: 'render_report',
      _reportName: 'Rechnung',
      filename: 'r.pdf',
    });
    const imported = actionConnectorsToIds(
      exported,
      () => undefined,
      () => undefined,
      reportNameToId
    );
    expect((imported['nodes'] as Record<string, unknown>[])[0]).toEqual({
      id: 'n1',
      type: 'render_report',
      reportId: 57,
      filename: 'r.pdf',
    });
  });

  it('ein unbekannter Bericht verliert die Kennung, statt auf einen fremden zu zeigen', () => {
    const exported = actionConnectorsToNames(
      { nodes: [{ id: 'n1', type: 'render_report', reportId: 9 }] },
      () => undefined,
      () => undefined,
      reportIdToName
    );
    expect((exported['nodes'] as Record<string, unknown>[])[0]).toEqual({
      id: 'n1',
      type: 'render_report',
    });
    const imported = actionConnectorsToIds(
      { nodes: [{ id: 'n1', type: 'render_report', _reportName: 'Weg' }] },
      () => undefined,
      () => undefined,
      reportNameToId
    );
    expect((imported['nodes'] as Record<string, unknown>[])[0]).toEqual({
      id: 'n1',
      type: 'render_report',
    });
  });

  it('pdf-preview und Fragmente ebenso', () => {
    expect(configReportToName({ reportId: 2, height: 400 }, reportIdToName)).toEqual({
      _reportName: 'Rechnung',
      height: 400,
    });
    expect(configReportToId({ _reportName: 'Rechnung' }, reportNameToId)).toEqual({ reportId: 57 });
    const fragment = {
      elements: [{ element_type: 'pdf-preview', config: { reportId: 2 } }],
      actions: [
        { name: 'pdf', config: { nodes: [{ id: 'a', type: 'render_report', reportId: 2 }] } },
      ],
    };
    const out = fragmentConfigToTransfer(
      fragment,
      () => undefined,
      () => undefined,
      reportIdToName
    );
    expect(JSON.stringify(out)).not.toContain('"reportId"');
    const back = fragmentConfigFromTransfer(
      out,
      () => undefined,
      () => undefined,
      reportNameToId
    );
    expect((back['elements'] as Array<{ config: unknown }>)[0]!.config).toEqual({ reportId: 57 });
  });
});
