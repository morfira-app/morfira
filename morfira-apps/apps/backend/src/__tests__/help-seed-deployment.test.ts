import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guard for the delivery path of the help documents (ADR 0060).
 *
 * Occasion: Until 2026-08-16, an improved help did not reach any running instance. Two
 * independent reasons, each sufficient on its own — and both invisible because nothing failed:
 * `apps-migrate` only ran `db/migrate.ts` (the seed never ran), and the backend image did not copy
 * `docs/` at all (the seed would have found nothing in the container). The instance thus kept the help
 * of its first installation forever.
 *
 * The test checks the chain in the source text, not at runtime: A real run would need Docker
 * and a database. It therefore cannot prove that the seed *works* — but it catches exactly
 * the three handholds whose removal silently switches it off again.
 */

// Repo-Root: apps/backend/src/__tests__ → vier Ebenen hoch.
const REPO = resolve(import.meta.dirname, '..', '..', '..', '..');
const read = (rel: string): string => readFileSync(resolve(REPO, rel), 'utf8');

describe('Hilfe-Auslieferung', () => {
  it('der Migrationslauf spielt die Hilfe-Texte ein', () => {
    const migrate = read('db/migrate.ts');
    expect(migrate).toContain("from './help-seed.js'");
    // 'refresh' is the core of the promise: update yes, overwrite admin edits no.
    expect(migrate).toMatch(/seedHelpDocs\(\s*pool\s*,\s*'refresh'\s*\)/);
  });

  it('läuft auch ohne ausstehende Migration', () => {
    const migrate = read('db/migrate.ts');
    // The early `return` in the "nothing to do" branch would have skipped the seed — but a better
    // help usually comes without a schema change.
    const noPending = migrate.indexOf('All migrations already applied.');
    const seedCall = migrate.indexOf('syncHelpDocs(pool)');
    expect(noPending).toBeGreaterThan(-1);
    expect(seedCall).toBeGreaterThan(noPending);
    expect(migrate.slice(noPending, seedCall)).not.toContain('return;');
  });

  it('ein Fehler beim Seed kippt den Migrationslauf nicht', () => {
    // `apps-backend` starts only after this one-off (`service_completed_successfully`) —
    // a missing help text must not keep the instance from starting up.
    const migrate = read('db/migrate.ts');
    const start = migrate.indexOf('async function syncHelpDocs');
    // Only the function body — at the end of the file stands the global `run().catch(… process.exit(1))`,
    // and that is right: A failed migration IS a hard error.
    const fn = migrate.slice(start, migrate.indexOf('\n}\n', start));
    expect(fn).toContain('try {');
    expect(fn).toContain('console.error');
    expect(fn).not.toContain('process.exit');
  });

  it('die Hilfe-Dateien liegen im Image, in dem der Seed läuft', () => {
    const dockerfile = read('apps/backend/Dockerfile');
    const build = dockerfile.slice(dockerfile.indexOf('FROM deps AS build'));
    const ende = build.search(/^FROM \S+ AS runtime$/m); // via the name of the stage, not the tag
    expect(ende).toBeGreaterThan(-1);
    const runner = build.slice(0, ende);
    expect(runner).toContain('COPY docs/help docs/help');
  });

  it('der Migrations-Container fährt db/migrate.ts (also auch den Seed)', () => {
    // Two compose files, two spellings of the same call — both must land there.
    expect(read('../docker-compose.morfira.yml')).toContain("'db/migrate.ts'");
    expect(read('docker-compose.prod.yml')).toContain('db:migrate');
  });
});

describe('Seed-Modi', () => {
  const source = read('db/help-seed.ts');

  it('refresh schützt Admin-Bearbeitungen, force nicht', () => {
    const refresh = source.slice(source.indexOf("if (mode === 'refresh')"));
    expect(refresh).toContain('app.help_doc.updated_by IS NULL');
    expect(refresh).toContain("app.help_doc.updated_by = '${SEED_AUTHOR}'");

    // The force branch comes before it and deliberately carries no WHERE clause.
    const force = source.slice(
      source.indexOf("if (mode === 'force')"),
      source.indexOf("if (mode === 'refresh')")
    );
    expect(force).not.toContain('WHERE');
  });

  it('insert-only fasst Bestehendes gar nicht an', () => {
    expect(source).toContain('DO NOTHING');
  });

  it('die Auslieferung schreibt sich als `seed`, nicht als Benutzername', () => {
    // The distinction hangs on this: `upsertHelpDoc` (admin path) records the user name.
    expect(source).toContain("export const SEED_AUTHOR = 'seed'");
    expect(read('apps/backend/src/services/help.ts')).toContain('username');
  });
});
