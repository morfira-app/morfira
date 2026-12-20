import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const werkzeug = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;

/**
 * ADR 0129, spike V6. `reqAppId` let the **parameter** win over the context: an agent that sent
 * `appId: 205` worked in app 205 — even if the run was started in 203. In runs 23–26 this happened
 * twelve times (`get_app_overview` with 1, 2, 3, 4, 5); the apps named did not exist, otherwise
 * access would have gone through. The agent runs as admin.
 *
 * For a test bench that works in a throwaway app of the operating instance, this is the boundary
 * everything else stands on.
 */
describe('Ein gebundener Lauf verlässt seine App nicht', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('weist eine fremde appId ab, statt sie zu befolgen', async () => {
    await expect(
      werkzeug('list_pages').handler(
        { appId: 205 },
        { appId: 203, username: 'admin', lockedAppId: 203 }
      )
    ).rejects.toThrow(/locked to app 203.*cannot touch app 205/);
  });

  it('legt nichts an, wenn die App nicht stimmt', async () => {
    await expect(
      werkzeug('add_element').handler(
        { appId: 205, pageId: 1, elementType: 'text', config: {} },
        { appId: 203, username: 'admin', lockedAppId: 203 }
      )
    ).rejects.toThrow(/locked to app 203/);
    expect(query.mock.calls.filter(([sql]) => String(sql).includes('INSERT'))).toHaveLength(0);
  });

  it('lässt die eigene appId durch — auch ausdrücklich genannt', async () => {
    await werkzeug('list_pages').handler(
      { appId: 203 },
      { appId: 203, username: 'admin', lockedAppId: 203 }
    );
    expect(query.mock.calls[0]?.[1]?.[0]).toBe(203);
  });

  it('nimmt ohne Angabe die gebundene App', async () => {
    await werkzeug('list_pages').handler({}, { appId: 203, username: 'admin', lockedAppId: 203 });
    expect(query.mock.calls[0]?.[1]?.[0]).toBe(203);
  });

  it('bindet auch lesende Werkzeuge mit optionaler App', async () => {
    await expect(
      werkzeug('list_workflows').handler(
        { appId: 205 },
        { appId: 203, username: 'admin', lockedAppId: 203 }
      )
    ).rejects.toThrow(/locked to app 203/);
  });

  it('list_apps zeigt bei Bindung nur die eigene App', async () => {
    // Test bench run 32: the agent saw all apps, chose the wrong one and ran into the binding —
    // two of fourteen steps for an answer that does it no good.
    await werkzeug('list_apps').handler({}, { appId: 231, username: 'admin', lockedAppId: 231 });
    expect(query.mock.calls[0]?.[1]?.[0]).toBe(231);
  });

  it('list_apps zeigt ohne Bindung weiterhin alle', async () => {
    await werkzeug('list_apps').handler({}, { appId: 203, username: 'admin' });
    expect(query.mock.calls[0]?.[1]?.[0]).toBeNull();
  });

  it('ohne Bindung bleibt alles wie bisher — der Parameter gewinnt', async () => {
    // An admin in the UI is meant to be able to work across apps deliberately; the binding is
    // an additional capability for automated runs, not a new basic rule.
    await werkzeug('list_pages').handler({ appId: 205 }, { appId: 203, username: 'admin' });
    expect(query.mock.calls[0]?.[1]?.[0]).toBe(205);
  });
});
