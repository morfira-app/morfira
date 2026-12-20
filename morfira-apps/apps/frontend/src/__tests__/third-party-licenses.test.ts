import { describe, expect, it } from 'vitest';

// The plugin lives next to vite.config.ts, outside `src` and so outside the type check of this project
// (rootDir); it is loaded at run time through a path the compiler does not follow.
const PLUGIN = '../../third-party-licenses';
const { packageRoot } = (await import(/* @vite-ignore */ PLUGIN)) as {
  packageRoot: (id: string) => string | null;
};

// ADR 0633: the build writes the license notices of every bundled package; the package of a module
// is found from its path, also inside the nested layout of pnpm.
describe('third-party licenses: package of a module', () => {
  it('finds a plain package', () => {
    expect(packageRoot('/w/node_modules/react/index.js')).toBe('/w/node_modules/react');
  });

  it('finds a scoped package', () => {
    expect(packageRoot('/w/node_modules/@tanstack/react-query/build/index.js')).toBe(
      '/w/node_modules/@tanstack/react-query'
    );
  });

  it('takes the innermost package in the pnpm layout', () => {
    expect(
      packageRoot('/w/node_modules/.pnpm/scheduler@0.27.0/node_modules/scheduler/index.js')
    ).toBe('/w/node_modules/.pnpm/scheduler@0.27.0/node_modules/scheduler');
  });

  it('ignores own code, virtual modules and query suffixes', () => {
    expect(packageRoot('/w/apps/frontend/src/main.tsx')).toBeNull();
    expect(packageRoot('\0vite/preload-helper.js')).toBeNull();
    expect(packageRoot('/w/node_modules/katex/dist/katex.css?inline')).toBe(
      '/w/node_modules/katex'
    );
  });
});
