/**
 * Git sync of the app definitions (P3.7r): exports an app as a **canonical, diff-friendly** JSON
 * file (`<slug>.json`) into a configured directory and reads it back — the operator versions this
 * directory with `git` (commit/push/pull/CI). Deliberately file-based (like Core's vault sync,
 * W6): no new apps→git integration path/dependency, the sync runs over the existing export/import
 * pipeline (app-transfer.ts), secrets never travel along.
 */

import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { appBundleSchema, type AppBundle } from '@morfira/zod-schemas';
import { AppError } from '../middleware/error-handler.js';
import { buendelFuerAussen, exportApp, importApp } from './app-transfer.js';

const execFileAsync = promisify(execFile);

/** Recursively sort object keys so two exports of the same app produce byte-identical output. */
function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** Deterministic, diff-friendly JSON (sorted keys, 2-space indent, trailing newline) for git. */
export function canonicalJson(value: unknown): string {
  return `${JSON.stringify(sortDeep(value), null, 2)}\n`;
}

function safeName(name: string): string {
  const clean = name.replace(/\.json$/i, '').replace(/[^a-z0-9_-]/gi, '_');
  if (!clean) throw new AppError(400, 'BAD_REQUEST', 'Invalid app/file name');
  return clean;
}

/** Export the app bundle as a canonical `<slug>.json` into `directory` (git working tree). */
export async function exportAppToDir(
  appId: number,
  directory: string
): Promise<{ file: string; slug: string }> {
  const bundle = buendelFuerAussen(await exportApp(appId));
  const slug = safeName(bundle.application.slug);
  await mkdir(directory, { recursive: true });
  const file = join(directory, `${slug}.json`);
  await writeFile(file, canonicalJson(bundle), 'utf8');
  return { file, slug };
}

/** Create an app from a canonical bundle file in `directory` (e.g. after a `git pull`). */
export async function importAppFromDir(
  directory: string,
  filename: string,
  opts: { slug?: string; username: string }
): Promise<unknown> {
  const file = join(directory, `${safeName(filename)}.json`);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    throw new AppError(404, 'NOT_FOUND', `Bundle file for '${filename}' not found in ${directory}`);
  }
  const bundle = appBundleSchema.parse(JSON.parse(raw) as unknown) as AppBundle;
  return importApp(bundle, opts);
}

// ── Remote sync against the system `git` (P3.7r) ──────────────────────────────
// The directory is the operator's git working tree anyway (file-based sync). Push/pull run via the
// installed `git` with execFile (NO shell → no injection vector; args as an array, commit message
// as an argument). Remote + credentials come from the host's git config — deliberately NO in-app
// credential management, no new dependency. Admin-only endpoints.

/** Pure: the git step sequence of a push (add → commit → push) — tested separately. */
export function gitPushSteps(message: string): string[][] {
  return [['add', '-A'], ['commit', '-m', message], ['push']];
}

async function runGit(directory: string, args: string[]): Promise<string> {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd: directory,
    timeout: 60_000,
  });
  return `${stdout}${stderr}`.trim();
}

/** Add+commit+push of the git directory. "nothing to commit" is not an error (it still pushes). */
export async function gitPush(directory: string, message: string): Promise<string> {
  const log: string[] = [];
  for (const args of gitPushSteps(message)) {
    try {
      log.push(await runGit(directory, args));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (args[0] === 'commit' && /nothing to commit/i.test(msg)) {
        log.push('nothing to commit');
        continue;
      }
      throw new AppError(500, 'INTERNAL_ERROR', `git ${args[0]} failed: ${msg}`);
    }
  }
  return log.join('\n');
}

/** Fast-forward pull (fetches the remote state; afterwards it can be taken into an app via /git/import). */
export async function gitPull(directory: string): Promise<string> {
  try {
    return await runGit(directory, ['pull', '--ff-only']);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AppError(500, 'INTERNAL_ERROR', `git pull failed: ${msg}`);
  }
}
