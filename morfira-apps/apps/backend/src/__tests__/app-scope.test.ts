import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { scopedPageElements, scopedElement, appWorkflowIds, assertWorkflowInApp } =
  await import('../services/app-scope.js');

// GUARD against cross-app IDOR (audit S-04/S-05).
//
// `requireAppAccess` checks the `:appId` from the URL — the element lookup afterwards ran over the
// **global** `page_id`. Whoever had access to any app could pass the page identifier of a
// foreign app and have its data sources executed (with local SQL: data leak).
// So what is checked is not the result but **that the join is in the SQL** — it is exactly the
// safeguard, and exactly it was missing.

describe('App-Scope: Elemente gehören einer App, nicht nur einer Seite', () => {
  beforeEach(() => {
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [] });
  });

  it('bindet jeden Element-Lookup an die App der Seite', async () => {
    await scopedPageElements(7, 42, 'alle');
    const [sql, args] = (queryMock as Mock).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('JOIN app.application_page p ON p.id = e.page_id');
    expect(sql).toContain('p.app_id = $2');
    expect(args).toEqual([42, 7]);
  });

  it('grenzt zusätzlich auf einzelne Element-Kennungen ein, ohne den Join zu verlieren', async () => {
    await scopedPageElements(7, 42, 'alle', [1, 2]);
    const [sql, args] = (queryMock as Mock).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('p.app_id = $2');
    expect(sql).toContain('e.id = ANY($3::int[])');
    expect(args).toEqual([42, 7, [1, 2]]);
  });

  it('meldet eine fremde Seite als 404, nicht als 403', async () => {
    // A 403 would reveal that the foreign page exists. The empty set is the right answer:
    // for this app the element does not exist.
    queryMock.mockResolvedValue({ rows: [] });
    await expect(scopedElement(7, 42, 'alle', 1)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('liefert ein Element der eigenen App aus', async () => {
    queryMock.mockResolvedValue({
      rows: [{ id: 1, element_type: 'table', data_source: { type: 'sql' }, config: {} }],
    });
    await expect(scopedElement(7, 42, 'alle', 1)).resolves.toMatchObject({
      id: 1,
      element_type: 'table',
    });
  });
});

// Workflows are cross-app (ADR 0019) and therefore have no `app_id`. The viable
// relation is embedding: an app may see and start the workflows that its pages
// embed. Before, there was no scope at all — the run list read the `:appId` and never used it.
describe('Workflow-Scope (S-12)', () => {
  beforeEach(() => {
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [] });
  });

  // Since ADR 0331 via `elementeDerSeiten`: only active elements of active pages, fragments
  // included, and only the pages that the view allows.
  const element = (page_id: number, workflowId: unknown) => ({
    id: page_id * 10,
    page_id,
    element_type: 'workflow-trigger',
    ref_name: null,
    config: { workflowId },
    data_source: null,
    sort_order: 0,
    slug: `s${page_id}`,
    meta: {},
  });

  it('liest die eingebetteten Workflow-Kennungen einer App', async () => {
    queryMock.mockResolvedValue({ rows: [element(1, 3), element(2, '7'), element(3, 'x')] });
    await expect(appWorkflowIds(1, 'alle')).resolves.toEqual([3, 7]);
    const [sql, args] = (queryMock as Mock).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('p.app_id = $1');
    expect(sql).toContain('p.is_active = true AND e.is_active = true');
    expect(args[1]).toEqual(['workflow-trigger', 'workflow-status', 'task-list']);
  });

  it('übergeht die Workflows gesperrter Seiten (ADR 0331)', async () => {
    queryMock.mockResolvedValue({ rows: [element(1, 3), element(2, 7)] });
    await expect(appWorkflowIds(1, { gesperrt: new Set([2]) })).resolves.toEqual([3]);
    await expect(assertWorkflowInApp(1, 7, { gesperrt: new Set([2]) })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('weist einen Workflow ab, den diese App nicht einbindet', async () => {
    queryMock.mockResolvedValue({ rows: [element(1, 3)] });
    await expect(assertWorkflowInApp(1, 99, 'alle')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('lässt einen eingebetteten Workflow durch', async () => {
    queryMock.mockResolvedValue({ rows: [element(1, 3)] });
    await expect(assertWorkflowInApp(1, 3, 'alle')).resolves.toBeUndefined();
  });
});
