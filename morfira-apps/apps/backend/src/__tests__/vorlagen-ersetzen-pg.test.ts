import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Mig. 284 (ADR 0493) against a **real**, fully migrated Postgres: the gallery templates "Dorfladen"
 * and "Architekturbüro" are replaced from the reference apps — but not silently. Only the
 * as-shipped version (`created_by = 'system'`) that still carries exactly the state from mig. 240
 * (md5 of the bundle) is replaced. A deleted template does not come back, a changed one stays, one
 * of the same name belonging to the customer is never touched; every result is in the migration's
 * log.
 *
 * The fingerprint is the fragile part: `md5(bundle::text)` depends on the text form of `jsonb`. The
 * first case therefore checks that a fresh installation carries the new version after all
 * migrations — otherwise the guard in mig. 284 would have silently done nothing on every instance.
 *
 * The migration files themselves are run, each case in a transaction that is rolled back.
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];
const MIGRATIONEN = resolve(import.meta.dirname, '../../../../db/migrations');
const ALT = readFileSync(
  resolve(MIGRATIONEN, '240_seed_app_templates_dorfladen_architekturbuero.sql'),
  'utf8'
);
const NEU = readFileSync(
  resolve(MIGRATIONEN, '284_seed_app_templates_referenz_dorfladen_architekturbuero.sql'),
  'utf8'
);
const NACHLAUF = readFileSync(
  resolve(MIGRATIONEN, '289_seed_app_templates_referenz_nachlauf.sql'),
  'utf8'
);
const NAMEN = ['Architekturbüro', 'Dorfladen'];

interface Stand {
  name: string;
  created_by: string;
  generation: string | null;
  beschreibung: string | null;
}

describe.skipIf(!URL)('Galerie-Vorlagen aus den Referenz-Apps ersetzen (Mig. 284, 289)', () => {
  let db: pg.Pool;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
    const da = await db.query(`SELECT to_regclass('app.app_template') AS t`);
    if (!da.rows[0]?.t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  afterAll(async () => {
    await db?.end();
  });

  /** A case in a transaction that is rolled back — with the migration's messages. */
  async function fall<T>(fn: (c: pg.PoolClient, meldungen: string[]) => Promise<T>): Promise<T> {
    const c = await db.connect();
    const meldungen: string[] = [];
    const hoeren = (n: { severity?: string | undefined; message?: string | undefined }): void => {
      meldungen.push(`${n.severity}: ${n.message}`);
    };
    c.on('notice', hoeren);
    try {
      await c.query('BEGIN');
      // The seed migrations name `app_template` without a schema (mig. 022) — as under `app_owner`.
      await c.query('SET LOCAL search_path = app, public');
      return await fn(c, meldungen);
    } finally {
      await c.query('ROLLBACK');
      c.off('notice', hoeren);
      c.release();
    }
  }

  const stand = async (c: pg.PoolClient): Promise<Stand[]> =>
    (
      await c.query<Stand>(
        `SELECT name, created_by,
                bundle #>> '{application,meta,theme,generation}' AS generation,
                bundle #>> '{application,meta,description}' AS beschreibung
           FROM app.app_template WHERE name = ANY($1) ORDER BY name, created_by`,
        [NAMEN]
      )
    ).rows;

  /** Does the template carry the state from mig. 289 (ADR 0498)? Marker: office totals as tiles on "honorar". */
  const nachlauf = async (c: pg.PoolClient): Promise<Record<string, boolean>> =>
    Object.fromEntries(
      (
        await c.query<{ name: string; ja: boolean }>(
          `SELECT name, bundle @? '$.pages[*] ? (@.slug == "honorar").elements[*] ? (@.ref_name == "kennzahlen")'
                  OR bundle @? '$.pages[*] ? (@.slug == "abschriften").layouts.default ? (@.fit == "viewport")' AS ja
             FROM app.app_template WHERE name = ANY($1) AND created_by = 'system'`,
          [NAMEN]
        )
      ).rows.map((r) => [r.name, r.ja])
    );

  /** Sample rows of one table in the factory template — the marker of mig. 333 (ADR 0634). */
  const beispielzeilen = async (
    c: pg.PoolClient,
    name: string,
    tabelle: string
  ): Promise<number | null> =>
    (
      await c.query<{ n: number | null }>(
        `SELECT (SELECT jsonb_array_length(s->'rows') FROM jsonb_array_elements(bundle->'sampleRecords') s
                  WHERE s->>'collection' = $2) AS n
           FROM app.app_template WHERE name = $1 AND created_by = 'system'`,
        [name, tabelle]
      )
    ).rows[0]?.n ?? null;

  it('eine frische Installation trägt nach allen Migrationen den Stand aus Mig. 333 bis 338 (ADR 0634, 0638, 0639, 0640)', async () => {
    // The fingerprints in 333 (Dorfladen after 289, Architekturbüro after 331) were measured on a copy
    // of the live instance — they must match on a fresh installation as well, or 333 would only warn.
    await fall(async (c) => {
      expect(await beispielzeilen(c, 'Dorfladen', 'kuehlmessungen')).toBe(135);
      expect(await beispielzeilen(c, 'Architekturbüro', 'zeitbuchungen')).toBe(90);
      const rollen = await c.query<{ r: string }>(
        `SELECT bundle #>> '{roles,0,name}' AS r FROM app.app_template
          WHERE name = 'Architekturbüro' AND created_by = 'system'`
      );
      expect(rollen.rows).toEqual([{ r: 'bueroleitung' }]);
      // Mig. 335 and 336 (ADR 0638) lift the state of 333 once more — their fingerprints must match too.
      const fuersTablet = await c.query<{ name: string }>(
        `SELECT name FROM app.app_template
          WHERE created_by = 'system'
            AND ((name = 'Architekturbüro' AND bundle @? '$.pages[*].elements[*] ? (@.ref_name == "kalender" && @.config.touch == true)')
              OR (name = 'Dorfladen' AND bundle @? '$.pages[*].elements[*] ? (@.ref_name == "chargen" && @.config.options.touch == true)'))
          ORDER BY name`
      );
      expect(fuersTablet.rows.map((r) => r.name)).toEqual(['Architekturbüro', 'Dorfladen']);
      // Mig. 337 (ADR 0639) replaces all five — recognizable by a form or button only that version has.
      const afterAcceptance = await c.query<{ name: string }>(
        `SELECT t.name FROM app.app_template t
           JOIN (VALUES ('Architekturbüro', 'beteiligte_form'), ('Dachdeckerei', 'btn_kolonne'),
                        ('Dorfladen', 'artikel_form'), ('Elektrohandwerk', 'stunden_form'),
                        ('Garten- und Landschaftsbau', 'objekt_form')) AS m(name, ref) ON m.name = t.name
          WHERE t.created_by = 'system'
            AND jsonb_path_exists(t.bundle, '$.pages[*].elements[*] ? (@.ref_name == $ref)',
                                  jsonb_build_object('ref', m.ref))
          ORDER BY t.name`
      );
      expect(afterAcceptance.rows.map((r) => r.name)).toEqual([
        'Architekturbüro',
        'Dachdeckerei',
        'Dorfladen',
        'Elektrohandwerk',
        'Garten- und Landschaftsbau',
      ]);
      // Mig. 338 (ADR 0640) gives the same five the table that translates their content.
      const translated = await c.query<{ name: string }>(
        `SELECT name FROM app.app_template
          WHERE created_by = 'system' AND bundle #> '{translations,to,en}' IS NOT NULL ORDER BY name`
      );
      expect(translated.rows).toEqual(afterAcceptance.rows);
      const neu = await c.query<{ name: string }>(
        `SELECT name FROM app.app_template WHERE created_by = 'system' AND name = ANY($1) ORDER BY name`,
        [['Dachdeckerei', 'Elektrohandwerk', 'Garten- und Landschaftsbau']]
      );
      expect(neu.rows.map((r) => r.name)).toEqual([
        'Dachdeckerei',
        'Elektrohandwerk',
        'Garten- und Landschaftsbau',
      ]);
    });
  });

  it('eine frische Installation trägt nach allen Migrationen den Stand aus Mig. 289 (ADR 0498)', async () => {
    // The fingerprint from 284 must match on a fresh installation — otherwise 289 would do nothing.
    await fall(async (c) => {
      expect(await nachlauf(c)).toEqual({ Architekturbüro: true, Dorfladen: true });
    });
  });

  it('Mig. 289 hebt den Stand aus 284 und sagt es; eine geänderte Vorlage bleibt mit Warnung', async () => {
    await fall(async (c, meldungen) => {
      await c.query(ALT);
      await c.query(NEU);
      expect(await nachlauf(c)).toEqual({ Architekturbüro: false, Dorfladen: false });
      await c.query(
        `UPDATE app.app_template
            SET bundle = jsonb_set(bundle, '{application,meta,description}', '"von Hand geändert"')
          WHERE name = 'Dorfladen' AND created_by = 'system'`
      );
      meldungen.length = 0;
      await c.query(NACHLAUF);
      expect(await nachlauf(c)).toEqual({ Architekturbüro: true, Dorfladen: false });
      const [, laden] = await stand(c);
      expect(laden).toMatchObject({ beschreibung: 'von Hand geändert' });
      expect(meldungen).toContainEqual(
        expect.stringMatching(/^NOTICE: .*"Architekturbüro" ersetzt/)
      );
      expect(meldungen).toContainEqual(
        expect.stringMatching(/^WARNING: .*"Dorfladen" weicht .* nicht ersetzt/)
      );
    });
  });

  it('Mig. 289 lässt eine Vorlage, die 284 nicht ersetzen durfte, auf ihrem Stand', async () => {
    await fall(async (c) => {
      await c.query(ALT);
      await c.query(
        `UPDATE app.app_template
            SET bundle = jsonb_set(bundle, '{application,meta,description}', '"von Hand geändert"')
          WHERE name = 'Dorfladen' AND created_by = 'system'`
      );
      await c.query(NEU);
      await c.query(NACHLAUF);
      const [arch, laden] = await stand(c);
      expect(laden).toMatchObject({ generation: null, beschreibung: 'von Hand geändert' });
      expect(arch).toMatchObject({ generation: '2' });
      expect(await nachlauf(c)).toEqual({ Architekturbüro: true, Dorfladen: false });
    });
  });

  it('eine frische Installation trägt nach allen Migrationen die Fassung aus den Referenz-Apps', async () => {
    await fall(async (c) => {
      const s = await stand(c);
      expect(s.map((z) => [z.name, z.created_by, z.generation])).toEqual([
        ['Architekturbüro', 'system', '2'],
        ['Dorfladen', 'system', '2'],
      ]);
    });
  });

  it('hebt den Stand aus Mig. 240 und sagt es im Protokoll', async () => {
    await fall(async (c, meldungen) => {
      await c.query(ALT); // back to the first version (its UPDATE lifts the as-shipped template)
      expect((await stand(c)).map((z) => z.generation)).toEqual([null, null]);
      await c.query(NEU);
      expect((await stand(c)).map((z) => z.generation)).toEqual(['2', '2']);
      expect(meldungen.filter((m) => m.startsWith('NOTICE') && m.includes('ersetzt'))).toHaveLength(
        2
      );
    });
  });

  it('lässt eine anderweitig geänderte Ab-Werk-Vorlage stehen und warnt', async () => {
    await fall(async (c, meldungen) => {
      await c.query(ALT);
      await c.query(
        `UPDATE app.app_template
            SET bundle = jsonb_set(bundle, '{application,meta,description}', '"von Hand geändert"')
          WHERE name = 'Dorfladen' AND created_by = 'system'`
      );
      await c.query(NEU);
      const [arch, laden] = await stand(c);
      expect(laden).toMatchObject({ generation: null, beschreibung: 'von Hand geändert' });
      expect(arch).toMatchObject({ generation: '2' });
      expect(meldungen).toContainEqual(
        expect.stringMatching(/^WARNING: .*"Dorfladen" weicht .* nicht ersetzt/)
      );
    });
  });

  it('legt eine gelöschte Ab-Werk-Vorlage nicht neu an', async () => {
    await fall(async (c, meldungen) => {
      await c.query(`DELETE FROM app.app_template WHERE name = 'Dorfladen'`);
      await c.query(NEU);
      expect((await stand(c)).map((z) => z.name)).toEqual(['Architekturbüro']);
      expect(meldungen).toContainEqual(expect.stringMatching(/^NOTICE: .*"Dorfladen" fehlt/));
    });
  });

  it('fasst eine gleichnamige Vorlage des Kunden nicht an, auch mit dem alten Bündel', async () => {
    await fall(async (c) => {
      await c.query(ALT);
      await c.query(
        `INSERT INTO app.app_template (name, description, category, bundle, created_by)
         SELECT name, description, category, bundle, 'kunde'
           FROM app.app_template WHERE name = 'Dorfladen' AND created_by = 'system'`
      );
      await c.query(NEU);
      const laden = (await stand(c)).filter((z) => z.name === 'Dorfladen');
      expect(laden.map((z) => [z.created_by, z.generation])).toEqual([
        ['kunde', null],
        ['system', '2'],
      ]);
    });
  });
});
