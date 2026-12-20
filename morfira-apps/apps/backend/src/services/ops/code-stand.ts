import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { config } from '../../config.js';

/**
 * Which code is running here? (ADR 0492) — for the test bench, which has to tell runs of different
 * versions apart.
 *
 * What is rolled out is `SUITE_VERSION` (set by `upgrade.sh` from `git describe`). A development backend
 * from a worktree has only `dev` there — two backends of different versions, started against the same
 * test copy, looked the same, and the test bench reported a “REGRESSION” where the older backend only
 * did what it always did (model runs 2026-11-20). So the backend asks its Git once on the first call:
 * `dev+<commit>` and `+geaendert` if tracked files differ from the commit. Without Git (image)
 * it stays at `dev`. `SUITE_VERSION` itself stays untouched — update display and run log
 * keep reading it.
 */
let gemerkt: string | undefined;

export function codeStand(
  git: (args: string[]) => string = (args) =>
    execFileSync('git', args, {
      cwd: dirname(fileURLToPath(import.meta.url)),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).toString()
): string {
  if (gemerkt !== undefined) return gemerkt;
  if (config.suiteVersion !== 'dev') return (gemerkt = config.suiteVersion);
  try {
    const commit = git(['rev-parse', '--short=12', 'HEAD']).trim();
    if (!/^[0-9a-f]{7,40}$/.test(commit)) return (gemerkt = 'dev');
    const geaendert = git(['status', '--porcelain', '--untracked-files=no']).trim() !== '';
    gemerkt = `dev+${commit}${geaendert ? '+geaendert' : ''}`;
  } catch {
    gemerkt = 'dev';
  }
  return gemerkt;
}

/** For tests only: forget what was remembered. */
export function codeStandVergessen(): void {
  gemerkt = undefined;
}
