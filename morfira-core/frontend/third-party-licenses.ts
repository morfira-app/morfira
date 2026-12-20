/**
 * Build plugin: writes `third-party-licenses.txt` next to the bundle (Apps ADR 0633).
 *
 * The bundle carries code of many npm packages, and their licenses (MIT, BSD, Apache …) ask that the
 * copyright and license notice travel with every copy. Minified bundles drop those comments, so the
 * released image passed the code on without the notices. This plugin collects, for every package whose
 * modules ended up in a chunk, name, version, declared license and the text of its license and notice
 * files — exactly the packages that are bundled, not every dependency in the lockfile.
 *
 * The same file exists in morfira-core/frontend; keep both identical (guard: scripts/__tests__/
 * images.test.sh compares them).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** The folder of the npm package a module id belongs to, or null for own code. */
export function packageRoot(id: string): string | null {
  const path = id.replace(/\\/g, '/').replace(/^\0/, '').split('?')[0]!;
  const marker = '/node_modules/';
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = path.slice(at + marker.length).split('/');
  const name = rest[0]!.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]!;
  if (!name || name.startsWith('.')) return null;
  return path.slice(0, at + marker.length) + name;
}

const NOTICE_FILE = /^(licen[sc]e|copying|notice)(\..*)?$/i;

function describe(root: string): string {
  let pkg: { name?: string; version?: string; license?: unknown } = {};
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as typeof pkg;
  } catch {
    // A package without a readable manifest is still listed by its folder.
  }
  const license = typeof pkg.license === 'string' ? pkg.license : 'not declared';
  const head = `== ${pkg.name ?? root} ${pkg.version ?? ''} (${license})`.replace(/\s+\(/, ' (');
  let files: string[] = [];
  try {
    files = readdirSync(root).filter((f) => NOTICE_FILE.test(f)).sort();
  } catch {
    files = [];
  }
  const texts = files.map((f) => readFileSync(join(root, f), 'utf8').trim());
  return [head, ...(texts.length ? texts : ['(the package contains no license file)'])].join('\n\n');
}

export function thirdPartyLicenses(): Plugin {
  return {
    name: 'morfira-third-party-licenses',
    apply: 'build',
    generateBundle(_options, bundle) {
      const roots = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const root = packageRoot(id);
          if (root) roots.add(root);
        }
      }
      const blocks = [...roots].map(describe).sort((a, b) => a.localeCompare(b));
      const source = [
        'Third-party software in this bundle, with the license and notice files of each package.',
        'Morfira itself is licensed under Apache-2.0; see LICENSE and NOTICE in the repository.',
        '',
        ...blocks,
        '',
      ].join('\n\n');
      this.emitFile({ type: 'asset', fileName: 'third-party-licenses.txt', source });
    },
  };
}
