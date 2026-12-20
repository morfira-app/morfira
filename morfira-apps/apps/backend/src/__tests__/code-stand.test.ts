import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0492: A development backend reported only `dev` as its state — two backends of different
 * commits against the same test copy looked the same to the test bench, and it reported a false
 * "REGRESSION". `codeStand()` names the commit; a rolled-out backend stays at `SUITE_VERSION`.
 */
const cfg = vi.hoisted(() => ({ suiteVersion: 'dev' }));
vi.mock('../config.js', () => ({ config: cfg }));

const { codeStand, codeStandVergessen } = await import('../services/ops/code-stand.js');

const git = (commit: string, status = '') =>
  vi.fn((args: string[]) => (args[0] === 'rev-parse' ? `${commit}\n` : status));

beforeEach(() => {
  codeStandVergessen();
  cfg.suiteVersion = 'dev';
});

describe('codeStand', () => {
  it('ein Entwicklungs-Backend nennt seinen Commit — verschiedene Commits, verschiedene Stände', () => {
    expect(codeStand(git('fa400f9fabcd'))).toBe('dev+fa400f9fabcd');
    codeStandVergessen();
    expect(codeStand(git('e1eec8c2abcd'))).toBe('dev+e1eec8c2abcd');
  });

  it('weicht der Arbeitsbaum ab, steht es dabei', () => {
    expect(codeStand(git('fa400f9fabcd', ' M src/app.ts\n'))).toBe('dev+fa400f9fabcd+geaendert');
  });

  it('einmal gefragt, dann gemerkt', () => {
    const g = git('fa400f9fabcd');
    codeStand(g);
    codeStand(g);
    expect(g).toHaveBeenCalledTimes(2); // rev-parse + status, only the first time
  });

  it('ohne Git bleibt es bei „dev“', () => {
    expect(
      codeStand(() => {
        throw new Error('git: not found');
      })
    ).toBe('dev');
  });

  it('ausgerollt gilt SUITE_VERSION, Git wird nicht gefragt', () => {
    cfg.suiteVersion = 'v0.9.0-12-gfa400f9f';
    const g = git('x');
    expect(codeStand(g)).toBe('v0.9.0-12-gfa400f9f');
    expect(g).not.toHaveBeenCalled();
  });
});
