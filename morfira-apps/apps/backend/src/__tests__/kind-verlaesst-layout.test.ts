import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const updateElement = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;
const ctx = { appId: 203, username: 'admin' };

const dialog = (children: number[]) => ({
  rows: [
    {
      config: { children, title: 'Filmdetails' },
      data_source: null,
      ref_name: 'dialog_2',
      page_id: 1594,
    },
  ],
  rowCount: 1,
});

const layoutUpdates = () =>
  query.mock.calls.filter(([sql]) => String(sql).includes('application_page_layout'));

/**
 * ADR 0129, finding L11. Whoever makes an element a child of a container wants to see it there — not
 * additionally open on the page. But `add_element` puts every new element on the layout, and
 * nobody takes it off again: in runs 26–29 the detail card stood there twice over, four times. By
 * hand this had to be cleaned up every time; no model can avoid it, there was no tool for it.
 */
describe('Ein Element, das Kind wird, verlässt das Seiten-Layout', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue(dialog([]));
  });

  it('nimmt das neue Kind aus dem Layout', async () => {
    await updateElement.handler({ elementId: 8178, config: { children: [8187] } }, ctx);
    const [sql, params] = layoutUpdates()[0] ?? [];
    expect(String(sql)).toMatch(/UPDATE app\.application_page_layout/);
    expect(params).toEqual([1594, [8187]]);
  });

  it('fasst alle drei Breakpoints — nicht nur den Desktop', async () => {
    // An element that still stands on the page on the phone and in the dialog on the desktop would
    // be a bug nobody looks for.
    await updateElement.handler({ elementId: 8178, config: { children: [8187] } }, ctx);
    const [sql] = layoutUpdates()[0] ?? [];
    expect(String(sql)).not.toMatch(/breakpoint/);
    expect(String(sql)).toMatch(/WHERE page_id = \$1/);
  });

  it('nimmt nur HINZUGEFÜGTE Kinder heraus, nicht die bestehenden', async () => {
    query.mockResolvedValue(dialog([8179]));
    await updateElement.handler({ elementId: 8178, config: { children: [8179, 8187] } }, ctx);
    expect(layoutUpdates()[0]?.[1]).toEqual([1594, [8187]]);
  });

  it('rührt das Layout nicht an, wenn ein Kind ENTFERNT wird', async () => {
    // A child that leaves the container does not automatically belong on the page — where to,
    // nobody would know. It stays where it is, and the builder decides.
    query.mockResolvedValue(dialog([8179, 8187]));
    await updateElement.handler({ elementId: 8178, config: { children: [8179] } }, ctx);
    expect(layoutUpdates()).toHaveLength(0);
  });

  it('rührt das Layout nicht an, wenn der Aufruf keine children setzt', async () => {
    query.mockResolvedValue(dialog([8179]));
    await updateElement.handler({ elementId: 8178, config: { title: 'Neu' } }, ctx);
    expect(layoutUpdates()).toHaveLength(0);
  });

  it('kennt auch Reiter: ein Kind in tabs[].children verlässt das Layout', async () => {
    // Page “Bücher” (books) (2026-10-30): the fields of the tab “Neues Buch” (new book) stood open a second time
    // below the tabs — the code only read `children`, tabs carry their children per tab.
    query.mockResolvedValue(dialog([]));
    await updateElement.handler(
      {
        elementId: 8178,
        config: {
          tabs: [
            { label: 'Liste', children: [8179] },
            { label: 'Neu', children: [8187, 8188] },
          ],
        },
      },
      ctx
    );
    expect(layoutUpdates()[0]?.[1]).toEqual([1594, [8179, 8187, 8188]]);
  });

  it('kennt auch den Assistenten: ein Kind in steps[].children verlässt das Layout', async () => {
    await updateElement.handler(
      { elementId: 8178, config: { steps: [{ title: 'Eins', children: [8190] }] } },
      ctx
    );
    expect(layoutUpdates()[0]?.[1]).toEqual([1594, [8190]]);
  });

  it('hält im Audit fest, was aus dem Layout genommen wurde', async () => {
    await updateElement.handler({ elementId: 8178, config: { children: [8187] } }, ctx);
    const audit = query.mock.calls.find(([sql]) => String(sql).includes('audit_log'));
    expect(JSON.stringify(audit?.[1] ?? [])).toContain('8187');
  });
});
