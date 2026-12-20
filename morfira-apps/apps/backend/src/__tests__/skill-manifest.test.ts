import { describe, it, expect, vi } from 'vitest';

// Pure parse — DB never touched; mock the pool so importing the service tree is side-effect free.
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { parseSkillManifest, listSkillSeams } = await import('../services/skills/index.js');

const VALID = {
  meta: { key: 'demo-skill', version: '1.0.0', name: 'Demo Skill' },
  provides: [
    {
      seam: 'action-step-macro',
      content: {
        typeKey: 'demo_step',
        label: 'Demo Step',
        body: [{ type: 'set_variable', key: 'x', value: '1' }],
      },
    },
  ],
  requires: ['seam:register:action-step-macro'],
};

describe('parseSkillManifest (Agentic Low Code, Stufe A)', () => {
  it('ships the seams element-type, action-step-macro, transform-fn, remote-step, build-time-plugin and http-connector', () => {
    expect(listSkillSeams()).toEqual([
      'action-step-macro',
      'build-time-plugin',
      'element-type',
      'http-connector',
      'remote-step',
      'transform-fn',
    ]);
  });

  it('parses a valid declarative manifest and validates per-seam content', () => {
    const parsed = parseSkillManifest(VALID);
    expect(parsed.manifest.meta.key).toBe('demo-skill');
    expect(parsed.provides).toHaveLength(1);
    expect((parsed.provides[0]!.content as { typeKey: string }).typeKey).toBe('demo_step');
  });

  it('rejects an unknown seam (Stufe A is declarative-only — no code seam)', () => {
    expect(() =>
      parseSkillManifest({
        ...VALID,
        provides: [{ seam: 'wasm-transform', content: {} }],
      })
    ).toThrow(/unknown seam/);
  });

  it('rejects invalid per-seam content (e.g. a macro body with a forbidden nested macro)', () => {
    expect(() =>
      parseSkillManifest({
        ...VALID,
        provides: [
          {
            seam: 'action-step-macro',
            content: {
              typeKey: 'bad',
              label: 'Bad',
              body: [{ type: 'macro', macroType: 'x', params: {} }],
            },
          },
        ],
      })
    ).toThrow();
  });

  it('rejects a structurally invalid manifest (bad semver, empty provides)', () => {
    expect(() =>
      parseSkillManifest({ ...VALID, meta: { ...VALID.meta, version: 'v1' } })
    ).toThrow();
    expect(() => parseSkillManifest({ ...VALID, provides: [] })).toThrow();
  });
});
