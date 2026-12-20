import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The help search also finds something with several words (demo finding A3, U22) — against a real,
 * fully migrated Postgres with the shipped help (`db:migrate` loads `docs/help`).
 *
 * Before, the search required every word (`plainto_tsquery`) and fell back to a partial-word search over
 * the **whole phrase**: 14 of 19 searches by a build assistant stayed empty, including exactly
 * those that would have led to the number formats. The queries here are verbatim from those runs.
 *
 * Since Mehrsprachigkeit AP6 (Mig. 318) also: the table carries a row per language, a reader gets their
 * language and the other one where a topic has none in theirs, English rows are stemmed as English,
 * and the seed writes both trees.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
  },
  queryReadOnly: vi.fn(),
}));

const { searchHelpDocs, getHelpDoc, listHelpDocs } = await import('../services/help.js');

const REPO = resolve(import.meta.dirname, '../../../..');
// db/ lies outside the package: loaded at runtime, not imported (check:imports).
const { seedHelpDocs } = (await import(resolve(REPO, 'db/help-seed.ts'))) as {
  seedHelpDocs: (
    db: pg.Pool,
    mode: 'insert-only' | 'refresh' | 'force',
    helpDir: string
  ) => Promise<{ inserted: number; updated: number; skipped: number; deleted: number }>;
};

describe.skipIf(!URL)('Hilfesuche gegen Postgres', () => {
  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.help_doc') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: REPO,
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 300_000);

  afterAll(async () => {
    await halter.db?.end();
  });

  it.each([
    'formatter number Dezimalstellen',
    'table formatter number decimal precision locale',
    'Zahlenformat Spalte Prozent',
    'formatter number Dezimalstellen Tausender',
  ])('„%s“ führt zur Tabellen-Hilfe', async (anfrage) => {
    const treffer = await searchHelpDocs(anfrage, 'de');
    expect(treffer.map((t) => t.type_key)).toContain('table');
  });

  it('kurze Begriffe finden weiter über die Teilwort-Suche', async () => {
    const treffer = await searchHelpDocs('kpi', 'de');
    expect(treffer.length).toBeGreaterThan(0);
  });

  it('alle Wörter zusammen bleiben der genaueste Treffer — er steht vorn', async () => {
    const treffer = await searchHelpDocs('Formatter Spalte', 'de');
    expect(treffer[0]?.type_key).toBe('table');
  });

  it('nimmt Prozent- und Unterstrich-Zeichen als Text, nicht als Muster', async () => {
    await expect(searchHelpDocs('100% a_b', 'de')).resolves.toBeInstanceOf(Array);
  });

  it('die Migration spielt jedes Thema in beiden Sprachen ein', async () => {
    const { rows } = await halter.db!.query(
      `SELECT lang, fts_config::text AS fts, count(*)::int AS n FROM app.help_doc
        GROUP BY 1, 2 ORDER BY 1`
    );
    expect(rows).toHaveLength(2);
    const [de, en] = rows as Array<{ lang: string; fts: string; n: number }>;
    expect(de).toMatchObject({ lang: 'de', fts: 'german' });
    expect(en).toMatchObject({ lang: 'en', fts: 'english', n: de!.n });
  });

  describe('zwei Sprachen (Mig. 318)', () => {
    const db = () => halter.db!;
    const EN_TABLE = [
      '# Table (`table`)',
      '',
      '> Shows rows of a data source.',
      '',
      '## Overview',
      '',
      'Columns get formatting per column: money, percent, numbers with decimals.',
    ].join('\n');

    // A fixed state for the fallback cases: only the table topic has an English version (the
    // shipped help has one for every topic, see the test above).
    beforeAll(async () => {
      await db().query("DELETE FROM app.help_doc WHERE lang = 'en'");
      await db().query(
        `INSERT INTO app.help_doc (category, type_key, lang, title, content_md, updated_by)
         VALUES ('element', 'table', 'en', 'Table', $1, 'seed')
         ON CONFLICT (category, type_key, lang) DO UPDATE SET content_md = EXCLUDED.content_md`,
        [EN_TABLE]
      );
    });

    it('der Bestand ist deutsch, die Suchsprache folgt der Zeile', async () => {
      const { rows } = await db().query(
        `SELECT lang, fts_config::text AS fts, count(*)::int AS n FROM app.help_doc
          GROUP BY 1, 2 ORDER BY 1`
      );
      expect(rows.find((r) => r.lang === 'de')).toMatchObject({ fts: 'german' });
      expect(rows.find((r) => r.lang === 'en')).toMatchObject({ fts: 'english', n: 1 });
    });

    it('Schlüssel ist (Kategorie, Typ, Sprache); nur de und en', async () => {
      await expect(
        db().query(
          `INSERT INTO app.help_doc (category, type_key, lang, title) VALUES ('element', 'table', 'en', 'x')`
        )
      ).rejects.toThrow(/help_doc_category_type_key_lang_key/);
      await expect(
        db().query(
          `INSERT INTO app.help_doc (category, type_key, lang, title) VALUES ('element', 'table', 'fr', 'x')`
        )
      ).rejects.toThrow(/help_doc_lang_check/);
      const idx = await db().query(
        "SELECT indexdef FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'idx_help_doc_fts'"
      );
      expect(idx.rows[0].indexdef).toContain('to_tsvector(fts_config');
      const alt = await db().query(
        "SELECT 1 FROM pg_constraint WHERE conname = 'help_doc_category_type_key_key'"
      );
      expect(alt.rows).toEqual([]);
    });

    it('englische Suche stemmt englisch und findet die englische Zeile', async () => {
      // "formatting" and "formats" share the English stem, not the German one.
      const treffer = await searchHelpDocs('formatting decimals', 'en');
      expect(treffer[0]).toMatchObject({ type_key: 'table', lang: 'en' });
      expect(treffer[0]!.snippet).toContain('«');
    });

    it('wer Englisch liest, sucht auch in den deutschen Themen ohne englische Fassung', async () => {
      const treffer = await searchHelpDocs('Kennzahl', 'en');
      expect(treffer.length).toBeGreaterThan(0);
      expect(treffer.every((t) => t.lang === 'de')).toBe(true);
      // …but never in the German version of a topic that has an English one.
      expect(treffer.some((t) => t.type_key === 'table' && t.category === 'element')).toBe(false);
    });

    it('wer Deutsch liest, bekommt die deutsche Tabellen-Hilfe', async () => {
      const treffer = await searchHelpDocs('Formatter Spalte', 'de');
      expect(treffer[0]).toMatchObject({ type_key: 'table', lang: 'de' });
    });

    it('Index: ein Eintrag je Thema, in der Lesesprache wo vorhanden', async () => {
      const en = await listHelpDocs('en');
      const de = await listHelpDocs('de');
      expect(en.length).toBe(de.length);
      expect(en.find((r) => r.type_key === 'table' && r.category === 'element')?.lang).toBe('en');
      expect(en.find((r) => r.type_key === 'kpi' && r.category === 'element')?.lang).toBe('de');
      expect(de.every((r) => r.lang === 'de')).toBe(true);
    });

    it('Einzeldokument: Rückfall, genaue Sprache für den Editor, vorhandene Fassungen', async () => {
      const table = await getHelpDoc('element', 'table', 'en');
      expect(table.lang).toBe('en');
      expect(table.languages.map((l) => l.lang).sort()).toEqual(['de', 'en']);

      const kpi = await getHelpDoc('element', 'kpi', 'en');
      expect(kpi.lang).toBe('de');
      expect(kpi.content_md).toContain('KPI');
      expect(kpi.languages.map((l) => l.lang)).toEqual(['de']);

      const exakt = await getHelpDoc('element', 'kpi', 'en', true);
      expect(exakt).toMatchObject({ lang: 'en', content_md: '', updated_at: null });
      expect(exakt.languages.map((l) => l.lang)).toEqual(['de']);
    });

    it('der Seed schreibt beide Bäume, je Zeile mit refresh-Schutz und einer Zeit je Lauf', async () => {
      // The shipped German tree plus a probe topic in both languages — so a run removes nothing but
      // what the test takes away.
      const dir = mkdtempSync(join(tmpdir(), 'hilfe-ap6-'));
      cpSync(resolve(REPO, 'docs/help'), dir, { recursive: true });
      rmSync(join(dir, 'en'), { recursive: true, force: true });
      const pfad = (lang: 'de' | 'en') =>
        lang === 'de' ? join(dir, 'element') : join(dir, 'en', 'element');
      const datei = (lang: 'de' | 'en', text: string) => {
        mkdirSync(pfad(lang), { recursive: true });
        writeFileSync(join(pfad(lang), 'zz-ap6-probe.md'), text);
      };
      const zeilen = async () =>
        (
          await db().query(
            `SELECT lang, title, content_md, updated_by, updated_at FROM app.help_doc
              WHERE type_key = 'zz-ap6-probe' ORDER BY lang`
          )
        ).rows as Array<{
          lang: string;
          title: string;
          content_md: string;
          updated_by: string;
          updated_at: Date;
        }>;
      try {
        datei('de', '# Probe (`zz-ap6-probe`)\n\nDeutsch.\n');
        datei('en', '# Probe EN (`zz-ap6-probe`)\n\nEnglish.\n');
        const erst = await seedHelpDocs(db(), 'refresh', dir);
        expect(erst.updated).toBe(2);
        // The English table row of the tests above is shipped and has no file: it goes.
        expect(erst.deleted).toBe(1);
        expect(
          (await db().query("SELECT 1 FROM app.help_doc WHERE type_key = 'table' AND lang = 'en'"))
            .rows
        ).toEqual([]);
        let [de, en] = await zeilen();
        expect(de).toMatchObject({ lang: 'de', title: 'Probe', updated_by: 'seed' });
        expect(en).toMatchObject({
          lang: 'en',
          title: 'Probe EN',
          content_md: expect.stringContaining('English.'),
        });
        // One time per run: the editor compares the two versions by it.
        expect(en!.updated_at.getTime()).toBe(de!.updated_at.getTime());

        // Unchanged text: untouched, the time stays.
        expect(await seedHelpDocs(db(), 'refresh', dir)).toMatchObject({ updated: 0, deleted: 0 });
        expect((await zeilen())[0]!.updated_at.getTime()).toBe(de!.updated_at.getTime());

        // An admin edit of the English version survives refresh, the German one is refreshed.
        await db().query(
          "UPDATE app.help_doc SET content_md = 'von Hand', updated_by = 'admin' WHERE type_key = 'zz-ap6-probe' AND lang = 'en'"
        );
        datei('de', '# Probe (`zz-ap6-probe`)\n\nDeutsch, neu.\n');
        datei('en', '# Probe EN (`zz-ap6-probe`)\n\nEnglish, new.\n');
        expect(await seedHelpDocs(db(), 'refresh', dir)).toMatchObject({ updated: 1 });
        [de, en] = await zeilen();
        expect(de!.content_md).toContain('Deutsch, neu.');
        expect(en).toMatchObject({ content_md: 'von Hand', updated_by: 'admin' });
        expect(de!.updated_at.getTime()).toBeGreaterThan(en!.updated_at.getTime());

        expect((await seedHelpDocs(db(), 'force', dir)).updated).toBeGreaterThan(100);
        expect((await zeilen())[1]).toMatchObject({
          content_md: expect.stringContaining('English, new.'),
          updated_by: 'seed',
        });

        // Files gone: an admin-edited row stays, a shipped one is removed.
        await db().query(
          "UPDATE app.help_doc SET updated_by = 'admin' WHERE type_key = 'zz-ap6-probe' AND lang = 'en'"
        );
        rmSync(join(pfad('en'), 'zz-ap6-probe.md'));
        rmSync(join(pfad('de'), 'zz-ap6-probe.md'));
        expect(await seedHelpDocs(db(), 'refresh', dir)).toMatchObject({ deleted: 1 });
        expect((await zeilen()).map((z) => [z.lang, z.updated_by])).toEqual([['en', 'admin']]);

        // Without any German file (a broken image) nothing is removed.
        const leer = mkdtempSync(join(tmpdir(), 'hilfe-ap6-leer-'));
        try {
          expect(await seedHelpDocs(db(), 'force', leer)).toMatchObject({ deleted: 0 });
          const { rows } = await db().query(
            "SELECT count(*)::int AS n FROM app.help_doc WHERE lang = 'de'"
          );
          expect(rows[0].n).toBeGreaterThan(100);
        } finally {
          rmSync(leer, { recursive: true, force: true });
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
        await db().query("DELETE FROM app.help_doc WHERE type_key = 'zz-ap6-probe'");
      }
    });
  });
});
