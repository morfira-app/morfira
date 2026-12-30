import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formularZeilenbedarf, formularZeilenbedarfAuto } from '@morfira/builder-shared';

const createMessageMock = vi.fn();
const queryMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
const queryReadOnlyMock = vi.fn();
const ddlQueryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  // define_collection creates structure through the DDL service (ADR 0212).
  ddlPool: {
    query: ddlQueryMock,
    connect: vi.fn(async () => ({ query: ddlQueryMock, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: queryReadOnlyMock,
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// Diagnostic core (ADR 0084): the tools are wrappers over these services — mocked here so that the
// tests check the wrapper invariants (dryRun: true, collectDebug: true, capping), not the
// services themselves (they have their own tests).
const runActionMock = vi.fn();
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));
const loadPageMock = vi.fn();
vi.mock('../services/page-service.js', () => ({ loadPage: loadPageMock }));
const validateBuiltAppMock = vi.fn();
vi.mock('../services/ai/builder-validate.js', () => ({
  snapshotApp: vi.fn().mockResolvedValue(null),
  validateBuiltApp: validateBuiltAppMock,
  findBuildIssues: vi.fn().mockReturnValue([]),
  repairInstruction: vi.fn().mockReturnValue('repair'),
}));
const getOpsStatusMock = vi.fn();
vi.mock('../services/ops/status.js', () => ({ getOpsStatus: getOpsStatusMock }));
const generateCrudPageMock = vi.fn();
const proposeCrudPageMock = vi.fn();
vi.mock('../services/crud-generator-persist.js', () => ({
  generateCrudPage: generateCrudPageMock,
  proposeCrudPage: proposeCrudPageMock,
}));
const importAppMock = vi.fn();
vi.mock('../services/app-transfer.js', () => ({ importApp: importAppMock, exportApp: vi.fn() }));

const { runAgent } = await import('../services/ai/agent.js');
const { pool: mockedPool } = await import('../db/pool.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { bestaetigungsCode } = await import('../services/ai/bestaetigung.js');

/** The context of a run in which the human confirmed the deletion with the code (ADR 0169). */
function bestaetigt(werkzeug: string, ziel: string) {
  const ctx = { appId: 7, username: 'a' };
  return { ...ctx, humanMessage: `LÖSCHEN ${bestaetigungsCode(ctx, 7, werkzeug, ziel)}` };
}

// Provider-neutral agent turns (G2 facade contract).
function toolUseMsg(name: string, input: unknown, id = 't1') {
  return {
    text: '',
    toolCalls: [{ id, name, input }],
    raw: [{ type: 'tool_use', id, name, input }],
  };
}
function textMsg(text: string) {
  return { text, toolCalls: [], raw: [{ type: 'text', text }] };
}

beforeEach(() => {
  createMessageMock.mockReset();
  queryMock.mockReset();
  ddlQueryMock.mockReset();
  ddlQueryMock.mockImplementation((sql: string) =>
    Promise.resolve(
      /SELECT db_schema FROM app\.application/.test(sql)
        ? { rows: [{ db_schema: 'demo' }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    )
  );
  queryReadOnlyMock.mockReset();
  runActionMock.mockReset();
  loadPageMock.mockReset();
  validateBuiltAppMock.mockReset();
  getOpsStatusMock.mockReset();
  generateCrudPageMock.mockReset();
  proposeCrudPageMock.mockReset();
  importAppMock.mockReset();
  (mockedPool.connect as ReturnType<typeof vi.fn>).mockReset();
});

describe('runAgent', () => {
  it('executes a tool then returns the final text reply', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 1, slug: 'home', title: 'Home' }], rowCount: 1 });
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', {}))
      .mockResolvedValueOnce(textMsg('Found 1 page.'));

    const result = await runAgent([{ role: 'user', content: 'list pages' }], {
      appId: 1,
      username: 'admin',
    });

    expect(result.toolCalls.map((c) => c.name)).toContain('list_pages');
    expect(result.reply).toBe('Found 1 page.');
    expect(result.iterations).toBe(2);
  });

  it('stops at the iteration cap if the model never stops calling tools', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    createMessageMock.mockResolvedValue(toolUseMsg('list_pages', {}));

    const result = await runAgent([{ role: 'user', content: 'x' }], {
      appId: 1,
      username: 'admin',
    });

    expect(result.iterations).toBe(8);
    // Eight build steps plus the final round without tools (ADR 0389): it summarizes instead of
    // building — the mock's tool call is not executed there.
    expect(createMessageMock).toHaveBeenCalledTimes(9);
    expect(result.stopReason).toBe('max_iterations');
  });

  it('passes a per-turn model override into the LLM facade (ADR 0086)', async () => {
    createMessageMock.mockResolvedValueOnce(textMsg('ok'));

    await runAgent([{ role: 'user', content: 'x' }], { appId: 1, username: 'admin' }, undefined, {
      model: '@lokal/llama-3.1',
    });

    expect(createMessageMock.mock.calls[0]![0]).toMatchObject({ model: '@lokal/llama-3.1' });
  });

  it('emits live tool progress events to onEvent (SSE streaming)', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 1, slug: 'home', title: 'Home' }], rowCount: 1 });
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', {}))
      .mockResolvedValueOnce(textMsg('done'));

    const events: unknown[] = [];
    await runAgent([{ role: 'user', content: 'x' }], { appId: 1, username: 'admin' }, (e) =>
      events.push(e)
    );

    expect(events).toContainEqual({ type: 'tool', name: 'list_pages' });
    expect(events).toContainEqual({ type: 'tool_result', name: 'list_pages', ok: true });
  });
});

describe('agent tool surface (security)', () => {
  it('exposes inspect + validated writes/edits only — the sole free-SQL tool is read-only', () => {
    const names = AGENT_TOOLS.map((t) => t.definition.name).sort();
    expect(names).toEqual([
      'add_element',
      'check_app',
      'create_action',
      'create_app',
      'create_connector_from_template',
      'create_page',
      'create_report',
      'create_solver_model',
      'create_workflow',
      'debug_resolve_page',
      'define_collection',
      'delete_action',
      'delete_element',
      'delete_page',
      'delete_variable',
      'describe_collection',
      'describe_problem',
      'dry_run_action',
      'find_usages',
      'generate_crud_page',
      'get_action',
      'get_ai_run',
      'get_app_overview',
      'get_app_template',
      'get_audit',
      'get_config_help',
      'get_ops_status',
      'get_report',
      'get_request_trace',
      'get_run_detail',
      'get_workflow',
      'infer_collection_schema',
      'layout_page',
      'list_access',
      'list_actions',
      'list_ai_runs',
      'list_app_templates',
      'list_apps',
      'list_collections',
      'list_connector_operations',
      'list_connector_templates',
      'list_diagnostic_errors',
      'list_element_types',
      'list_events',
      'list_page_elements',
      'list_pages',
      'list_reports',
      'list_runs',
      'list_saved_queries',
      'list_skill_seams',
      'list_workflows',
      'look_at_page',
      'propose_connector_operation',
      'query_database',
      'read_connector_operation',
      'remove_demo_data',
      'run_action',
      'save_role',
      'save_skill_draft',
      'scaffold_from_template',
      'scaffold_http_connector',
      'search_api_description',
      'search_help',
      'set_app_persons',
      'set_app_theme',
      'set_connector_operations',
      'set_element_roles',
      'set_http_connector_active',
      'set_navigation',
      'set_page_roles',
      'set_ui_rules',
      'set_variable',
      'shift_demo_dates',
      'suggest_ai_replacements',
      'test_data_source',
      'update_action',
      'update_element',
      'update_http_connector',
      'update_page',
      'update_report',
      'update_workflow',
      'validate_skill_manifest',
      'write_record',
    ]);
    // No raw/arbitrary DB-mutation primitive. The create_*/update_*/delete_* tools ARE writes,
    // but each is typed, single-object, app-scoped, audited and validated (not a raw-SQL escape
    // hatch) — so the guard targets the dangerous primitives, not verbs (ADR 0085: delete wurde
    // mit den legitimen Lösch-Tools ein normales Verb, wie zuvor update mit den Edit-Tools).
    expect(AGENT_TOOLS.some((t) => /\b(raw|exec|drop|truncate)\b/i.test(t.definition.name))).toBe(
      false
    );
    // Deleting is slowed down: every delete tool needs the HUMAN's consent (ADR 0169) —
    // a `confirm` that the model sets itself no longer exists. delete_action only deactivates
    // (the platform's delete semantics, reactivatable).
    for (const t of AGENT_TOOLS.filter((x) => x.definition.name.startsWith('delete_'))) {
      expect(t.definition.description).toContain("HUMAN's confirmation");
      const props = (t.definition.input_schema['properties'] ?? {}) as Record<string, unknown>;
      expect(props).not.toHaveProperty('confirm');
    }
    // Only query_database accepts a free-form SQL string, and it is read-only (asserted below).
    const sqlTools = AGENT_TOOLS.filter((t) => {
      const props = (t.definition.input_schema['properties'] ?? {}) as Record<string, unknown>;
      return 'sql' in props;
    });
    expect(sqlTools.map((t) => t.definition.name)).toEqual(['query_database']);
    // The agent can only save a skill DRAFT — there is no skill activation tool (human-gated).
    expect(
      AGENT_TOOLS.some((t) => /skill/i.test(t.definition.name) && /activ/i.test(t.definition.name))
    ).toBe(false);
    // What the assistant can arm, it arms only with the HUMAN's consent
    // (ADR 0353: REST connectors) — class instead of single case, a new arming tool stands out here.
    const schalter = AGENT_TOOLS.filter((t) => /activ/i.test(t.definition.name));
    expect(schalter.map((t) => t.definition.name)).toEqual(['set_http_connector_active']);
    for (const t of schalter) {
      expect(t.definition.description).toContain("HUMAN's confirmation");
      const props = (t.definition.input_schema['properties'] ?? {}) as Record<string, unknown>;
      expect(props).not.toHaveProperty('confirm');
    }
    // Layout grammar by construction: the layout tool's schema knows no coordinate fields —
    // the agent describes structure (sections), never x/y/w/h.
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    const lpSchema = JSON.stringify(lp.definition.input_schema);
    for (const coord of ['"x"', '"y"', '"w"', '"h"']) expect(lpSchema).not.toContain(coord);
  });

  it('get_app_overview aggregates the app state (meta + pages/elements + collections + workflows)', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 1, slug: 'demo', name: 'Demo', is_public: false }],
        rowCount: 1,
      }) // app meta
      .mockResolvedValueOnce({ rows: [{ id: 10, slug: 'home', title: 'Home' }], rowCount: 1 }) // pages
      .mockResolvedValueOnce({
        rows: [{ page_id: 10, element_type: 'table', ref_name: 't1' }],
        rowCount: 1,
      }) // elements
      // ADR 0211: counting is per collection table — first resolve the app's tables …
      .mockResolvedValueOnce({
        rows: [
          {
            db_schema: 'demo',
            collection: 'besucher',
            fields: [{ name: 'name', type: 'text' }],
            key_field: null,
          },
        ],
        rowCount: 1,
      }) // collection tables
      .mockResolvedValueOnce({
        rows: [
          { collection: 'besucher', fields: [{ name: 'name', type: 'string', required: true }] },
        ],
        rowCount: 1,
      }) // schema
      .mockResolvedValueOnce({
        rows: [{ id: 5, name: 'Approve', description: null, webhook: false, is_active: true }],
        rowCount: 1,
      }) // actions
      .mockResolvedValueOnce({
        rows: [
          { id: 9, name: 'WF', trigger_type: 'event', config: { nodes: [{ targetAppId: 1 }] } },
        ],
        rowCount: 1,
      }) // workflows
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // subscriptions
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // connectors
      // ADR 0125: the HTTP connectors with their id — without it the agent cannot
      // set `dataSource.httpConnectorId`.
      .mockResolvedValueOnce({
        rows: [{ id: 73, name: 'TMDb', base_url: 'https://api.themoviedb.org/3', global: false }],
        rowCount: 1,
      }) // httpConnectors
      .mockResolvedValueOnce({ rows: [{ key: 'API_KEY' }], rowCount: 1 }) // variables
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // reports
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // saved queries (ADR 0244)
      // … then count over all tables in one statement (runs after the resolution).
      .mockResolvedValueOnce({ rows: [{ collection: 'besucher', n: 3 }], rowCount: 1 });
    const ov = AGENT_TOOLS.find((t) => t.definition.name === 'get_app_overview')!;

    const out = JSON.parse(await ov.handler({}, { appId: 1, username: 'admin' })) as {
      app: { name: string };
      pages: Array<{ slug: string; elements: Array<{ type: string }> }>;
      collections: Array<{ collection: string; records: number; fields: Array<{ name: string }> }>;
      workflows: Array<{ name: string; touchesThisApp: boolean }>;
      variables: string[];
    };

    expect(out.app.name).toBe('Demo');
    expect(out.pages[0]!.slug).toBe('home');
    expect(out.pages[0]!.elements[0]!.type).toBe('table');
    expect(out.collections[0]).toMatchObject({ collection: 'besucher', records: 3 });
    expect(out.collections[0]!.fields[0]!.name).toBe('name');
    // The workflow targets appId 1 via a step → flagged as touching this app.
    expect(out.workflows).toEqual([{ id: 9, name: 'WF', trigger: 'event', touchesThisApp: true }]);
    expect(out.variables).toEqual(['API_KEY']);
  });

  // ADR 0635: a help text over 600 characters came back cut, and no tool returned the rest — the
  // assistant asked the user for the help of its own app. `fullHelp` names the pages to return whole.
  it('get_app_overview liefert die Hilfe der genannten Seiten ganz, sonst gekürzt mit Wegweiser', async () => {
    const lang = 'Satz. '.repeat(200).trim();
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 1, slug: 'demo', name: 'Demo' }], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [
          { id: 10, slug: 'rechnungen', title: 'Rechnungen', help: lang },
          { id: 11, slug: 'kunden', title: 'Kunden', help: lang },
        ],
        rowCount: 2,
      })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const ov = AGENT_TOOLS.find((t) => t.definition.name === 'get_app_overview')!;
    const out = JSON.parse(
      await ov.handler({ fullHelp: ['rechnungen'] }, { appId: 1, username: 'admin' })
    ) as { pages: Array<{ slug: string; help?: string }> };
    const hilfe = Object.fromEntries(out.pages.map((p) => [p.slug, p.help]));
    expect(hilfe['rechnungen']).toBe(lang);
    expect(hilfe['kunden']).toMatch(
      /… \[truncated, 1199 characters — fullHelp: \["kunden"\] returns it whole\]$/
    );
  });

  it('get_config_help returns schema fields AND the curated help doc (ADR 0060)', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ field_key: 'valueColumn', definition: { type: 'text', label: 'Wertespalte' } }],
        rowCount: 1,
      }) // config_schema
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // user_preference: no choice
      .mockResolvedValueOnce({
        rows: [{ title: 'KPI-Karte (kpi)', content_md: '# KPI-Karte\n…', lang: 'de' }],
        rowCount: 1,
      }); // help_doc
    const gh = AGENT_TOOLS.find((t) => t.definition.name === 'get_config_help')!;

    const out = JSON.parse(
      await gh.handler({ scope: 'element.kpi' }, { appId: 1, username: 'admin' })
    ) as { fields: Array<{ field_key: string }>; doc: { title: string } | null };

    expect(out.fields[0]!.field_key).toBe('valueColumn');
    expect(out.doc?.title).toBe('KPI-Karte (kpi)');
    // Scope splits at the FIRST dot into (category, type_key), bound as parameters — plus the
    // language of the person the agent works for (instance default without a choice).
    expect(queryMock.mock.calls[2]![1]).toEqual(['element', 'kpi', 'de']);
  });

  it('get_config_help and search_help read the help in the language of the person (AP6)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // config_schema
      .mockResolvedValueOnce({ rows: [{ locale: 'en' }], rowCount: 1 }) // user_preference
      .mockResolvedValueOnce({
        rows: [{ title: 'Approval', content_md: '# Approval', lang: 'en' }],
        rowCount: 1,
      });
    const gh = AGENT_TOOLS.find((t) => t.definition.name === 'get_config_help')!;
    const out = JSON.parse(
      await gh.handler({ scope: 'workflow_step.approval' }, { appId: 1, username: 'erika' })
    ) as { doc: { lang: string } | null };
    expect(out.doc?.lang).toBe('en');
    expect(queryMock.mock.calls[1]![1]).toEqual(['erika']);
    expect(queryMock.mock.calls[2]![1]).toEqual(['workflow_step', 'approval', 'en']);

    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce({ rows: [{ locale: 'en' }], rowCount: 1 }) // user_preference
      .mockResolvedValueOnce({
        rows: [
          { category: 'element', type_key: 'table', lang: 'en', title: 'Table', snippet: '…' },
        ],
        rowCount: 1,
      });
    const sh = AGENT_TOOLS.find((t) => t.definition.name === 'search_help')!;
    await sh.handler({ query: 'table' }, { appId: null, username: 'erika' });
    expect(queryMock.mock.calls[1]![1]).toEqual(['table', 'en']);
  });

  it('get_config_help covers step categories without config_schema rows (doc only)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // no config_schema rows for steps
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // user_preference
      .mockResolvedValueOnce({
        rows: [{ title: 'Genehmigung (approval)', content_md: '# Genehmigung' }],
        rowCount: 1,
      });
    const gh = AGENT_TOOLS.find((t) => t.definition.name === 'get_config_help')!;

    const out = JSON.parse(
      await gh.handler({ scope: 'workflow_step.approval' }, { appId: 1, username: 'admin' })
    ) as { fields: unknown[]; doc: { title: string } | null };

    expect(out.fields).toEqual([]);
    expect(out.doc?.title).toBe('Genehmigung (approval)');
    expect(queryMock.mock.calls[2]![1]).toEqual(['workflow_step', 'approval', 'de']);
  });

  it('get_config_help sagt bei einem unbekannten Scope, dass es ihn nicht gibt (Demo-Befund L7)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // no config_schema fields
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // user_preference
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // no help
      .mockResolvedValueOnce({
        rows: [{ type_key: 'condition' }, { type_key: 'reject' }],
        rowCount: 2,
      });
    const gh = AGENT_TOOLS.find((t) => t.definition.name === 'get_config_help')!;
    const out = JSON.parse(
      await gh.handler({ scope: 'action_step.fail' }, { appId: 1, username: 'admin' })
    ) as { unknownScope?: string; hint?: string };
    expect(out.unknownScope).toBe('action_step.fail');
    expect(out.hint).toContain('reject');
  });

  it('update_element shallow-merges config, stays app-scoped, and audit-logs before/after', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ config: { a: 1 }, data_source: null, ref_name: 't1' }],
        rowCount: 1,
      }) // current
      .mockResolvedValueOnce({ rows: [{ app_slug: 'a', schema: [] }], rowCount: 1 }) // ADR 0500
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const ue = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;

    const out = await ue.handler(
      { elementId: 50, config: { b: 2 } },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"updated":true');
    const update = queryMock.mock.calls[2]!;
    expect(String(update[0])).toMatch(/UPDATE\s+app\.application_page_element/);
    // config is merged (a kept, b added), and the write is bound to id + ctx.appId.
    expect(JSON.parse((update[1] as unknown[])[0] as string)).toEqual({ a: 1, b: 2 });
    expect((update[1] as unknown[])[3]).toBe(50);
    expect((update[1] as unknown[])[4]).toBe(1);
    expect(String(queryMock.mock.calls[3]![0])).toMatch(/INSERT INTO app\.audit_log/);
  });

  it('update_element merges options key by key — a patch never drops rowActions (ADR 0404)', async () => {
    // Run 929 (electrician start page): `{options:{touch,pageSize}}` replaced all options, the three
    // row actions on “Offene Störungen” (open faults) were silently gone.
    const rowActions = [{ type: 'run_action', label: 'Unterwegs', actionId: 7 }];
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            config: { options: { touch: true, rowActions, fill: true } },
            data_source: null,
            ref_name: 't1',
          },
        ],
        rowCount: 1,
      }) // current
      .mockResolvedValueOnce({ rows: [{ app_slug: 'a', schema: [] }], rowCount: 1 }) // ADR 0500
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const ue = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;

    const out = await ue.handler(
      { elementId: 50, config: { options: { pageSize: 8, fill: null } } },
      { appId: 1, username: 'admin' }
    );

    const update = queryMock.mock.calls[2]!;
    expect(JSON.parse((update[1] as unknown[])[0] as string)).toEqual({
      options: { touch: true, rowActions, pageSize: 8 },
    });
    // What was left is in the answer — the model does not have to guess.
    expect(JSON.parse(out).keptOptions).toEqual(['touch', 'rowActions']);
  });

  it('update_element refuses an element from another app (no cross-app edit)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // current select finds nothing (app-scoped)
    const ue = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;
    await expect(
      ue.handler({ elementId: 999, config: { x: 1 } }, { appId: 1, username: 'admin' })
    ).rejects.toThrow(/not found/i);
  });

  it('update_page sets meta.title + slug, app-scoped and audited', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ slug: 'old', meta: { title: 'Old' } }], rowCount: 1 }) // current
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const up = AGENT_TOOLS.find((t) => t.definition.name === 'update_page')!;

    const out = await up.handler(
      { pageId: 10, title: 'New', slug: 'new' },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"slug":"new"');
    const update = queryMock.mock.calls[1]!;
    expect(String(update[0])).toMatch(/UPDATE\s+app\.application_page\b/);
    expect(JSON.parse((update[1] as unknown[])[0] as string)).toEqual({ title: 'New' });
    expect((update[1] as unknown[])[1]).toBe('new');
    expect((update[1] as unknown[])[3]).toBe(1); // ctx.appId bound
  });

  it('set_app_theme merges a curated preset into meta.theme, validated and audited', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ meta: { icon: 'star', theme: { fontFamily: 'Inter' } } }],
        rowCount: 1,
      }) // current meta
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const st = AGENT_TOOLS.find((t) => t.definition.name === 'set_app_theme')!;

    const out = await st.handler({ preset: 'dark-technical' }, { appId: 1, username: 'admin' });

    expect(out).toContain('"updated":true');
    const update = queryMock.mock.calls[1]!;
    expect(String(update[0])).toMatch(/UPDATE\s+app\.application\b/);
    const nextMeta = JSON.parse((update[1] as unknown[])[0] as string) as Record<string, unknown>;
    // Preset applied; unrelated meta keys and existing theme fields survive the shallow merge.
    expect(nextMeta['icon']).toBe('star');
    // Since ADR 0091 a preset also carries the base tone and its own key — otherwise the
    // app would stay in default gray although the agent chose a palette.
    // Since ADR 0093 a preset brings **two** accents: `accent` applies in the light scheme,
    // `accentDark` in the dark one. `dark-technical` had only 2.1:1 on white — the contrast checker
    // found that, and the second value is the answer to it.
    expect(nextMeta['theme']).toEqual({
      fontFamily: 'Inter',
      preset: 'dark-technical',
      accent: '#0069a8',
      accentDark: '#38bdf8',
      neutral: 'slate',
      colorScheme: 'dark',
    });
    expect((update[1] as unknown[])[1]).toBe(1); // ctx.appId bound
    expect(String(queryMock.mock.calls[2]![0])).toMatch(/INSERT INTO app\.audit_log/);
  });

  it('set_app_theme rejects invalid accents and unknown presets (schema-clean values only)', async () => {
    const st = AGENT_TOOLS.find((t) => t.definition.name === 'set_app_theme')!;
    queryMock.mockResolvedValueOnce({ rows: [{ meta: {} }], rowCount: 1 });
    await expect(st.handler({ accent: 'red' }, { appId: 1, username: 'admin' })).rejects.toThrow(
      /invalid theme/i
    );
    queryMock.mockResolvedValueOnce({ rows: [{ meta: {} }], rowCount: 1 });
    await expect(
      st.handler({ preset: 'neon-pink' }, { appId: 1, username: 'admin' })
    ).rejects.toThrow(/unknown preset/i);
  });

  it('list_app_templates returns the library rows (read-only, no category filter)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, name: 'Wissens-Assistent', description: null, category: 'mittelstand' }],
      rowCount: 1,
    });
    const lt = AGENT_TOOLS.find((t) => t.definition.name === 'list_app_templates')!;

    const out = await lt.handler({}, { appId: 1, username: 'admin' });

    expect(out).toContain('Wissens-Assistent');
    // Read path: plain pooled query, parameterless when no category filter is given.
    expect(queryMock.mock.calls[0]![1]).toBeUndefined();
  });

  it('add_element inserts a configured element and places it on the page layout', async () => {
    queryMock
      // ADR 0123: the element type is checked against the known ones first.
      .mockResolvedValueOnce({ rows: [{ typ: 'record-form' }], rowCount: 1 }) // known types
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }) // page belongs to app
      .mockResolvedValueOnce({ rows: [{ app_slug: 'a', schema: [] }], rowCount: 1 }) // ADR 0500
      .mockResolvedValueOnce({ rows: [{ n: '0' }], rowCount: 1 }) // element count
      .mockResolvedValueOnce({ rows: [{ id: 50 }], rowCount: 1 }) // insert element
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // no layout yet
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // insert layout
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const ae = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;

    const out = await ae.handler(
      { pageId: 7, elementType: 'record-form', config: { collection: 'besucher' } },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"elementId":50');
    // App-scoped page check (pageId + ctx.appId bound).
    expect(queryMock.mock.calls[1]![1]).toEqual([7, 1]);
    // Element insert is parameterized; a layout slot is created so the page actually renders it.
    expect(String(queryMock.mock.calls[4]![0])).toMatch(
      /INSERT INTO\s+app\.application_page_element/
    );
    expect(String(queryMock.mock.calls[6]![0])).toMatch(/application_page_layout/);
    // Type-aware slot (Phase 0): a record-form is a centered 8-col column, not the old 6×4.
    const layout = JSON.parse((queryMock.mock.calls[6]![1] as unknown[])[2] as string) as {
      items: Array<Record<string, unknown>>;
    };
    expect(layout.items[0]).toMatchObject({ elementId: 50, x: 2, y: 0, w: 8, h: 7 });
  });

  it('add_element meldet unbekannte Config-Felder als Hinweis, statt sie still zu speichern (ADR 0389)', async () => {
    // Village shop L7: `rowActions[].size` was acknowledged with `updated: true` and never took effect.
    queryMock.mockImplementation(async (sql: string) => {
      if (/FROM app\.config_schema WHERE scope LIKE/.test(sql))
        return { rows: [{ typ: 'table' }], rowCount: 1 };
      if (/FROM app\.config_schema WHERE scope = \$1/.test(sql)) {
        return {
          rows: [{ field_key: 'columns' }, { field_key: 'options.rowActions' }],
          rowCount: 2,
        };
      }
      if (/INSERT INTO\s+app\.application_page_element/.test(sql))
        return { rows: [{ id: 51 }], rowCount: 1 };
      if (/FROM app\.application_page\b/.test(sql)) return { rows: [{ id: 7 }], rowCount: 1 };
      // The action the row action points to exists (BA19 checks it).
      if (/FROM app\.application_action/.test(sql))
        return { rows: [{ id: 7, name: 'Freigeben' }], rowCount: 1 };
      if (/count/i.test(sql)) return { rows: [{ n: '0' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const ae = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
    const out = JSON.parse(
      await ae.handler(
        {
          pageId: 7,
          elementType: 'table',
          config: { options: { rowActions: [{ type: 'run_action', actionId: 7, size: 'xl' }] } },
        },
        { appId: 1, username: 'admin' }
      )
    ) as { created: boolean; warnings?: string[] };
    expect(out.created).toBe(true);
    expect(out.warnings?.[0]).toContain('options.rowActions[0].size');
    queryMock.mockReset();
  });

  it('layout_page composes sections into grid layouts for all three breakpoints atomically', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }) // page belongs to app
      .mockResolvedValueOnce({
        rows: [
          { id: 1, element_type: 'text' },
          { id: 2, element_type: 'kpi' },
          { id: 3, element_type: 'kpi' },
          { id: 4, element_type: 'table' },
        ],
        rowCount: 4,
      }) // active elements
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert default
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert tablet
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert mobile
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;

    const out = await lp.handler(
      {
        pageId: 7,
        archetype: 'dashboard',
        sections: [
          { kind: 'page-header', elementIds: [1] },
          { kind: 'kpi-row', elementIds: [2, 3] },
          { kind: 'full', elementIds: [4] },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"updated":true');
    // One upsert per breakpoint, app-scoped and parameterized.
    const upserts = queryMock.mock.calls.slice(2, 5);
    for (const call of upserts) {
      expect(String(call[0])).toMatch(/ON CONFLICT \(page_id, breakpoint\)/);
      expect((call[1] as unknown[])[0]).toBe(1);
      expect((call[1] as unknown[])[1]).toBe(7);
    }
    expect(upserts.map((c) => (c[1] as unknown[])[3])).toEqual(['default', 'tablet', 'mobile']);
    // Default: header row, two KPI tiles side by side, full-width table below.
    const def = JSON.parse((upserts[0]![1] as unknown[])[2] as string) as {
      items: Array<Record<string, unknown>>;
    };
    expect(def.items).toEqual([
      { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
      { elementId: 2, x: 0, y: 2, w: 6, h: 2 },
      { elementId: 3, x: 6, y: 2, w: 6, h: 2 },
      { elementId: 4, x: 0, y: 4, w: 12, h: 6 },
    ]);
    // Mobile: the same elements stack full width.
    const mobile = JSON.parse((upserts[2]![1] as unknown[])[2] as string) as {
      items: Array<Record<string, unknown>>;
    };
    expect(mobile.items.every((i) => i['x'] === 0 && i['w'] === 12)).toBe(true);
    expect(String(queryMock.mock.calls[5]![0])).toMatch(/INSERT INTO app\.audit_log/);
  });

  it('layout_page puts a page-header element into the top header section — wherever it came (ADR 0482)', async () => {
    const lauf = async (sections: unknown[]) => {
      queryMock.mockReset();
      queryMock
        .mockResolvedValueOnce({ rows: [{ id: 7, slug: 'start' }], rowCount: 1 })
        .mockResolvedValueOnce({
          rows: [
            { id: 1, element_type: 'kpi', ref_name: 'a', config: {} },
            { id: 2, element_type: 'kpi', ref_name: 'b', config: {} },
            { id: 4, element_type: 'table', ref_name: 'liste', config: {} },
            { id: 9, element_type: 'page-header', ref_name: 'kopf', config: { title: 'Start' } },
          ],
          rowCount: 4,
        })
        .mockResolvedValue({ rows: [], rowCount: 1 });
      const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
      const out = JSON.parse(
        await lp.handler({ pageId: 7, sections }, { appId: 1, username: 'admin' })
      );
      const upserts = queryMock.mock.calls.filter((c) =>
        /ON CONFLICT \(page_id, breakpoint\)/.test(String(c[0]))
      );
      const layouts = upserts.map(
        (c) =>
          JSON.parse((c[1] as unknown[])[2] as string) as { items: Array<Record<string, number>> }
      );
      return { out, layouts };
    };

    // Named in the `full` section below the list: it moves to the top, the answer says so.
    const unten = await lauf([
      { kind: 'kpi-row', elementIds: [1, 2] },
      { kind: 'full', elementIds: [4, 9] },
    ]);
    expect(unten.out.movedToHeader).toEqual([9]);
    expect(unten.out.headerNote).toContain('page-header');
    for (const layout of unten.layouts) {
      // On every device the first row, full width, one grid row — the height is measured by the grid.
      expect(layout.items[0]).toEqual({ elementId: 9, x: 0, y: 0, w: 12, h: 1 });
      expect(layout.items.find((i) => i['elementId'] === 1)!['y']).toBe(1);
    }
    expect(unten.out.designProblems).toEqual([]);

    // Forgotten: the tool adds it — at the top, not in the remainder section at the end.
    const vergessen = await lauf([
      { kind: 'kpi-row', elementIds: [1, 2] },
      { kind: 'full', elementIds: [4] },
    ]);
    expect(vergessen.out.appendedAtEnd).toEqual([9]);
    expect(vergessen.out.movedToHeader).toEqual([9]);
    expect(vergessen.layouts[0]!.items[0]).toMatchObject({ elementId: 9, y: 0 });

    // Already set correctly: nothing moved, nothing reported.
    const richtig = await lauf([
      { kind: 'page-header', elementIds: [9] },
      { kind: 'kpi-row', elementIds: [1, 2] },
      { kind: 'full', elementIds: [4] },
    ]);
    expect(richtig.out).not.toHaveProperty('movedToHeader');
    expect(richtig.layouts[0]!.items[0]).toEqual({ elementId: 9, x: 0, y: 0, w: 12, h: 1 });
  });

  it('layout_page gibt einem Formular die Höhe seiner Felder (EL7)', async () => {
    // Cooling log in the village shop: three fields side by side got 7 rows, with empty space below.
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }) // page belongs to app
      .mockResolvedValueOnce({
        rows: [
          { id: 1, element_type: 'text', config: {} },
          {
            id: 2,
            element_type: 'record-form',
            config: {
              collection: 'messung',
              layout: 'grid',
              gridCols: 3,
              fields: [{ name: 'geraet' }, { name: 'temperatur' }, { name: 'schicht' }],
            },
          },
          { id: 3, element_type: 'table', config: {} },
        ],
        rowCount: 3,
      })
      .mockResolvedValue({ rows: [], rowCount: 1 }); // upserts + audit
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    await lp.handler(
      {
        pageId: 7,
        sections: [
          { kind: 'page-header', elementIds: [1] },
          { kind: 'form', elementIds: [2] },
          { kind: 'full', elementIds: [3] },
        ],
      },
      { appId: 1, username: 'admin' }
    );
    // Found by the statement, not by position: a list of plain names reads the data model first (ADR 0641).
    const upsert = queryMock.mock.calls.find((c) =>
      /ON CONFLICT \(page_id, breakpoint\)/.test(String(c[0]))
    )!;
    const def = JSON.parse((upsert[1] as unknown[])[2] as string) as {
      items: Array<{ elementId: number; h: number }>;
    };
    expect(def.items.find((i) => i.elementId === 2)!.h).toBe(3);
  });

  it('layout_page rechnet mit, was das Formular aus dem Datenmodell ergänzt (ADR 0641)', async () => {
    // The list names two of four fields; the form asks for the two required ones as well.
    const modell = ['kunde', 'datum', 'grund', 'ort'].map((name) => ({
      name,
      type: 'text',
      required: true,
      maxLength: 40,
    }));
    const hoehe = async (config: Record<string, unknown>) => {
      queryMock.mockReset();
      queryMock.mockImplementation((sql: string) => {
        if (/FROM app\.application_page_element/.test(sql)) {
          return Promise.resolve({
            rows: [
              { id: 2, element_type: 'record-form', config: { collection: 'besuche', ...config } },
            ],
            rowCount: 1,
          });
        }
        if (/application_record_schema/.test(sql)) {
          return Promise.resolve({
            rows: [{ db_schema: 'app_x', collection: 'besuche', fields: modell }],
            rowCount: 1,
          });
        }
        if (/FROM app\.application_page/.test(sql)) {
          return Promise.resolve({ rows: [{ id: 7, slug: 'erfassen', theme: {} }], rowCount: 1 });
        }
        return Promise.resolve({ rows: [], rowCount: 1 });
      });
      const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
      await lp.handler(
        { pageId: 7, sections: [{ kind: 'form', elementIds: [2] }] },
        { appId: 1, username: 'admin' }
      );
      const upsert = queryMock.mock.calls.find((c) =>
        /ON CONFLICT \(page_id, breakpoint\)/.test(String(c[0]))
      )!;
      return (
        JSON.parse((upsert[1] as unknown[])[2] as string) as {
          items: Array<{ elementId: number; h: number }>;
        }
      ).items.find((i) => i.elementId === 2)!.h;
    };
    const zeilen = (n: number) =>
      formularZeilenbedarf(modell.slice(0, n), 1, { rowHeight: 60, gap: 8 });
    expect(await hoehe({ fields: ['kunde', 'datum'] })).toBe(zeilen(4));
    // With an own action nobody adds anything — the form keeps exactly its two fields.
    expect(await hoehe({ fields: ['kunde', 'datum'], submitActionId: 5 })).toBe(zeilen(2));
  });

  it('layout_page rechnet ein Formular ohne layout ab Generation 2 zu zweit (ADR 0485/0491)', async () => {
    const felder = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name) => ({
      name,
      type: 'text',
      maxLength: 40,
    }));
    const hoehe = async (generation?: number) => {
      queryMock.mockReset();
      queryMock
        .mockResolvedValueOnce({
          rows: [{ id: 7, slug: 'erfassen', theme: generation ? { generation } : {} }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({
          rows: [
            { id: 2, element_type: 'record-form', config: { collection: 'x', fields: felder } },
          ],
          rowCount: 1,
        })
        .mockResolvedValue({ rows: [], rowCount: 1 });
      const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
      await lp.handler(
        { pageId: 7, sections: [{ kind: 'form', elementIds: [2] }] },
        { appId: 1, username: 'admin' }
      );
      const upsert = queryMock.mock.calls.find((c) =>
        /ON CONFLICT \(page_id, breakpoint\)/.test(String(c[0]))
      )!;
      return (
        JSON.parse((upsert[1] as unknown[])[2] as string) as {
          items: Array<{ elementId: number; h: number }>;
        }
      ).items.find((i) => i.elementId === 2)!.h;
    };
    const einspaltig = await hoehe();
    const zuZweit = await hoehe(2);
    expect(einspaltig).toBe(formularZeilenbedarf(felder, 1, { rowHeight: 60, gap: 8 }));
    expect(zuZweit).toBe(formularZeilenbedarfAuto(felder, undefined, { rowHeight: 60, gap: 8 }));
    expect(zuZweit).toBeLessThan(einspaltig);
  });

  it('layout_page gibt einer Aufgabe die Höhe ihres Vertrags (Demo-Befund EA2)', async () => {
    // Electrician app, “Angebot prüfen” (check quote): five fields in the default of five rows — the buttons
    // “Freigeben”/“Zurückgeben” (approve/return) lay outside the card.
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7, slug: 'angebot-pruefen' }], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [
          { id: 1, element_type: 'text', config: {} },
          { id: 2, element_type: 'workflow-interaction', config: {} },
        ],
        rowCount: 2,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            node: {
              type: 'user_interaction',
              pageSlug: 'angebot-pruefen',
              fields: [
                { key: 'nr', mode: 'show' },
                { key: 'kunde', mode: 'show' },
                { key: 'summe', mode: 'edit', type: 'number' },
                { key: 'rabatt', mode: 'fill', type: 'number' },
                { key: 'aufmass', mode: 'fill', type: 'file' },
              ],
            },
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 1 }); // upserts + audit
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    await lp.handler(
      {
        pageId: 7,
        sections: [
          { kind: 'page-header', elementIds: [1] },
          { kind: 'form', elementIds: [2] },
        ],
      },
      { appId: 1, username: 'admin' }
    );
    expect(String(queryMock.mock.calls[2]![0])).toMatch(/n->>'pageSlug' = \$1/);
    expect(queryMock.mock.calls[2]![1]).toEqual(['angebot-pruefen']);
    const def = JSON.parse((queryMock.mock.calls[3]![1] as unknown[])[2] as string) as {
      items: Array<{ elementId: number; h: number }>;
    };
    expect(def.items.find((i) => i.elementId === 2)!.h).toBeGreaterThan(5);
  });

  it('layout_page sagt, wenn eine Arbeitsfläche zur scrollenden Seite wird (Demo-Befund EA3)', async () => {
    // Electrician app, “Aufträge” (orders): the rebuild without `fit` turned the work area into a scrolling
    // page — the new start button was on it below the visible area, and nobody said so.
    const aufruf = async (fitVorher: string | null, fit?: string) => {
      queryMock.mockReset();
      queryMock
        .mockResolvedValueOnce({
          rows: [{ id: 7, slug: 'auftraege', fit_vorher: fitVorher }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({
          rows: [
            { id: 1, element_type: 'table', config: {} },
            { id: 2, element_type: 'workflow-trigger', config: {} },
          ],
          rowCount: 2,
        })
        .mockResolvedValue({ rows: [], rowCount: 1 });
      const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
      return JSON.parse(
        await lp.handler(
          {
            pageId: 7,
            sections: [
              { kind: 'main', elementIds: [1], fill: true },
              { kind: 'side', elementIds: [2] },
            ],
            ...(fit ? { fit } : {}),
          },
          { appId: 1, username: 'admin' }
        )
      ) as Record<string, unknown>;
    };
    expect((await aufruf('viewport'))['fitChanged']).toEqual({ before: 'viewport', now: 'scroll' });
    expect(await aufruf('viewport', 'viewport')).not.toHaveProperty('fitChanged');
    expect(await aufruf(null)).not.toHaveProperty('fitChanged');
    // ADR 0500 (G6): the hint says what happened — an explicit `scroll` is not “without fit”.
    expect((await aufruf('viewport'))['fitNote']).toMatch(/did not pass fit/);
    expect((await aufruf('viewport', 'scroll'))['fitNote']).toMatch(/switched it to fit "scroll"/);
  });

  it('layout_page warnt, wenn mit der Arbeitsfläche auch die Füllung wegfällt (ADR 0500, M2c)', async () => {
    // M2c, acceptance round: `fit: "scroll"` without fill — the list sat in a 400 px box.
    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 7, slug: 'auftraege', fit_vorher: 'viewport' }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [{ id: 1, element_type: 'table', config: {} }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    const out = JSON.parse(
      await lp.handler(
        { pageId: 7, fit: 'scroll', sections: [{ kind: 'main', elementIds: [1] }] },
        { appId: 1, username: 'admin' }
      )
    ) as { fitNote: string };
    expect(out.fitNote).toMatch(/No section has fill: true any more/);
    expect(out.fitNote).toMatch(/WORSE/);
  });

  it('layout_page leaves the children of a tabs element off the page (Seite „Bücher")', async () => {
    // The place knew only `config.children` and appended a tab's fields as “forgotten”
    // at the bottom — for six calls the agent cleared them away, and the tool put them back.
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }) // page belongs to app
      .mockResolvedValueOnce({
        rows: [
          { id: 1, element_type: 'text', config: {} },
          {
            id: 2,
            element_type: 'tabs',
            config: {
              tabs: [
                { label: 'Liste', children: [3] },
                { label: 'Neu', children: [4, 5] },
              ],
            },
          },
          { id: 3, element_type: 'table', config: {} },
          { id: 4, element_type: 'input', config: {} },
          { id: 5, element_type: 'button', config: {} },
        ],
        rowCount: 5,
      }) // active elements
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert default
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert tablet
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert mobile
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;

    await lp.handler(
      {
        pageId: 7,
        sections: [
          { kind: 'page-header', elementIds: [1] },
          { kind: 'full', elementIds: [2] },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    const def = JSON.parse((queryMock.mock.calls[2]![1] as unknown[])[2] as string) as {
      items: Array<{ elementId: number }>;
    };
    expect(def.items.map((i) => i.elementId)).toEqual([1, 2]);

    // … and explicitly naming a tab child is an error, as with `children`.
    queryMock.mockReset();
    queryMock.mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }).mockResolvedValueOnce({
      rows: [
        { id: 2, element_type: 'tabs', config: { tabs: [{ label: 'Neu', children: [4] }] } },
        { id: 4, element_type: 'input', config: {} },
      ],
      rowCount: 2,
    });
    await expect(
      lp.handler(
        { pageId: 7, sections: [{ kind: 'full', elementIds: [2, 4] }] },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/child of a container/);
  });

  it('layout_page makes a tabs block tall enough for its tallest tab (Seite „Bücher")', async () => {
    // The default of six rows cut off the tab “Neues Buch” (new book) with nine fields; the agent
    // sees no heights and reported “all fields visible”.
    const felder = [3, 4, 5, 6, 7, 8, 9, 10, 11];
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [
          { id: 1, element_type: 'text', config: {} },
          {
            id: 2,
            element_type: 'tabs',
            config: { tabs: [{ label: 'Neu', children: felder }] },
          },
          ...felder.map((id) => ({ id, element_type: 'input', config: { label: 'Feld' } })),
        ],
        rowCount: 11,
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;

    await lp.handler(
      {
        pageId: 7,
        sections: [
          { kind: 'page-header', elementIds: [1] },
          { kind: 'full', elementIds: [2] },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    const def = JSON.parse((queryMock.mock.calls[2]![1] as unknown[])[2] as string) as {
      items: Array<{ elementId: number; h: number }>;
    };
    // 46 px Kopf + 9 × 62 px + 8 × 8 px = 668 px ⇒ 10 Zeilen à 60 px + 8 px Abstand.
    expect(def.items.find((i) => i.elementId === 2)?.h).toBe(10);
  });

  it('layout_page marks a fill section and the workspace page (ADR 0187)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }) // page belongs to app
      .mockResolvedValueOnce({
        rows: [
          { id: 1, element_type: 'text' },
          { id: 4, element_type: 'table' },
        ],
        rowCount: 2,
      }) // active elements
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert default
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert tablet
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // upsert mobile
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;

    await lp.handler(
      {
        pageId: 7,
        fit: 'viewport',
        sections: [
          { kind: 'page-header', elementIds: [1] },
          { kind: 'full', elementIds: [4], fill: true },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    const saved = queryMock.mock.calls.slice(2, 5).map(
      (c) =>
        JSON.parse((c[1] as unknown[])[2] as string) as {
          fit?: string;
          items: Array<Record<string, unknown>>;
        }
    );
    for (const layout of saved) {
      expect(layout.items.find((i) => i['elementId'] === 4)?.['fillY']).toBe(true);
      expect(layout.items.find((i) => i['elementId'] === 1)).not.toHaveProperty('fillY');
    }
    expect(saved.map((l) => l.fit)).toEqual(['viewport', 'viewport', undefined]);
  });

  it('layout_page names the design linter findings in its own answer, with a fix (Demo-Befund A9)', async () => {
    const lauf = async (sections: unknown[], extra: Array<Record<string, unknown>> = []) => {
      queryMock
        .mockResolvedValueOnce({ rows: [{ id: 7, slug: 'plan' }], rowCount: 1 })
        .mockResolvedValueOnce({
          rows: [
            // A head by the wrapper's rule (ADR 0482): a text that begins with a heading.
            {
              id: 1,
              element_type: 'text',
              ref_name: 'kopf',
              config: { renderMode: 'markdown', content: '# Plan' },
            },
            { id: 4, element_type: 'table', ref_name: 'liste', config: {} },
            { id: 5, element_type: 'html', ref_name: 'hinweis', config: {} },
            ...extra,
          ],
          rowCount: 3 + extra.length,
        })
        .mockResolvedValue({ rows: [], rowCount: 1 });
      const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
      return JSON.parse(
        await lp.handler({ pageId: 7, sections }, { appId: 1, username: 'admin' })
      ) as {
        designProblems: Array<{ rule: string; elementId?: number; message: string; fix?: string }>;
        designNote?: string;
      };
    };

    const gut = await lauf([
      { kind: 'page-header', elementIds: [1] },
      { kind: 'full', elementIds: [5] },
      { kind: 'full', elementIds: [4], fill: true },
    ]);
    expect(gut.designProblems).toEqual([]);
    expect(gut).not.toHaveProperty('designNote');

    // The list fills, but below it there is still a hint: reported at once, not only in check_app.
    const voll = await lauf([
      { kind: 'page-header', elementIds: [1] },
      { kind: 'full', elementIds: [4], fill: true },
      { kind: 'full', elementIds: [5] },
    ]);
    expect(voll.designProblems).toEqual([
      expect.objectContaining({
        rule: 'designFillCrowded',
        elementId: 4,
        message: expect.stringContaining('Page "plan"'),
        fix: expect.stringContaining('LAST section'),
      }),
    ]);
    expect(voll.designNote).toContain('Do not loop');

    // Maintenance run 926 (EL9): the filling list sits below another table — on a
    // scrolling page it starts below half the screen height. Reported, with a counter-proposal.
    const tief = await lauf(
      [
        { kind: 'page-header', elementIds: [1] },
        { kind: 'full', elementIds: [5] },
        { kind: 'full', elementIds: [6] },
        { kind: 'full', elementIds: [4], fill: true },
      ],
      [{ id: 6, element_type: 'table', ref_name: 'verlauf', config: {} }]
    );
    expect(tief.designProblems).toEqual([
      expect.objectContaining({
        rule: 'designFillBelowFold',
        elementId: 4,
        fix: expect.stringContaining('options.pageSize'),
      }),
    ]);
  });

  it('layout_page refuses a workspace page without a fill section — before any write', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }).mockResolvedValueOnce({
      rows: [{ id: 4, element_type: 'table' }],
      rowCount: 1,
    });
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    await expect(
      lp.handler(
        { pageId: 7, fit: 'viewport', sections: [{ kind: 'full', elementIds: [4] }] },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/fill: true/);
    await expect(
      lp.handler(
        { pageId: 7, fit: 'fixed', sections: [{ kind: 'full', elementIds: [4] }] },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/fit must be/);
    // The old `fit` is read (EA3) — nothing may be written.
    expect(
      queryMock.mock.calls.some((c) =>
        /(INSERT INTO|UPDATE) app\.application_page_layout/.test(String(c[0]))
      )
    ).toBe(false);
  });

  it('layout_page refuses lists on a workspace page — they only grow on a scrolling page (EL7)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }).mockResolvedValueOnce({
      rows: [
        { id: 4, element_type: 'table' },
        { id: 5, element_type: 'table' },
      ],
      rowCount: 2,
    });
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    await expect(
      lp.handler(
        {
          pageId: 7,
          fit: 'viewport',
          sections: [
            { kind: 'lists', elementIds: [4] },
            { kind: 'full', elementIds: [5], fill: true },
          ],
        },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/scrolling page/);
    // The old `fit` is read (EA3) — nothing may be written.
    expect(
      queryMock.mock.calls.some((c) =>
        /(INSERT INTO|UPDATE) app\.application_page_layout/.test(String(c[0]))
      )
    ).toBe(false);
  });

  it('layout_page rejects incomplete or malformed structures (self-repair friendly errors)', async () => {
    const lp = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!;
    // Unknown archetype fails before any write.
    await expect(
      lp.handler(
        { pageId: 7, archetype: 'hero-page', sections: [{ kind: 'full', elementIds: [1] }] },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/unknown archetype/i);
    // An omitted element must not disappear from the page. Since ADR 0127 it is
    // **added later** instead of rejecting the call: the old sanction cost the
    // agent eight attempts in run 24 on a list that the tool itself knows. The
    // purpose of the protection stays — it is now checked on the result instead of on the error.
    queryMock.mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 }).mockResolvedValueOnce({
      rows: [
        { id: 1, element_type: 'text' },
        { id: 9, element_type: 'table' },
      ],
      rowCount: 2,
    });
    const nachgetragen = JSON.parse(
      await lp.handler(
        { pageId: 7, sections: [{ kind: 'page-header', elementIds: [1] }] },
        { appId: 1, username: 'admin' }
      )
    );
    expect(nachgetragen.appendedAtEnd).toEqual([9]);
    expect(nachgetragen.items).toBe(2);
    // Unknown section kinds name the valid grammar.
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 1, element_type: 'text' }], rowCount: 1 });
    await expect(
      lp.handler(
        { pageId: 7, sections: [{ kind: 'hero', elementIds: [1] }] },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/kind must be one of/);
  });

  it('create_action builds a validated step graph and inserts the action', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 42 }], rowCount: 1 }) // insert action
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;

    const out = await ca.handler(
      {
        name: 'Genehmigen',
        steps: [
          {
            type: 'upsert_record',
            collection: 'antraege',
            recordKey: '${params.recordKey}',
            data: { status: 'genehmigt' },
          },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"actionId":42');
    const insert = queryMock.mock.calls[0]!;
    expect(String(insert[0])).toMatch(/INSERT INTO\s+app\.application_action/);
    // The agent supplies only step bodies — the tool wraps them in a valid { nodes, edges } graph
    // (a generated start node + the upsert step, linked by an edge).
    const config = JSON.parse((insert[1] as unknown[])[3] as string) as {
      nodes: Array<{ type: string }>;
      edges: unknown[];
    };
    expect(config.nodes.map((n) => n.type)).toEqual(['start', 'upsert_record']);
    expect(config.edges).toHaveLength(1);
  });

  it('create_action rejects an invalid step shape (validated like the admin route)', async () => {
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;
    await expect(
      ca.handler(
        { name: 'Bad', steps: [{ type: 'not_a_real_step' }] },
        { appId: 1, username: 'admin' }
      )
    ).rejects.toThrow(/Unknown step type "not_a_real_step"\. Valid action step types: query/);
    // A valid type in the wrong shape still passes through the schema gate.
    await expect(
      ca.handler({ name: 'Bad', steps: [{ type: 'query' }] }, { appId: 1, username: 'admin' })
    ).rejects.toThrow(/Invalid action steps/);
  });

  it('create_action expands a condition with then/else into a branching graph', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 77 }], rowCount: 1 }) // insert action
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;

    await ca.handler(
      {
        name: 'Pruefen',
        steps: [
          {
            type: 'condition',
            left: '${params.betrag}',
            operator: '<=',
            right: '1000',
            then: [
              {
                type: 'upsert_record',
                collection: 'antraege',
                recordKey: '${params.recordKey}',
                data: { status: 'auto-genehmigt' },
              },
            ],
            else: [
              {
                type: 'upsert_record',
                collection: 'antraege',
                recordKey: '${params.recordKey}',
                data: { status: 'manuelle-pruefung' },
              },
            ],
          },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    const config = JSON.parse((queryMock.mock.calls[0]![1] as unknown[])[3] as string) as {
      nodes: Array<{ type: string }>;
      edges: Array<{ source: string; sourceHandle: string }>;
    };
    // start + condition + two upsert leaves; the condition fans out via 'true'/'false' handles.
    expect(config.nodes.map((n) => n.type).sort()).toEqual([
      'condition',
      'start',
      'upsert_record',
      'upsert_record',
    ]);
    const handles = config.edges.map((e) => e.sourceHandle).sort();
    expect(handles).toContain('true');
    expect(handles).toContain('false');
  });

  it('create_action with webhook:true never hands the agent a token (ADR 0448, Korrekturrunde A)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 88 }], rowCount: 1 }) // insert action
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;

    const out = await ca.handler(
      {
        name: 'Auto-Eingang',
        webhook: true,
        steps: [
          {
            type: 'upsert_record',
            collection: 'antraege',
            data: { titel: '${vars.titel}', status: 'neu' },
          },
        ],
      },
      { appId: 1, username: 'admin' }
    );

    const parsed = JSON.parse(out) as { webhookToken?: unknown; note?: string };
    // With the token the agent could trigger the action itself without a human — it gets none.
    expect(parsed.webhookToken).toBeNull();
    expect(parsed.note).toMatch(/a human generates the token in the action editor/);
    const insertCall = queryMock.mock.calls.find((c) =>
      /INSERT INTO app.application_action/.test(String(c[0]))
    )!;
    expect(String(insertCall[0])).not.toMatch(/webhook_token_hash/);
  });

  it('create_workflow builds a cross-app workflow and an event subscription', async () => {
    queryMock
      // Effect of the event workflow (ADR 0448): actions of the target app, connectors (instance-wide, app 9).
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 12 }], rowCount: 1 }) // insert workflow
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // insert subscription
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const cw = AGENT_TOOLS.find((t) => t.definition.name === 'create_workflow')!;

    const out = await cw.handler(
      {
        name: 'Vorgangs-Protokoll',
        triggerEvent: 'action:completed',
        filterAppId: 5,
        steps: [
          {
            type: 'upsert_record',
            targetAppId: 9,
            collection: 'protokoll',
            data: { quell_app: '${vars.appId}' },
          },
        ],
      },
      { appId: null, username: 'admin' }
    );

    expect(out).toContain('"workflowId":12');
    // Only records — the event workflow is created turned on (ADR 0448).
    expect(out).toContain('"isActive":true');
    expect(String(queryMock.mock.calls[3]![0])).toMatch(/INSERT INTO\s+app\.workflow\b/);
    // event trigger → a subscription row with the pattern + the app filter is written.
    expect(String(queryMock.mock.calls[4]![0])).toMatch(/INSERT INTO\s+app\.workflow_subscription/);
    const subParams = queryMock.mock.calls[4]![1] as unknown[];
    expect(subParams[1]).toBe('action:completed');
    expect(subParams[2]).toBe(JSON.stringify({ appId: 5 }));
  });

  it('create_workflow expands an approval step with then/else into approved/rejected branches', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 20 }], rowCount: 1 }) // insert workflow (manual, no subscription)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const cw = AGENT_TOOLS.find((t) => t.definition.name === 'create_workflow')!;

    await cw.handler(
      {
        name: 'Genehmigung-Wait',
        steps: [
          {
            type: 'approval',
            message: 'Bitte genehmigen',
            then: [
              {
                type: 'upsert_record',
                targetAppId: 3,
                collection: 'antraege',
                recordKey: '${vars.recordKey}',
                data: { status: 'genehmigt' },
              },
            ],
            else: [
              {
                type: 'upsert_record',
                targetAppId: 3,
                collection: 'antraege',
                recordKey: '${vars.recordKey}',
                data: { status: 'abgelehnt' },
              },
            ],
          },
        ],
      },
      { appId: null, username: 'admin' }
    );

    const config = JSON.parse((queryMock.mock.calls[0]![1] as unknown[])[4] as string) as {
      nodes: Array<{ type: string }>;
      edges: Array<{ sourceHandle: string }>;
    };
    expect(config.nodes.map((n) => n.type).sort()).toEqual([
      'approval',
      'start',
      'upsert_record',
      'upsert_record',
    ]);
    // The approval fans out via the 'approved'/'rejected' handles the human decision resumes onto.
    const handles = config.edges.map((e) => e.sourceHandle);
    expect(handles).toContain('approved');
    expect(handles).toContain('rejected');
  });

  it('suggest_ai_replacements advises ai_* steps for an action (app-scoped, read-only)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ config: { nodes: [{ id: 'n1', type: 'condition' }], edges: [] } }],
      rowCount: 1,
    });
    const sa = AGENT_TOOLS.find((t) => t.definition.name === 'suggest_ai_replacements')!;

    const out = await sa.handler({ actionId: 5 }, { appId: 1, username: 'admin' });

    expect(out).toContain('ai_condition');
    // App-scoped query: actionId + ctx.appId are bound parameters.
    expect(queryMock.mock.calls[0]![1]).toEqual([5, 1]);
  });

  it('query_database rejects non-SELECT statements before touching the DB', async () => {
    const qd = AGENT_TOOLS.find((t) => t.definition.name === 'query_database')!;
    await expect(
      qd.handler({ sql: 'DELETE FROM app.application' }, { appId: 1, username: 'a' })
    ).rejects.toThrow();
    expect(queryMock).not.toHaveBeenCalled();
    expect(queryReadOnlyMock).not.toHaveBeenCalled();
  });

  it('query_database runs through the READ ONLY transaction helper (CTE-write hard boundary)', async () => {
    queryReadOnlyMock.mockResolvedValueOnce({ rows: [{ n: 1 }], rowCount: 1 });
    const qd = AGENT_TOOLS.find((t) => t.definition.name === 'query_database')!;

    const out = await qd.handler({ sql: 'SELECT 1 AS n' }, { appId: 1, username: 'a' });

    expect(queryReadOnlyMock).toHaveBeenCalledWith('SELECT 1 AS n', [], 5000, expect.anything());
    expect(queryMock).not.toHaveBeenCalled(); // never the plain (writable) pool.query
    expect(out).toContain('"n":1');
  });

  it('create_page performs a parameterized insert and audit-logs it', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 99 }], rowCount: 1 }) // INSERT page
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit insert
    const cp = AGENT_TOOLS.find((t) => t.definition.name === 'create_page')!;

    const out = await cp.handler({ slug: 'new', title: 'New' }, { appId: 1, username: 'admin' });

    expect(out).toContain('"pageId":99');
    const insert = queryMock.mock.calls[0]!;
    expect(insert[0]).toContain('INSERT INTO app.application_page');
    expect(insert[1]).toEqual([1, 'new', JSON.stringify({ title: 'New' })]);
  });

  it('define_collection upserts the schema parameterized and reports it as new', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;

    const out = await dc.handler(
      {
        collection: 'besucher',
        fields: [
          { name: 'name', type: 'text', required: true },
          { name: 'status', type: 'select', options: ['offen', 'da'] },
        ],
        keyField: 'name',
      },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"saved":true');
    expect(out).toContain('"replacedExisting":false');
    // Saved in the DDL service, in the same transaction as the table (ADR 0212).
    const upsert = ddlQueryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.application_record_schema')
    )!;
    expect(
      ddlQueryMock.mock.calls.some((c) => String(c[0]).includes('collection_create_table'))
    ).toBe(true);
    expect(upsert[1]![0]).toBe(1); // appId
    expect(upsert[1]![1]).toBe('besucher');
    expect(upsert[1]![3]).toBe('name'); // keyField
  });

  it('define_collection nennt, was ein Anfang der Statuskette abweist (FR5, ADR 0407)', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
    const fields = [{ name: 'status', type: 'select', options: ['entwurf', 'versandt'] }];

    const mitAnfang = JSON.parse(
      await dc.handler(
        {
          collection: 'plan',
          fields,
          transitions: { status: { '': ['entwurf'], entwurf: ['versandt'] } },
        },
        { appId: 1, username: 'admin' }
      )
    ) as { warnings?: string[] };
    expect(mitAnfang.warnings).toHaveLength(1);
    expect(mitAnfang.warnings![0]).toContain('"versandt" is refused');
    expect(mitAnfang.warnings![0]).toContain('without the "" key');

    // Free start: nothing to say.
    const ohneAnfang = JSON.parse(
      await dc.handler(
        { collection: 'plan', fields, transitions: { status: { entwurf: ['versandt'] } } },
        { appId: 1, username: 'admin' }
      )
    ) as { warnings?: string[] };
    expect(ohneAnfang.warnings).toBeUndefined();
  });

  it('define_collection rät bei Beginn/Ende zur Regel gegen Überschneidung (Physio PH5, ADR 0412)', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
    const fields = [
      { name: 'therapeut', type: 'text' },
      { name: 'beginn', type: 'datetime' },
      { name: 'ende', type: 'datetime' },
    ];
    const ohne = JSON.parse(
      await dc.handler({ collection: 'termine', fields }, { appId: 1, username: 'admin' })
    ) as { hints?: string[] };
    expect(ohne.hints?.[0]).toContain('"kind": "no_overlap"');
    expect(ohne.hints?.[0]).toContain('"start": "beginn", "end": "ende"');

    const mit = JSON.parse(
      await dc.handler(
        {
          collection: 'termine',
          fields,
          groupRules: [
            {
              name: 'frei',
              kind: 'no_overlap',
              groupBy: ['therapeut'],
              start: 'beginn',
              end: 'ende',
              message: 'Schon belegt.',
            },
          ],
        },
        { appId: 1, username: 'admin' }
      )
    ) as { hints?: string[]; groupRules?: string[] };
    expect(mit.hints).toBeUndefined();
    expect(mit.groupRules).toEqual(['frei']);
    // The trigger arrives at the table with the rule as an argument.
    expect(
      ddlQueryMock.mock.calls.some((c) =>
        /CREATE TRIGGER .* EXECUTE FUNCTION app\.collection_zaehlregel\(/s.test(String(c[0]))
      )
    ).toBe(true);
  });

  it('define_collection reports replacing an existing schema (full replace, not merge)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ fields: [{ name: 'alt', type: 'text' }] }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;

    const out = await dc.handler(
      { collection: 'besucher', fields: [{ name: 'neu', type: 'text' }] },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"replacedExisting":true');
  });

  it('define_collection rejects a select field without options before touching the DB', async () => {
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;

    await expect(
      dc.handler(
        { collection: 'c', fields: [{ name: 'status', type: 'select' }] },
        { appId: 1, username: 'a' }
      )
    ).rejects.toThrow(/options/);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('define_collection rejects a keyField that is not a declared field', async () => {
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;

    await expect(
      dc.handler(
        { collection: 'c', fields: [{ name: 'titel', type: 'text' }], keyField: 'nummer' },
        { appId: 1, username: 'a' }
      )
    ).rejects.toThrow(/keyField/);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('define_collection rejects an unknown field key instead of dropping it (D2)', async () => {
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
    // That is how the assistant wrote it in run 317 — Zod discarded `references`, a text field was stored.
    await expect(
      dc.handler(
        {
          collection: 'auftraege',
          fields: [{ name: 'kunde', type: 'text', references: { collection: 'kunden' } }],
        },
        { appId: 1, username: 'a' }
      )
    ).rejects.toThrow(/unknown key\(s\) "references" \(did you mean "reference"\?\)/);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('define_collection rejects a reference target on a non-reference field (D2)', async () => {
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
    await expect(
      dc.handler(
        {
          collection: 'auftraege',
          fields: [{ name: 'kunde', type: 'text', reference: { collection: 'kunden' } }],
        },
        { appId: 1, username: 'a' }
      )
    ).rejects.toThrow(/only works with type "reference"/);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('define_collection names the reference type in its description (D2)', () => {
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
    expect(dc.definition.description).toMatch(/select\|reference/);
    expect(dc.definition.description).toContain('"reference": { "collection"');
  });

  it('infer_collection_schema proposes fields from existing records and writes nothing', async () => {
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve(
        /JOIN app\.application_record_schema/.test(sql)
          ? {
              rows: [{ db_schema: 'demo', collection: 'antraege', fields: [], key_field: null }],
              rowCount: 1,
            }
          : {
              rows: Array.from({ length: 8 }, (_, i) => ({ data: { Titel: `T${i}`, Betrag: i } })),
              rowCount: 8,
            }
      )
    );
    const inf = AGENT_TOOLS.find((t) => t.definition.name === 'infer_collection_schema')!;

    const out = await inf.handler(
      { source: 'collection', collection: 'antraege' },
      { appId: 1, username: 'admin' }
    );

    expect(out).toContain('"name":"titel"');
    expect(out).toContain('"type":"number"');
    // Read-only: resolve the table and read the sample — no INSERT/UPDATE, no audit write.
    expect(queryMock.mock.calls).toHaveLength(2);
    for (const [sql] of queryMock.mock.calls) expect(String(sql)).toMatch(/^\s*SELECT /);
    expect(String(queryMock.mock.calls[1]![0])).toMatch(
      /^\s*SELECT data FROM \(SELECT x\.record_key/
    );
    expect(ddlQueryMock).not.toHaveBeenCalled();
  });

  it('infer_collection_schema rejects an unknown source before touching the DB', async () => {
    const inf = AGENT_TOOLS.find((t) => t.definition.name === 'infer_collection_schema')!;

    await expect(inf.handler({ source: 'telepathy' }, { appId: 1, username: 'a' })).rejects.toThrow(
      /invalid inference request/
    );
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('define_collection rejects an unknown field type (same Zod gate as the admin endpoint)', async () => {
    const dc = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;

    await expect(
      dc.handler(
        { collection: 'c', fields: [{ name: 'betrag', type: 'currency' }] },
        { appId: 1, username: 'a' }
      )
    ).rejects.toThrow(/invalid schema/);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

// Diagnostic read tools (ADR 0083): pure wrappers over existing services — read-only, app-scoped
// where the data is app-bound, and with marked capping of large payloads.
describe('diagnosis read tools (ADR 0083)', () => {
  it('list_runs scopes action runs to the agent app and filters by status', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          name: 'Genehmigen',
          status: 'error',
          error: 'boom',
          started_by: 'admin',
          started_at: '2026-08-20T10:00:00Z',
          duration_ms: '120',
        },
      ],
      rowCount: 1,
    });
    const lr = AGENT_TOOLS.find((t) => t.definition.name === 'list_runs')!;

    const out = JSON.parse(
      await lr.handler({ kind: 'action', status: 'error' }, { appId: 7, username: 'admin' })
    ) as Array<{ runId: number; status: string; durationMs: number }>;

    expect(out[0]).toMatchObject({ runId: 42, status: 'error', durationMs: 120 });
    // App scope + status travel as bound parameters (no string building).
    expect(queryMock.mock.calls[0]![1]).toEqual([7, 'error', null, 20]);
    expect(String(queryMock.mock.calls[0]![0])).toContain('r.app_id = $1');
  });

  it('list_runs rejects an unknown kind before touching the DB', async () => {
    const lr = AGENT_TOOLS.find((t) => t.definition.name === 'list_runs')!;

    await expect(lr.handler({ kind: 'cron' }, { appId: 1, username: 'a' })).rejects.toThrow(
      /kind must be/
    );
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('get_run_detail returns the per-step protocol and caps large step outputs (marked)', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            app_id: 7,
            app_name: 'Demo',
            object_name: 'Genehmigen',
            status: 'error',
            started_by: 'admin',
            error: 'step 2 failed',
            started_at: '2026-08-20T10:00:00Z',
            finished_at: '2026-08-20T10:00:01Z',
            duration_ms: '1000',
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            step_index: 0,
            step_type: 'query',
            node_id: 'n1',
            status: 'success',
            error: null,
            output: { rows: 'x'.repeat(3000) },
            started_at: null,
            finished_at: null,
            duration_ms: null,
          },
        ],
        rowCount: 1,
      });
    const rd = AGENT_TOOLS.find((t) => t.definition.name === 'get_run_detail')!;

    const out = JSON.parse(
      await rd.handler({ kind: 'action', runId: 42 }, { appId: 7, username: 'admin' })
    ) as { status: string; steps: Array<{ stepType: string; output: { truncated?: boolean } }> };

    expect(out.status).toBe('error');
    expect(out.steps[0]!.stepType).toBe('query');
    // Large outputs are capped AND marked as capped (no silent truncation).
    expect(out.steps[0]!.output.truncated).toBe(true);
  });

  it('get_run_detail hides action runs of a foreign app (404, no cross-app leak)', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 42, app_id: 99, object_name: 'x', status: 'error' }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const rd = AGENT_TOOLS.find((t) => t.definition.name === 'get_run_detail')!;

    await expect(
      rd.handler({ kind: 'action', runId: 42 }, { appId: 7, username: 'admin' })
    ).rejects.toThrow(/Run not found/);
  });

  it('find_usages validates the kind and returns the usage list of this app', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const fu = AGENT_TOOLS.find((t) => t.definition.name === 'find_usages')!;

    const out = JSON.parse(
      await fu.handler({ kind: 'collection', key: 'besucher' }, { appId: 7, username: 'admin' })
    ) as unknown[];
    expect(Array.isArray(out)).toBe(true);

    await expect(
      fu.handler({ kind: 'page', key: 'x' }, { appId: 7, username: 'admin' })
    ).rejects.toThrow(/kind must be one of/);
  });

  it('search_help requires a real query and caps the hit list', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      category: 'element',
      type_key: `t${i}`,
      title: `T${i}`,
      snippet: '…',
    }));
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // user_preference
      .mockResolvedValueOnce({ rows, rowCount: rows.length });
    const sh = AGENT_TOOLS.find((t) => t.definition.name === 'search_help')!;

    const out = JSON.parse(
      await sh.handler({ query: 'tabelle' }, { appId: null, username: 'admin' })
    ) as unknown[];
    expect(out).toHaveLength(15);

    await expect(sh.handler({ query: 'x' }, { appId: null, username: 'admin' })).rejects.toThrow(
      /at least 2 characters/
    );
  });
});

// Diagnostic core (ADR 0084): reproduce instead of guess — dry_run_action must NEVER run for real,
// debug_resolve_page always collects debug, the operations/audit wrappers cap with a marker.
describe('diagnosis core tools (ADR 0084)', () => {
  it('dry_run_action always passes dryRun: true and returns the per-step protocol', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // applyAppVariables
      .mockResolvedValueOnce({
        rows: [{ id: 42, app_id: 7, object_name: 'A', status: 'error', error: 'boom' }],
        rowCount: 1,
      }) // getRunDetail: run
      .mockResolvedValueOnce({
        rows: [
          {
            step_index: 0,
            step_type: 'upsert_record',
            node_id: 'n1',
            status: 'error',
            error: 'missing field',
            output: null,
            started_at: null,
            finished_at: null,
            duration_ms: null,
          },
        ],
        rowCount: 1,
      }); // getRunDetail: steps
    runActionMock.mockResolvedValue({
      runId: 42,
      status: 'error',
      error: 'boom',
      vars: {},
      events: [],
      artifacts: [],
    });
    const dr = AGENT_TOOLS.find((t) => t.definition.name === 'dry_run_action')!;

    const out = JSON.parse(
      await dr.handler(
        { actionId: 5, params: { recordKey: 'r1' } },
        { appId: 7, username: 'admin' }
      )
    ) as { dryRun: boolean; status: string; steps: Array<{ stepType: string; error: string }> };

    expect(out).toMatchObject({ dryRun: true, runId: 42, status: 'error' });
    expect(out.steps[0]).toMatchObject({ stepType: 'upsert_record', error: 'missing field' });
    // THE tool's invariant: it never starts a real run — and the params travel into the context.
    const call = runActionMock.mock.calls[0]!;
    expect(call[0]).toBe(7);
    expect(call[1]).toBe(5);
    expect(call[2].dryRun).toBe(true);
    expect(call[2].context.params).toMatchObject({ recordKey: 'r1' });
  });

  it('debug_resolve_page resolves with collectDebug and returns per-element query debug', async () => {
    loadPageMock.mockResolvedValue({
      page: { id: 10, slug: 'home', meta: {} },
      debug: [
        {
          elementId: 3,
          elementType: 'table',
          text: 'SELECT * FROM x WHERE k = $1',
          values: ['42'],
          durationMs: 4,
          rowCount: 0,
          error: 'relation "x" does not exist',
        },
      ],
    });
    const dp = AGENT_TOOLS.find((t) => t.definition.name === 'debug_resolve_page')!;

    const out = JSON.parse(
      await dp.handler({ slug: 'home', params: { kunde: '42' } }, { appId: 7, username: 'admin' })
    ) as { pageId: number; elements: Array<{ elementType: string; error: string }> };

    expect(out.pageId).toBe(10);
    expect(out.elements[0]).toMatchObject({
      elementType: 'table',
      error: 'relation "x" does not exist',
    });
    // Wrapper invariant: admin view + collectDebug, and the page params are in the context.
    const call = loadPageMock.mock.calls[0]!;
    expect(call[0]).toBe(7);
    expect(call[1]).toBe('home');
    expect(call[2].params).toMatchObject({ kunde: '42' });
    expect(call[3]).toBe(true);
    expect(call[4]).toBe(true);
  });

  it('check_app runs the holistic validation on demand', async () => {
    validateBuiltAppMock.mockResolvedValue([
      { kind: 'empty_page', page: 'leer', message: 'Seite "leer" hat keine Elemente.' },
    ]);
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!;

    const out = JSON.parse(await ca.handler({}, { appId: 7, username: 'admin' })) as {
      structure: Array<{ kind: string }>;
      totalProblems: number;
    };
    expect(out.structure[0]!.kind).toBe('empty_page');
    expect(out.totalProblems).toBe(0);
    expect(validateBuiltAppMock).toHaveBeenCalledWith(7);
  });

  it('get_audit binds the app scope + filters and caps before/after (marked)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          username: 'admin',
          action: 'update',
          object_type: 'application_page_element',
          object_id: 3,
          before: { config: 'x'.repeat(900) },
          after: { config: 'y' },
          created_at: '2026-08-20T10:00:00Z',
        },
      ],
      rowCount: 1,
    });
    const ga = AGENT_TOOLS.find((t) => t.definition.name === 'get_audit')!;

    const out = JSON.parse(
      await ga.handler(
        { objectType: 'application_page_element', objectId: 3 },
        { appId: 7, username: 'admin' }
      )
    ) as Array<{ before: { truncated?: boolean }; after: unknown }>;

    // `object_id` is text — the id travels as a string, the comparison as `text` (D15).
    expect(queryMock.mock.calls[0]![1]).toEqual([7, 'application_page_element', '3', null, 20]);
    expect(queryMock.mock.calls[0]![0]).toContain('$3::text IS NULL OR object_id = $3');
    expect(out[0]!.before.truncated).toBe(true);
    expect(out[0]!.after).toEqual({ config: 'y' });
  });

  it('get_audit sagt, wer es war — Person, ein Assistenten-Lauf oder dieser Lauf (Demo-Befund L13)', async () => {
    // The assistant had changed the theme itself and then blamed it on “Benutzer admin” (user admin).
    const zeile = (run_id: number | null) => ({
      id: 1,
      username: 'admin',
      action: 'update',
      object_type: 'application',
      object_id: 'laden',
      before: null,
      after: null,
      created_at: '2026-11-03T10:00:00Z',
      run_id,
    });
    queryMock.mockResolvedValueOnce({ rows: [zeile(null), zeile(890), zeile(891)], rowCount: 3 });
    const ga = AGENT_TOOLS.find((t) => t.definition.name === 'get_audit')!;
    const out = JSON.parse(
      await ga.handler({}, { appId: 458, username: 'admin', runId: 891 })
    ) as Array<{ by: string }>;
    expect(out.map((r) => r.by)).toEqual(['person', 'assistant run #890', 'YOU (this run)']);
    expect(String(queryMock.mock.calls[0]![0])).toContain('run_id');
  });

  it('list_events scopes to the app and filters by event name', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          name: 'action:failed',
          app_id: 7,
          payload: { runId: 42 },
          created_at: '2026-08-20T10:00:00Z',
        },
      ],
      rowCount: 1,
    });
    const le = AGENT_TOOLS.find((t) => t.definition.name === 'list_events')!;

    const out = JSON.parse(
      await le.handler({ name: 'action:failed' }, { appId: 7, username: 'admin' })
    ) as Array<{ name: string; payload: { runId: number } }>;

    expect(queryMock.mock.calls[0]![1]).toEqual([7, 'action:failed', 20]);
    expect(out[0]!.payload.runId).toBe(42);
  });

  it('get_ops_status passes the instance health through', async () => {
    getOpsStatusMock.mockResolvedValue({ dbSizeBytes: 123, auditWriteFailures: 0 });
    const os = AGENT_TOOLS.find((t) => t.definition.name === 'get_ops_status')!;

    const out = JSON.parse(await os.handler({}, { appId: null, username: 'admin' })) as {
      dbSizeBytes: number;
    };
    expect(out.dbSizeBytes).toBe(123);
  });
});

// Maintenance parity (ADR 0085): change existing things, clean up (E1: deleting with checkpoint +
// confirmation), interaction logic visible/writable, generate deterministically.
describe('maintenance tools (ADR 0085)', () => {
  it('update_action validates a replacement graph through the same gate as create_action', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ name: 'A', description: null, config: { nodes: [], edges: [] }, is_active: true }],
      rowCount: 1,
    });
    const ua = AGENT_TOOLS.find((t) => t.definition.name === 'update_action')!;

    await expect(
      ua.handler({ actionId: 5, steps: [{ type: 'no_such_step' }] }, { appId: 7, username: 'a' })
    ).rejects.toThrow(/Unknown step type "no_such_step"/);
    // Only the read SELECT ran — no UPDATE with an invalid graph.
    expect(queryMock.mock.calls).toHaveLength(1);
  });

  it('update_action replaces the graph and audits the change', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ name: 'A', description: null, config: { nodes: [], edges: [] }, is_active: true }],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const ua = AGENT_TOOLS.find((t) => t.definition.name === 'update_action')!;

    const out = JSON.parse(
      await ua.handler(
        {
          actionId: 5,
          steps: [{ type: 'notify', level: 'info', title: 'Hallo', body: 'Welt' }],
        },
        { appId: 7, username: 'a' }
      )
    ) as { updated: boolean; stepsReplaced: boolean };

    expect(out).toMatchObject({ updated: true, stepsReplaced: true });
    // Beforehand the automation boundary (ADR 0448) asks whether the action runs without a human.
    const upd = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_action')
    )!;
    expect(String(upd[0])).toContain('UPDATE app.application_action');
    const cfg = JSON.parse(upd[1]![2] as string) as { nodes: Array<{ type: string }> };
    expect(cfg.nodes.map((n) => n.type)).toEqual(['start', 'notify']);
  });

  it('update_action corrects a path that skips the envelope of a request (Seite „Bücher")', async () => {
    // The tool description taught “the parsed response is stored in ${vars.resp}” — the agent
    // wrote `${vars.lookup.totalItems}`, the condition was silently wrong, the search never found anything.
    queryMock
      .mockResolvedValueOnce({
        rows: [{ name: 'A', description: null, config: { nodes: [], edges: [] }, is_active: true }],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const ua = AGENT_TOOLS.find((t) => t.definition.name === 'update_action')!;

    const out = JSON.parse(
      await ua.handler(
        {
          actionId: 5,
          steps: [
            {
              type: 'http_request',
              method: 'GET',
              url: '/volumes?q=isbn:${params.isbn}',
              resultKey: 'lookup',
            },
            {
              type: 'condition',
              left: '${vars.lookup.totalItems}',
              operator: '>',
              right: '0',
              then: [
                {
                  type: 'set_variable',
                  key: 'titel',
                  value: '${vars.lookup.items.0.volumeInfo.title}',
                },
              ],
            },
          ],
        },
        { appId: 7, username: 'a' }
      )
    ) as { pathsCorrected?: string[]; note?: string };

    expect(out.pathsCorrected).toEqual([
      'n1: vars.lookup.totalItems → vars.lookup.body.totalItems',
      'n2: vars.lookup.items → vars.lookup.body.items',
    ]);
    expect(out.note).toMatch(/ENVELOPE/);
    const upd = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_action')
    )!;
    const cfg = JSON.parse(upd[1]![2] as string) as {
      nodes: Array<Record<string, unknown>>;
    };
    expect(cfg.nodes.find((n) => n['type'] === 'condition')?.['left']).toBe(
      '${vars.lookup.body.totalItems}'
    );
  });

  it('update_workflow can deactivate without touching the graph', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ name: 'W', config: { nodes: [], edges: [] }, is_active: true }],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const uw = AGENT_TOOLS.find((t) => t.definition.name === 'update_workflow')!;

    const out = JSON.parse(
      await uw.handler({ workflowId: 3, isActive: false }, { appId: null, username: 'a' })
    ) as { updated: boolean; stepsReplaced: boolean };

    expect(out).toMatchObject({ updated: true, stepsReplaced: false });
    const upd = queryMock.mock.calls[1]!;
    expect(String(upd[0])).toContain('UPDATE app.workflow');
    expect(upd[1]![2]).toBe(false); // is_active
    expect(upd[1]![1]).toBe(JSON.stringify({ nodes: [], edges: [] })); // Graph unangetastet
  });

  it('delete_action only deactivates (platform delete semantics), app-scoped', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ name: 'Alt' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 5, name: 'Alt' }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const da = AGENT_TOOLS.find((t) => t.definition.name === 'delete_action')!;

    const out = JSON.parse(await da.handler({ actionId: 5 }, bestaetigt('delete_action', '5'))) as {
      deactivated: boolean;
    };

    expect(out.deactivated).toBe(true);
    expect(queryMock.mock.calls[0]![1]).toEqual([5, 7]);
    expect(String(queryMock.mock.calls[1]![0])).toContain('SET is_active = false');
    expect(queryMock.mock.calls[1]![1]).toEqual([5, 7]);
  });

  it('delete_element cleans the layouts and names now-broken references', async () => {
    queryMock.mockImplementation((sql: unknown) => {
      const s = String(sql);
      if (s.includes('WHERE e.id = ANY')) {
        return Promise.resolve({
          rows: [{ id: 4, page_id: 10, element_type: 'kpi', ref_name: 'umsatz' }],
          rowCount: 1,
        });
      }
      if (s.includes('application_page_layout') && s.trimStart().startsWith('SELECT')) {
        return Promise.resolve({
          rows: [{ id: 1, layout: { version: 3, items: [{ elementId: 4 }, { elementId: 9 }] } }],
          rowCount: 1,
        });
      }
      if (s.includes('LIKE ANY') && s.includes('app.application_action')) {
        return Promise.resolve({ rows: [{ id: 12, name: 'Zeigt Umsatz' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    // Deleting and cleaning up the layouts run in one transaction (BA21).
    (mockedPool.connect as ReturnType<typeof vi.fn>).mockResolvedValue({
      query: queryMock,
      release: vi.fn(),
    });
    const de = AGENT_TOOLS.find((t) => t.definition.name === 'delete_element')!;

    const out = JSON.parse(
      await de.handler({ elementId: 4 }, bestaetigt('delete_element', '4'))
    ) as {
      deleted: boolean;
      warning?: string;
      usages?: unknown[];
    };

    expect(out.deleted).toBe(true);
    // Layout cleaned up around the deleted element (no hole in the stored layout).
    const layoutUpdate = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_page_layout')
    )!;
    expect(layoutUpdate[1]![0]).toBe(JSON.stringify({ version: 3, items: [{ elementId: 9 }] }));
    // Remaining references to the old ref are named, not concealed.
    expect(out.warning).toMatch(/broken/);
    expect(out.usages).toHaveLength(1);
  });

  it('delete_page deletes only with the human confirmation, then audits BEFORE deleting', async () => {
    const dp = AGENT_TOOLS.find((t) => t.definition.name === 'delete_page')!;

    // Without the human's consent: nothing deleted, nothing logged (ADR 0169).
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 3, slug: 'alt', title: 'Alt' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ parent_id: 3, count: '2' }], rowCount: 1 });
    const warte = JSON.parse(
      await dp.handler({ pageId: 3, confirm: true }, { appId: 7, username: 'a' })
    ) as { executed: boolean };
    expect(warte.executed).toBe(false);
    expect(queryMock.mock.calls.map((c) => String(c[0])).join('\n')).not.toMatch(
      /DELETE|audit_log/
    );
    queryMock.mockReset();

    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 3, slug: 'alt', title: 'Alt' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ parent_id: 3, count: '2' }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const out = JSON.parse(await dp.handler({ pageId: 3 }, bestaetigt('delete_page', '3'))) as {
      deleted: boolean;
      subpagesDeleted: number;
    };

    expect(out).toMatchObject({ deleted: true, slug: 'alt', subpagesDeleted: 2 });
    // Audit BEFORE deleting — afterwards the app_id row would no longer exist (like the admin endpoint).
    const calls = queryMock.mock.calls.map((c) => String(c[0]));
    const auditIdx = calls.findIndex((c) => c.includes('audit_log'));
    const deleteIdx = calls.findIndex((c) => c.includes('DELETE FROM app.application_page'));
    expect(auditIdx).toBeGreaterThan(-1);
    expect(deleteIdx).toBeGreaterThan(auditIdx);
  });

  it('set_ui_rules rejects malformed rules before the DB and full-replaces in a transaction', async () => {
    const su = AGENT_TOOLS.find((t) => t.definition.name === 'set_ui_rules')!;

    await expect(
      su.handler({ pageId: 3, rules: [{ name: '' }] }, { appId: 7, username: 'a' })
    ).rejects.toThrow(/malformed/);
    expect(queryMock).not.toHaveBeenCalled();

    const clientQuery = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    (mockedPool.connect as ReturnType<typeof vi.fn>).mockResolvedValue({
      query: clientQuery,
      release: vi.fn(),
    });
    queryMock.mockResolvedValue({ rows: [{ id: 3, count: '1' }], rowCount: 1 });

    const rule = {
      name: 'Detail zeigen',
      trigger: { type: 'value_change', sourceRef: 'tabelle' },
      conditions: [{ sourceRef: 'tabelle', operator: 'not_empty', value: null }],
      actions: [{ type: 'show', targetRef: 'detail' }],
    };
    const out = JSON.parse(
      await su.handler({ pageId: 3, rules: [rule] }, { appId: 7, username: 'a' })
    ) as { saved: number };

    expect(out.saved).toBe(1);
    const clientCalls = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(clientCalls.some((c) => c.includes('DELETE FROM app.application_page_ui_rule'))).toBe(
      true
    );
    const insert = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.application_page_ui_rule')
    )!;
    expect(insert[1]).toEqual([7, 3, JSON.stringify(rule), 0]);
  });

  it('update_page writes and removes the end-user page help', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ slug: 'home', meta: { title: 'Home', help: 'alt' } }],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const up = AGENT_TOOLS.find((t) => t.definition.name === 'update_page')!;

    await up.handler(
      { pageId: 3, help: 'Diese Seite zeigt **offene Anträge**.' },
      {
        appId: 7,
        username: 'a',
      }
    );
    const meta = JSON.parse(queryMock.mock.calls[1]![1]![0] as string) as { help?: string };
    expect(meta.help).toBe('Diese Seite zeigt **offene Anträge**.');

    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce({
        rows: [{ slug: 'home', meta: { title: 'Home', help: 'alt' } }],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 0 });
    await up.handler({ pageId: 3, help: '' }, { appId: 7, username: 'a' });
    const cleared = JSON.parse(queryMock.mock.calls[1]![1]![0] as string) as { help?: string };
    expect('help' in cleared).toBe(false);
  });

  it('update_element warns with the usage list when a ref rename breaks references', async () => {
    queryMock.mockImplementation((sql: unknown) => {
      const s = String(sql);
      if (s.includes('SELECT config, data_source, ref_name')) {
        return Promise.resolve({
          rows: [{ config: {}, data_source: null, ref_name: 'alt', page_id: 10 }],
          rowCount: 1,
        });
      }
      if (s.includes('LIKE ANY') && s.includes('app.application_action')) {
        return Promise.resolve({ rows: [{ id: 2, name: 'Nutzt alt' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const ue = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;

    const out = JSON.parse(
      await ue.handler({ elementId: 4, refName: 'neu' }, { appId: 7, username: 'a' })
    ) as { updated: boolean; warning?: string; usages?: unknown[] };

    expect(out.updated).toBe(true);
    expect(out.warning).toMatch(/"alt"/);
    expect(out.usages).toHaveLength(1);
  });

  it('generate_crud_page delegates to the shared generator (route and tool share it)', async () => {
    proposeCrudPageMock.mockResolvedValue({
      title: 'Kunden',
      slug: 'kunden-2',
      existing: [{ id: 3, slug: 'kunden', title: 'Kunden' }],
    });
    generateCrudPageMock.mockResolvedValue({ pageId: 77, slug: 'kunden-2', form: 'dialog' });
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const gc = AGENT_TOOLS.find((t) => t.definition.name === 'generate_crud_page')!;

    const out = JSON.parse(
      await gc.handler({ collection: 'kunden', form: 'dialog' }, { appId: 7, username: 'a' })
    ) as { created: boolean; pageId: number; alsoShownOn: unknown[] };

    expect(generateCrudPageMock).toHaveBeenCalledWith(7, 'kunden', {
      form: 'dialog',
      sprache: 'de',
    });
    // The already existing list is named, not concealed.
    expect(out).toMatchObject({ created: true, pageId: 77, form: 'dialog' });
    expect(out.alsoShownOn).toHaveLength(1);

    await expect(gc.handler({ collection: '' }, { appId: 7, username: 'a' })).rejects.toThrow(
      /collection/
    );
    await expect(
      gc.handler({ collection: 'kunden', form: 'karten' }, { appId: 7, username: 'a' })
    ).rejects.toThrow(/form/);
    await expect(
      gc.handler({ collection: 'kunden', slug: 'Mit Leerzeichen' }, { appId: 7, username: 'a' })
    ).rejects.toThrow(/slug/);
  });

  it('get_app_template returns the derived preview, and one page as a concrete reference', async () => {
    const bundleRow = {
      bundle: {
        morfiraExport: 1,
        application: {
          slug: 'vorlage',
          name: 'Vorlage',
          meta: { theme: { preset: 'clear-teal' } },
        },
        pages: [
          {
            slug: 'uebersicht',
            meta: { title: 'Übersicht' },
            elements: [{ element_type: 'table', ref_name: 'liste', config: {}, data_source: null }],
          },
        ],
      },
    };
    queryMock.mockResolvedValue({
      rows: [{ name: 'Vorlage', description: null, category: 'demo', ...bundleRow }],
      rowCount: 1,
    });
    const gt = AGENT_TOOLS.find((t) => t.definition.name === 'get_app_template')!;

    const preview = JSON.parse(
      await gt.handler({ templateId: 4 }, { appId: null, username: 'a' })
    ) as { name: string; theme: { preset?: string }; preview: { pages?: unknown[] } };
    expect(preview.name).toBe('Vorlage');
    expect(preview.theme).toMatchObject({ preset: 'clear-teal' });

    const page = JSON.parse(
      await gt.handler({ templateId: 4, pageSlug: 'uebersicht' }, { appId: null, username: 'a' })
    ) as { page: { elements: Array<{ type: string; ref: string | null }> } };
    expect(page.page.elements[0]).toMatchObject({ type: 'table', ref: 'liste' });

    await expect(
      gt.handler({ templateId: 4, pageSlug: 'fehlt' }, { appId: null, username: 'a' })
    ).rejects.toThrow(/no page/);
  });

  it('get_app_template shows the app as it would be created for this person (ADR 0640)', async () => {
    const template = {
      morfiraExport: 1,
      application: { slug: 'vorlage', name: 'Vorlage' },
      pages: [
        {
          slug: 'uebersicht',
          meta: { title: 'Übersicht' },
          elements: [
            {
              element_type: 'table',
              ref_name: 'liste',
              config: {},
              data_source: {
                type: 'record',
                collection: 'auftraege',
                filters: { status: 'Offen' },
              },
            },
          ],
        },
      ],
      translations: { from: 'de', to: { en: { Offen: 'Open' } } },
    };
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) =>
      String(sql).includes('app.user_preference')
        ? { rows: params?.[0] === 'anna' ? [{ locale: 'en' }] : [] }
        : { rows: [{ name: 'Vorlage', description: null, category: 'demo', bundle: template }] }
    );
    const gt = AGENT_TOOLS.find((t) => t.definition.name === 'get_app_template')!;
    const filterFor = async (username: string) =>
      (
        JSON.parse(
          await gt.handler({ templateId: 4, pageSlug: 'uebersicht' }, { appId: null, username })
        ) as { page: { elements: { dataSource: { filters: unknown } }[] } }
      ).page.elements[0]!.dataSource.filters;
    expect(await filterFor('anna')).toEqual({ status: 'Open' });
    expect(await filterFor('ben')).toEqual({ status: 'Offen' });
  });

  it('scaffold_from_template validates the bundle and creates a NEW app via importApp', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          bundle: {
            morfiraExport: 1,
            application: { slug: 'vorlage', name: 'Vorlage' },
            pages: [],
          },
        },
      ],
      rowCount: 1,
    });
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    importAppMock.mockResolvedValue({ appId: 99, slug: 'vorlage-2' });
    const sc = AGENT_TOOLS.find((t) => t.definition.name === 'scaffold_from_template')!;

    const out = JSON.parse(
      await sc.handler({ templateId: 4, slug: 'meine-app' }, { appId: 7, username: 'a' })
    ) as { created: boolean; appId: number };

    expect(out).toMatchObject({ created: true, appId: 99, slug: 'vorlage-2' });
    expect(importAppMock).toHaveBeenCalledWith(
      expect.objectContaining({ morfiraExport: 1 }),
      expect.objectContaining({ slug: 'meine-app', username: 'a' })
    );
  });
});

// B8 + spikes V3/V4 (ADR 0087): variables/reports through the same gates as the admin UI,
// check_app with the shared panel linters, ref rename carries page-locally along.
describe('variables, reports, shared linters, rename propagation (ADR 0087)', () => {
  it('update_element rename REWRITES page-local references and rules in one transaction', async () => {
    const clientQuery = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    (mockedPool.connect as ReturnType<typeof vi.fn>).mockResolvedValue({
      query: clientQuery,
      release: vi.fn(),
    });
    queryMock.mockImplementation((sql: unknown) => {
      const q = String(sql);
      if (q.includes('SELECT config, data_source, ref_name')) {
        return Promise.resolve({
          rows: [{ config: {}, data_source: null, ref_name: 'alt', page_id: 10 }],
          rowCount: 1,
        });
      }
      if (q.includes('WHERE page_id = $1 AND id <> $2')) {
        return Promise.resolve({
          rows: [
            {
              id: 9,
              config: { content: 'Wert: ${page.elements.alt.value}' },
              data_source: null,
            },
          ],
          rowCount: 1,
        });
      }
      if (q.includes('FROM app.application_page_ui_rule WHERE page_id = $1')) {
        return Promise.resolve({
          rows: [
            {
              id: 3,
              rule: {
                name: 'R',
                trigger: { type: 'value_change', sourceRef: 'alt' },
                conditions: [],
                actions: [{ type: 'show', targetRef: 'detail' }],
              },
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const ue = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;

    const out = JSON.parse(
      await ue.handler({ elementId: 4, refName: 'neu' }, { appId: 7, username: 'a' })
    ) as {
      refRename: {
        rewrittenElements: number;
        rewrittenTokens: number;
        rewrittenRuleTokens: number;
      };
      warning?: string;
    };

    expect(out.refRename).toMatchObject({
      rewrittenElements: 1,
      rewrittenTokens: 1,
      rewrittenRuleTokens: 1,
    });
    // Element patch AND rule update ran in the transaction — with the NEW name.
    const patch = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_page_element')
    )!;
    expect(String(patch[1]![0])).toContain('${page.elements.neu.value}');
    const rule = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_page_ui_rule')
    )!;
    expect(String(rule[1]![0])).toContain('"sourceRef":"neu"');
    // No app-wide hits mocked → no warning.
    expect(out.warning).toBeUndefined();
  });

  it('check_app runs the SAME linters as the problems panel (dead refs, broken graphs)', async () => {
    validateBuiltAppMock.mockResolvedValue([]);
    queryMock.mockImplementation((sql: unknown) => {
      const q = String(sql);
      if (q.includes('FROM app.application_page WHERE app_id')) {
        return Promise.resolve({ rows: [{ id: 10, slug: 'home' }], rowCount: 1 });
      }
      if (q.includes('FROM app.application_page_element WHERE app_id')) {
        return Promise.resolve({
          rows: [
            {
              id: 1,
              page_id: 10,
              element_type: 'text',
              ref_name: 'kopf',
              config: { content: 'X: ${page.elements.gibtsnicht.value}' },
              data_source: null,
            },
          ],
          rowCount: 1,
        });
      }
      if (q.includes('FROM app.application_action WHERE app_id')) {
        return Promise.resolve({
          rows: [
            {
              id: 5,
              name: 'Kaputt',
              config: {
                nodes: [{ id: 'start', type: 'start' }],
                edges: [{ source: 'start', target: 'fehlt' }],
              },
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!;

    const out = JSON.parse(await ca.handler({}, { appId: 7, username: 'a' })) as {
      pages: Array<{ slug: string; problems: Array<{ messageKey: string }> }>;
      actions: Array<{ name: string; problems: Array<{ messageKey: string }> }>;
      totalProblems: number;
    };

    expect(out.pages[0]!.problems.map((p) => p.messageKey)).toContain('problems.deadRef');
    expect(out.actions[0]!.problems.map((p) => p.messageKey)).toContain('problems.edgeMissingNode');
    expect(out.totalProblems).toBeGreaterThanOrEqual(2);
  });

  it('check_app meldet Kalender ohne Wirkung — eine UI-Regel zählt als Empfänger (ADR 0308)', async () => {
    validateBuiltAppMock.mockResolvedValue([]);
    let regeln: unknown[] = [];
    queryMock.mockImplementation((sql: unknown) => {
      const q = String(sql);
      if (q.includes('FROM app.application_page WHERE app_id')) {
        return Promise.resolve({ rows: [{ id: 10, slug: 'plan' }], rowCount: 1 });
      }
      if (q.includes('FROM app.application_page_element WHERE app_id')) {
        return Promise.resolve({
          rows: [
            {
              id: 1,
              page_id: 10,
              element_type: 'calendar',
              ref_name: 'plan',
              config: {
                view: 'resources',
                onItemClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
              },
              data_source: { type: 'record', collection: 'auftraege' },
            },
            {
              id: 2,
              page_id: 10,
              element_type: 'record-form',
              ref_name: 'formular',
              config: { collection: 'ohne_schema' },
              data_source: null,
            },
          ],
          rowCount: 2,
        });
      }
      if (q.includes('FROM app.application_page_ui_rule')) {
        return Promise.resolve({ rows: regeln, rowCount: regeln.length });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!;
    const lies = async () =>
      (
        JSON.parse(await ca.handler({}, { appId: 7, username: 'a' })) as {
          pages: Array<{ problems: Array<{ messageKey: string }> }>;
        }
      ).pages[0]!.problems.map((p) => p.messageKey);

    const ohneRegel = await lies();
    expect(ohneRegel).toContain('problems.calendarResourcesWithoutColumn');
    expect(ohneRegel).toContain('problems.calendarClickWithoutReceiver');
    // Until ADR 0308 the write check without a schema was in the list twice.
    expect(ohneRegel.filter((k) => k === 'problems.collectionWithoutSchema')).toHaveLength(1);

    regeln = [{ page_id: 10, rule: { trigger: { type: 'custom', name: 'auftrag_oeffnen' } } }];
    expect(await lies()).not.toContain('problems.calendarClickWithoutReceiver');
  });

  it('check_app meldet eine E-Rechnung ohne Sichtteil und ohne Ablage — die Freigabe nur einmal (ADR 0322)', async () => {
    validateBuiltAppMock.mockResolvedValue([]);
    queryMock.mockImplementation((sql: unknown) => {
      const q = String(sql);
      if (q.includes('FROM app.application_action WHERE app_id')) {
        return Promise.resolve({
          rows: [
            {
              id: 5,
              name: 'Versenden',
              config: {
                nodes: [
                  { id: 'start', type: 'start' },
                  { id: 'q', type: 'query', query: 'SELECT 1', resultKey: 'r' },
                  {
                    id: 'e',
                    type: 'e_invoice',
                    sourceKey: 'r.0.bt',
                    format: 'zugferd',
                    pdf: { source: 'artifact' },
                  },
                  { id: 'm', type: 'send_email', to: 'a@b.de', subject: 'R', body: 'R' },
                ],
                edges: [
                  { source: 'start', target: 'q' },
                  { source: 'q', target: 'e' },
                  { source: 'e', target: 'm' },
                ],
              },
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!;

    const out = JSON.parse(await ca.handler({}, { appId: 7, username: 'a' })) as {
      actions: Array<{ problems: Array<{ messageKey: string }> }>;
    };
    const keys = out.actions[0]!.problems.map((p) => p.messageKey);

    expect(keys).toContain('problems.eInvoiceZugferdWithoutReport');
    expect(keys).toContain('problems.eInvoiceSentNotRetained');
    // Until ADR 0322 check_app appended the approval check a second time.
    expect(keys.filter((k) => k === 'problems.writeWithoutApproval')).toHaveLength(1);
  });

  it('set_variable goes through the same gate as the admin PUT (Zod set + snapshot in the TX)', async () => {
    const clientQuery = vi.fn().mockResolvedValue({ rows: [{ n: 1 }], rowCount: 1 });
    (mockedPool.connect as ReturnType<typeof vi.fn>).mockResolvedValue({
      query: clientQuery,
      release: vi.fn(),
    });
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const sv = AGENT_TOOLS.find((t) => t.definition.name === 'set_variable')!;

    // UPPER_SNAKE enforced — the endpoint's Zod gate rejects BEFORE any write.
    await expect(
      sv.handler({ key: 'klein', value: 'x' }, { appId: 7, username: 'a' })
    ).rejects.toThrow(/Invalid variable set/);
    expect(mockedPool.connect).not.toHaveBeenCalled();

    const out = JSON.parse(
      await sv.handler({ key: 'REPORT_TITLE', value: 'Q3' }, { appId: 7, username: 'a' })
    ) as { set: boolean; created: boolean };
    expect(out).toMatchObject({ set: true, created: true });
    const insert = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.application_variable')
    )!;
    expect(insert[1]).toEqual([7, 'REPORT_TITLE', 'Q3', null, 0, 'a']);
    // G4: the version snapshot runs in the same transaction.
    expect(
      clientQuery.mock.calls.some(
        (c) => String(c[0]).includes('INSERT INTO') && String(c[0]).includes('version')
      )
    ).toBe(true);
  });

  it('delete_variable 404s on a missing key before touching the set', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const dv = AGENT_TOOLS.find((t) => t.definition.name === 'delete_variable')!;

    await expect(dv.handler({ key: 'FEHLT' }, { appId: 7, username: 'a' })).rejects.toThrow(
      /not found/
    );
    expect(mockedPool.connect).not.toHaveBeenCalled();
  });

  it('create_report validates the config against the same schema gate as the admin endpoint', async () => {
    const cr = AGENT_TOOLS.find((t) => t.definition.name === 'create_report')!;

    await expect(
      cr.handler(
        { name: 'R', config: { blocks: [{ type: 'no_such_block' }] } },
        { appId: 7, username: 'a' }
      )
    ).rejects.toThrow(/Invalid report config/);
    expect(queryMock).not.toHaveBeenCalled();

    queryMock.mockResolvedValue({ rows: [{ id: 12 }], rowCount: 1 });
    const out = JSON.parse(
      await cr.handler({ name: 'R', config: {} }, { appId: 7, username: 'a' })
    ) as { created: boolean; reportId: number };
    expect(out).toMatchObject({ created: true, reportId: 12 });
  });

  it('update_report stays app-scoped (foreign report = 404)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const ur = AGENT_TOOLS.find((t) => t.definition.name === 'update_report')!;

    await expect(
      ur.handler({ reportId: 99, isActive: false }, { appId: 7, username: 'a' })
    ).rejects.toThrow(/not found/);
  });
});

/**
 * E6 — the assistant may create models, but not arm them.
 *
 * A model determines **what** is calculated — a bigger step than a page that only
 * shows. The decision was therefore: yes, with `is_active = false`. A human reads the
 * restrictions and releases it. This promise hangs on a single line in the tool;
 * without a guard its removal would go unnoticed.
 */
describe('create_solver_model (E6)', () => {
  it('forces the model inactive — even when asked for an active one', async () => {
    const werkzeug = AGENT_TOOLS.find((t) => t.definition.name === 'create_solver_model')!;
    queryMock.mockReset().mockResolvedValue({
      rows: [{ name: 'auswahl', structure_hash: 'h', is_active: false }],
      rowCount: 1,
    });

    await werkzeug.handler(
      {
        appId: 1,
        name: 'auswahl',
        label: 'Auswahl',
        isActive: true, // deliberately ignored
        structure: {
          parameters: [{ key: 'items', kind: 'rows', fields: { id: 'text', cost: 'number' } }],
          variables: [{ key: 'take', kind: 'binary', over: ['items'] }],
          constraints: [],
          objective: { direction: 'max', terms: [{ variable: 'take', weight: 'cost' }] },
        },
      },
      { username: 'agent', appId: 1 } as never
    );

    // The INSERT gets `false` at the `is_active` position — regardless of the caller's
    // wish. Checked specifically, not via `toContain`: a second boolean parameter would
    // otherwise make the test brittle or blind.
    const sql = String(queryMock.mock.calls[0]![0]);
    const params = queryMock.mock.calls[0]![1] as unknown[];
    const spalten = /\(([^)]*is_active[^)]*)\)/.exec(sql)?.[1] ?? '';
    const stelle = spalten
      .split(',')
      .map((c) => c.trim())
      .indexOf('is_active');
    expect(stelle, 'is_active nicht in der INSERT-Spaltenliste gefunden').toBeGreaterThanOrEqual(0);
    expect(params[stelle]).toBe(false);
  });

  it('rejects a structure with dangling references, naming the path', async () => {
    const werkzeug = AGENT_TOOLS.find((t) => t.definition.name === 'create_solver_model')!;
    queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });

    await expect(
      werkzeug.handler(
        {
          appId: 1,
          name: 'kaputt',
          label: 'Kaputt',
          structure: {
            parameters: [],
            variables: [{ key: 'take', kind: 'binary', over: ['gibt_es_nicht'] }],
            constraints: [],
            objective: { direction: 'max', terms: [{ variable: 'take' }] },
          },
        },
        { username: 'agent', appId: 1 } as never
      )
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(queryMock).not.toHaveBeenCalled();
  });
});

// Menu icon (ADR 0480): `check_app` reports menu pages without an icon in a
// mixed menu as a hint, `create_page` without an icon carries the hint in the result — no guessing.
describe('Menü-Icon in check_app und create_page (ADR 0480)', () => {
  /** Pages of the app as from `application_page` (active), everything else empty. */
  function seitenMock(
    seiten: Array<{ id: number; slug: string; meta: Record<string, unknown> | null }>
  ) {
    validateBuiltAppMock.mockResolvedValue([]);
    queryMock.mockImplementation((sql: unknown) =>
      Promise.resolve(
        String(sql).includes('FROM app.application_page WHERE app_id')
          ? { rows: seiten, rowCount: seiten.length }
          : { rows: [], rowCount: 0 }
      )
    );
  }
  type MenuOut = {
    menu?: Array<{
      page: string;
      pageId: number;
      severity: string;
      messageKey: string;
      messageParams: Record<string, unknown>;
    }>;
    menuNote?: string;
    totalProblems: number;
  };
  const checkApp = async (input: Record<string, unknown> = {}) =>
    JSON.parse(
      await AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!.handler(input, {
        appId: 7,
        username: 'a',
      })
    ) as MenuOut;

  it('check_app meldet eine Menü-Seite ohne Icon, wenn andere eines tragen — als Hinweis', async () => {
    seitenMock([
      { id: 1, slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
      { id: 2, slug: 'stundenzettel', meta: { title: 'Stundenzettel' } },
    ]);
    const out = await checkApp();
    expect(out.menu).toEqual([
      {
        page: 'stundenzettel',
        pageId: 2,
        severity: 'info',
        messageKey: 'problems.menuPageWithoutIcon',
        messageParams: { page: 'Stundenzettel', withIcon: 1, total: 2 },
      },
    ]);
    // The way to a valid name is included, and the hint does not drive the count.
    expect(out.menuNote).toContain('set_navigation');
    expect(out.menuNote).toContain('boxicons:');
    expect(out.totalProblems).toBe(0);
  });

  it('check_app meldet nichts, wenn jede Menü-Seite ein Icon trägt', async () => {
    seitenMock([
      { id: 1, slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
      { id: 2, slug: 'kunden', meta: { title: 'Kunden', icon: 'boxicons:bx-group' } },
    ]);
    const out = await checkApp();
    expect(out.menu).toBeUndefined();
    expect(out.menuNote).toBeUndefined();
  });

  it('check_app meldet keine Seite ohne Menüeintrag (Detail-/Dialogseite)', async () => {
    seitenMock([
      { id: 1, slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
      { id: 2, slug: 'angebot-pruefen', meta: { title: 'Angebot prüfen', showInMenu: false } },
    ]);
    expect((await checkApp()).menu).toBeUndefined();
  });

  it('check_app beschränkt die Hinweise auf die genannten Seiten', async () => {
    seitenMock([
      { id: 1, slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
      { id: 2, slug: 'a', meta: { title: 'A' } },
      { id: 3, slug: 'b', meta: { title: 'B' } },
    ]);
    const out = await checkApp({ pages: ['b'] });
    expect(out.menu?.map((h) => h.page)).toEqual(['b']);
    // The numbers apply to the whole menu, not to the excerpt.
    expect(out.menu?.[0]?.messageParams).toMatchObject({ withIcon: 1, total: 3 });
  });

  it('beide Hinweis-Schlüssel stehen deutsch und englisch, mit denselben Platzhaltern', () => {
    const locales = join(import.meta.dirname, '..', '..', '..', 'frontend', 'src', 'locales');
    const platzhalter = (t: string) => [...t.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
    for (const key of ['menuPageWithoutIcon', 'menuPageUnknownIcon']) {
      const texte = ['de', 'en'].map(
        (lang) =>
          (
            JSON.parse(readFileSync(join(locales, `${lang}.json`), 'utf8')) as {
              problems: Record<string, string>;
            }
          ).problems[key]
      );
      expect(texte.every((t) => typeof t === 'string' && t.length > 0)).toBe(true);
      expect(platzhalter(texte[0]!)).toEqual(platzhalter(texte[1]!));
    }
  });

  it('create_page ohne Icon trägt den Hinweis im Ergebnis — und setzt keines', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 99 }], rowCount: 1 }) // INSERT page
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // audit
    const cp = AGENT_TOOLS.find((t) => t.definition.name === 'create_page')!;
    const out = JSON.parse(
      await cp.handler({ slug: 'rechnungen', title: 'Rechnungen' }, { appId: 7, username: 'a' })
    ) as { menuIcon?: string };
    expect(out.menuIcon).toContain('set_navigation');
    expect(out.menuIcon).toContain('boxicons:');
    expect(queryMock.mock.calls[0]![1]).toEqual([
      7,
      'rechnungen',
      JSON.stringify({ title: 'Rechnungen' }),
    ]);
  });

  it('create_page mit Icon speichert es in meta.icon und trägt keinen Hinweis', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 99 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const cp = AGENT_TOOLS.find((t) => t.definition.name === 'create_page')!;
    const out = JSON.parse(
      await cp.handler(
        { slug: 'rechnungen', title: 'Rechnungen', icon: 'boxicons:bx-receipt' },
        { appId: 7, username: 'a' }
      )
    ) as { menuIcon?: string };
    expect(out.menuIcon).toBeUndefined();
    expect(queryMock.mock.calls[0]![1]).toEqual([
      7,
      'rechnungen',
      JSON.stringify({ title: 'Rechnungen', icon: 'boxicons:bx-receipt' }),
    ]);
  });

  it('create_page weist ein unbekanntes Icon mit Vorschlägen ab, bevor es schreibt', async () => {
    const cp = AGENT_TOOLS.find((t) => t.definition.name === 'create_page')!;
    await expect(
      cp.handler(
        { slug: 'rechnungen', title: 'Rechnungen', icon: 'boxicons:receipt' },
        { appId: 7, username: 'a' }
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('boxicons:bx-receipt'),
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  // ADR 0491: generate_crud_page takes the icon like create_page and reminds when it is missing.
  it('generate_crud_page ohne Icon trägt denselben Hinweis wie create_page — und rät keines', async () => {
    proposeCrudPageMock.mockResolvedValue({ title: 'Kunden', slug: 'kunden', existing: [] });
    generateCrudPageMock.mockResolvedValue({ pageId: 77, slug: 'kunden', form: 'dialog' });
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const gc = AGENT_TOOLS.find((t) => t.definition.name === 'generate_crud_page')!;
    const out = JSON.parse(
      await gc.handler({ collection: 'kunden', form: 'dialog' }, { appId: 7, username: 'a' })
    ) as { menuIcon?: string };
    expect(out.menuIcon).toContain('set_navigation');
    expect(generateCrudPageMock).toHaveBeenCalledWith(7, 'kunden', {
      form: 'dialog',
      sprache: 'de',
    });
  });

  it('generate_crud_page mit Icon reicht es an den Generator und trägt keinen Hinweis', async () => {
    proposeCrudPageMock.mockResolvedValue({ title: 'Kunden', slug: 'kunden', existing: [] });
    generateCrudPageMock.mockResolvedValue({ pageId: 77, slug: 'kunden', form: 'dialog' });
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const gc = AGENT_TOOLS.find((t) => t.definition.name === 'generate_crud_page')!;
    const out = JSON.parse(
      await gc.handler(
        { collection: 'kunden', form: 'dialog', icon: 'boxicons:bx-group' },
        { appId: 7, username: 'a' }
      )
    ) as { menuIcon?: string };
    expect(out.menuIcon).toBeUndefined();
    expect(generateCrudPageMock).toHaveBeenCalledWith(7, 'kunden', {
      form: 'dialog',
      icon: 'boxicons:bx-group',
      sprache: 'de',
    });
    // An unknown name is rejected before anything is created.
    generateCrudPageMock.mockClear();
    await expect(
      gc.handler({ collection: 'kunden', icon: 'boxicons:receipt' }, { appId: 7, username: 'a' })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(generateCrudPageMock).not.toHaveBeenCalled();
  });
});

// Surface linter (ADR 0486): `check_app` names per page hints on the
// surface under `surface` and selection fields with identifiers under `dataModel` — with `fix`, without driving the
// count. Generation and page title go into the design linter.
describe('Oberflächen-Hinweise in check_app (ADR 0486)', () => {
  type SurfaceOut = {
    pages: Array<{ slug: string; problems: Array<{ messageKey: string }> }>;
    surface?: {
      hints: number;
      rules: Array<{
        messageKey: string;
        count: number;
        guide: string;
        fix: string;
        at: Array<{ page: string; elementId?: number; messageParams: Record<string, unknown> }>;
        more?: string;
      }>;
    };
    dataModel?: Array<{ messageKey: string; messageParams: Record<string, unknown>; fix: string }>;
    surfaceNote?: string;
    totalProblems: number;
  };
  /** `customerKey`: “zweite” also shows the reference `kunde`; the value is the key field of `kunden`. */
  function appMock(generation?: number, customerKey?: string | null) {
    validateBuiltAppMock.mockResolvedValue([]);
    queryMock.mockImplementation((sql: unknown) => {
      const q = String(sql);
      const rows = (r: unknown[]) => Promise.resolve({ rows: r, rowCount: r.length });
      if (q.includes('FROM app.application_page WHERE app_id'))
        return rows([
          { id: 10, slug: 'auftraege', meta: { title: 'Aufträge' } },
          { id: 11, slug: 'kunden', meta: { title: 'Kunden' } },
        ]);
      if (q.includes('FROM app.application_page_element WHERE app_id'))
        return rows([
          {
            id: 1,
            page_id: 10,
            element_type: 'table',
            ref_name: 'liste',
            config: {
              columns: [{ field: 'status', title: 'Status' }, { field: 'titel' }],
              options: { rowActions: [{ type: 'run_action', builtin: 'record_delete' }] },
            },
            data_source: { type: 'record', collection: 'auftraege' },
          },
          {
            id: 2,
            page_id: 10,
            element_type: 'chart',
            ref_name: 'umsatz',
            config: { datasetColumns: [{ field: 'x', color: '#2563eb' }] },
            data_source: null,
          },
          {
            id: 3,
            page_id: 10,
            element_type: 'table',
            ref_name: 'zweite',
            config: {
              columns: [
                { field: 'titel' },
                ...(customerKey !== undefined ? [{ field: 'kunde', title: 'Kunde' }] : []),
              ],
              options: { emptyText: 'Leer.' },
            },
            data_source: { type: 'record', collection: 'auftraege' },
          },
          {
            id: 4,
            page_id: 11,
            element_type: 'table',
            ref_name: 'kunden',
            config: { columns: [{ field: 'name' }] },
            data_source: { type: 'record', collection: 'kunden' },
          },
        ]);
      if (q.includes('FROM app.application_page_layout WHERE app_id'))
        return rows([
          {
            page_id: 10,
            breakpoint: 'default',
            layout: {
              items: [
                { elementId: 1, x: 0, y: 0, w: 12, h: 6 },
                { elementId: 2, x: 0, y: 6, w: 12, h: 4 },
                { elementId: 3, x: 0, y: 10, w: 12, h: 4 },
              ],
            },
          },
        ]);
      if (q.includes('FROM app.application_record_schema WHERE app_id'))
        return rows([
          {
            collection: 'auftraege',
            fields: [
              { name: 'status', type: 'select', options: ['offen', 'in_arbeit'] },
              { name: 'titel', type: 'text' },
              {
                name: 'kunde',
                type: 'reference',
                reference: { collection: 'kunden', display: 'name' },
              },
            ],
            key_field: null,
          },
          ...(customerKey !== undefined
            ? [
                {
                  collection: 'kunden',
                  fields: [{ name: 'name', type: 'text' }],
                  // As Postgres returns it — only if the query asks for the column.
                  ...(q.includes('key_field') ? { key_field: customerKey } : {}),
                },
              ]
            : []),
        ]);
      if (q.includes('SELECT meta, db_schema FROM app.application WHERE id'))
        return rows([
          {
            meta: generation === undefined ? {} : { theme: { generation } },
            db_schema: 'app7',
          },
        ]);
      return rows([]);
    });
  }
  const checkApp = async (input: Record<string, unknown> = {}) =>
    JSON.parse(
      await AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!.handler(input, {
        appId: 7,
        username: 'a',
      })
    ) as SurfaceOut;

  it('nennt die Hinweise nach Regel gruppiert mit einem fix je Regel — sie zählen nicht in totalProblems (ADR 0491)', async () => {
    appMock();
    const out = await checkApp();
    // The most important rule first (identifiers before badge before empty text before row action), per rule
    // the places found with page and element.
    expect(out.surface?.hints).toBe(5);
    expect(
      out.surface?.rules.map((r) => [
        r.messageKey,
        r.count,
        r.at.map((a) => `${a.page}#${a.elementId}`),
      ])
    ).toEqual([
      ['problems.surfaceSelectCodes', 1, ['auftraege#1']],
      ['problems.surfaceSelectWithoutBadge', 1, ['auftraege#1']],
      ['problems.surfaceListWithoutEmptyText', 2, ['auftraege#1', 'kunden#4']],
      ['problems.surfaceDeleteOnlyRowAction', 1, ['auftraege#1']],
    ]);
    for (const r of out.surface!.rules) {
      expect(r.fix.length, r.messageKey).toBeGreaterThan(20);
      expect(r.guide, r.messageKey).toMatch(/^design\.feinschliff #\d+$/);
      expect(r.more).toBeUndefined();
    }
    // One way per rule, not per place found: the empty-text sentence appears once, although there are two tables.
    expect(JSON.stringify(out.surface).match(/options\.emptyText/g)).toHaveLength(1);
    expect(out.surfaceNote).toContain('design.feinschliff');
    expect(out.dataModel).toEqual([
      expect.objectContaining({
        messageKey: 'problems.dataSelectCodes',
        messageParams: { collection: 'auftraege', field: 'status', values: 'offen, in_arbeit' },
      }),
    ]);
    expect(out.surfaceNote).toContain('do not loop');
    // Only the design linter counts: page without a head (generation 1).
    expect(out.pages.flatMap((p) => p.problems.map((x) => x.messageKey))).toEqual([
      'problems.designNoHeader',
    ]);
    expect(out.totalProblems).toBe(1);
  });

  it('meldet einen Verweis, der als technischer Schlüssel in der Spalte steht (ADR 0639)', async () => {
    appMock(undefined, null);
    const rule = (await checkApp()).surface?.rules.find(
      (r) => r.messageKey === 'problems.surfaceReferenceKeys'
    );
    expect(rule).toMatchObject({ count: 1, guide: 'design.feinschliff #1' });
    expect(rule?.at).toEqual([
      {
        page: 'auftraege',
        elementId: 3,
        messageParams: { element: 'zweite', count: 1, columns: 'Kunde' },
      },
    ]);
    // With a key field the reference holds the customer number — people read that.
    appMock(undefined, 'kundennummer');
    expect((await checkApp()).surface?.rules.map((r) => r.messageKey)).not.toContain(
      'problems.surfaceReferenceKeys'
    );
  });

  it('beschränkt die Seiten-Hinweise auf die genannten Seiten', async () => {
    appMock();
    const out = await checkApp({ pages: ['kunden'] });
    expect(out.surface?.rules.flatMap((r) => r.at.map((a) => a.page))).toEqual(['kunden']);
  });

  it('Generation 2: Plattform-Titel statt „kopflos“, feste Diagrammfarben als Hinweis', async () => {
    appMock(2);
    const out = await checkApp();
    expect(out.pages.flatMap((p) => p.problems.map((x) => x.messageKey))).toEqual([]);
    expect(out.totalProblems).toBe(0);
    expect(out.surface?.rules.map((r) => r.messageKey)).toContain(
      'problems.surfaceChartFixedColors'
    );
  });

  it('alle Hinweis-Schlüssel stehen deutsch und englisch, mit denselben Platzhaltern', () => {
    const locales = join(import.meta.dirname, '..', '..', '..', 'frontend', 'src', 'locales');
    const platzhalter = (t: string) => [...t.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
    const quelle = readFileSync(
      join(
        import.meta.dirname,
        '..',
        '..',
        '..',
        '..',
        'packages',
        'builder-shared',
        'src',
        'oberflaechen-hinweise.ts'
      ),
      'utf8'
    );
    // Every key the linter assigns — read from the source so that a new one is not missed.
    const keys = [
      ...new Set([...quelle.matchAll(/'problems\.(surface\w+)'/g)].map((m) => m[1]!)),
      'dataSelectCodes',
      'hintLabel',
    ];
    expect(keys.length).toBeGreaterThanOrEqual(15);
    const texte = ['de', 'en'].map(
      (lang) =>
        (
          JSON.parse(readFileSync(join(locales, `${lang}.json`), 'utf8')) as {
            problems: Record<string, string>;
          }
        ).problems
    );
    for (const key of keys) {
      const [de, en] = texte.map((t) => t[key]);
      expect(typeof de === 'string' && de.length > 0, `de ${key}`).toBe(true);
      expect(typeof en === 'string' && en.length > 0, `en ${key}`).toBe(true);
      expect(platzhalter(de!), key).toEqual(platzhalter(en!));
    }
  });
});
