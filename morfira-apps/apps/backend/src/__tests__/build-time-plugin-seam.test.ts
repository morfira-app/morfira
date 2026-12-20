import { afterEach, describe, expect, it, vi } from 'vitest';

// The skills barrel pulls in service.ts (→ db/pool); mock it so importing is side-effect free.
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { getSkillSeam } = await import('../services/skills/index.js');
const { recordLoadedPlugin, __resetLoadedPlugins } = await import('../services/plugins/registry.js');

const ctx = { skillKey: 'tsv-import-skill', skillId: 7, username: 'admin' };

afterEach(() => __resetLoadedPlugins());

describe('build-time-plugin seam (AL7)', () => {
  it('validates the content schema (kebab pluginKey)', () => {
    const seam = getSkillSeam('build-time-plugin')!;
    expect(seam.schema.safeParse({ pluginKey: 'tsv-import' }).success).toBe(true);
    expect(seam.schema.safeParse({ pluginKey: 'Not_Kebab' }).success).toBe(false);
    expect(seam.schema.safeParse({}).success).toBe(false);
  });

  it('refuses to apply when the referenced plugin is not loaded', async () => {
    const seam = getSkillSeam('build-time-plugin')!;
    const db = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
    await expect(seam.apply(db, { pluginKey: 'tsv-import', provides: [] }, ctx)).rejects.toThrow(
      /not loaded/
    );
    expect(db.query).not.toHaveBeenCalled();
  });

  it('records the dependency when the plugin is loaded', async () => {
    recordLoadedPlugin({ key: 'tsv-import', version: '1.0.0', source: 'examples/build-time-plugin' });
    const seam = getSkillSeam('build-time-plugin')!;
    const db = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
    const ref = await seam.apply(
      db,
      { pluginKey: 'tsv-import', packageName: 'examples/build-time-plugin', provides: [] },
      ctx
    );
    expect(ref).toBe('build-time-plugin:tsv-import');
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO app.skill_build_time_plugin'), [
      7,
      'tsv-import',
      'examples/build-time-plugin',
      '1.0.0', // falls back to the loaded plugin's version
    ]);
  });

  it('remove() deletes the dependency row (idempotent)', async () => {
    const seam = getSkillSeam('build-time-plugin')!;
    const db = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
    await seam.remove(db, { pluginKey: 'tsv-import', provides: [] }, ctx);
    expect(db.query).toHaveBeenCalledWith(
      'DELETE FROM app.skill_build_time_plugin WHERE plugin_key = $1',
      ['tsv-import']
    );
  });
});
