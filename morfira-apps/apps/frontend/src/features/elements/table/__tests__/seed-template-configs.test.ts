// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ZodType } from 'zod';
import { localizeTemplateData } from '@morfira/builder-shared';
import { localizeDeep } from '@morfira/token-resolver';
import {
  appBundleSchema,
  templateBundleSchema,
  tableConfigSchema,
  chartConfigSchema,
  kpiConfigSchema,
  gaugeConfigSchema,
  progressConfigSchema,
  statusConfigSchema,
  textConfigSchema,
  linkConfigSchema,
  htmlConfigSchema,
  buttonConfigSchema,
} from '@morfira/zod-schemas';

import { COLUMN_FILTER_TYPES } from '../DataTable.js';
import { ROW_FORMAT_STYLES } from '../row-format.js';
import type { AggregateKind } from '../aggregates.js';

/**
 * Guard for the factory templates (ADR 0067).
 *
 * The seeds are JSON in a `.sql` — they pass through **no** compiler gate. `appBundleSchema`
 * validates the element `config` deliberately only as `jsonRecord` (the bundle transfer should not break on
 * every new element field). Thus a template can be shipped with a wrong key
 * and **silently do nothing**: when this collection was built there were four —
 * `op: 'eq'` instead of `'=='`, `headerFilter: 'text'` instead of `filter: { type: 'text' }`,
 * `footerAggregate` instead of `footer` and a `date` formatter that does not exist. Each of them would have
 * stayed ineffective without an error message, and the templates in particular are what a new
 * user sees first.
 *
 * The test reads the seed migrations actually shipped and checks the table configs
 * against the vocabularies that the renderer really knows.
 *
 * Since Mehrsprachigkeit AP5d (Mig. 317) the templates carry `$i18n` nodes. What an element receives is
 * flattened to the reader's language (`loadPage`), so configs and titles are checked per language.
 */

/** The languages the shipped templates speak. */
const SPRACHEN = ['de', 'en'];

const MIGRATIONS = resolve(process.cwd(), '..', '..', 'db', 'migrations');

const ROW_FORMAT_OPS = new Set([
  '==',
  '!=',
  '>',
  '<',
  '>=',
  '<=',
  'contains',
  'empty',
  'not_empty',
  'in',
  'not_in',
]);
const FILTER_TYPES = new Set<string>(COLUMN_FILTER_TYPES);
const AGGREGATES = new Set<AggregateKind>(['sum', 'avg', 'min', 'max', 'count']);
/**
 * Formatter types that `formatCell` really implements — read from its `switch`, not
 * copied: the copied list did not know `number`, `percent` and five more and
 * only failed when the templates from the demo apps (ADR 0401) used them.
 */
const FORMATTER_TYPES = (() => {
  const quelle = readFileSync(new URL('../formatters.tsx', import.meta.url), 'utf8');
  const ab = quelle.indexOf('export function formatCell(');
  const rumpf = quelle.slice(ab, quelle.indexOf('\n}\n', ab));
  return new Set([...rumpf.matchAll(/case '(\w+)'/g)].map((m) => m[1]!));
})();

/** Element types with a strict config schema (the same registry as `help-examples.test.ts`). */
const ELEMENT_CONFIG_SCHEMAS: Record<string, ZodType> = {
  table: tableConfigSchema,
  chart: chartConfigSchema,
  kpi: kpiConfigSchema,
  gauge: gaugeConfigSchema,
  progress: progressConfigSchema,
  status: statusConfigSchema,
  text: textConfigSchema,
  link: linkConfigSchema,
  html: htmlConfigSchema,
  button: buttonConfigSchema,
};

const DATA_SOURCE_TYPES = new Set(['sql', 'external', 'static', 'api', 'record', 'sse']);

interface SeedBundle {
  name: string;
  raw: unknown;
  pages: {
    slug: string;
    elements: {
      element_type: string;
      config?: Record<string, unknown>;
      data_source?: Record<string, unknown> | null;
    }[];
  }[];
}

interface SeedTable {
  template: string;
  columns: Record<string, unknown>[];
  options: Record<string, unknown>;
}

/**
 * Reads the **effective** state of the factory templates from the seed migrations.
 *
 * Migrations run in order, and a later one raises a factory template of the same name
 * to its state via `UPDATE` (ADR 0067) — an applied migration is never edited. What ends up in
 * the database is therefore, per name, the **last** definition. Exactly that is checked here;
 * the overwritten predecessors in 052/072 are historical artifacts and must not keep the guard
 * red permanently.
 */
function seedBundles(): SeedBundle[] {
  const effective = new Map<string, SeedBundle>();
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.includes('app_templates') && f.endsWith('.sql'))
    .sort(); // numeric prefix ⇒ lexicographic = order of application
  for (const file of files) {
    const sql = readFileSync(resolve(MIGRATIONS, file), 'utf8');
    // The bundles stand as single-quoted JSON literals before `::jsonb`.
    for (const m of sql.matchAll(/'(\{"(?:autarki|morfira)Export".*?)'::jsonb/gs)) {
      const gesaet = JSON.parse(m[1]!.replace(/''/g, "'")) as Record<string, unknown>;
      // Older seeds wrote the marker under the former name; migration 323 renames it.
      const { autarkiExport, ...rest } = gesaet;
      const raw = (
        autarkiExport === undefined ? gesaet : { morfiraExport: autarkiExport, ...rest }
      ) as SeedBundle['raw'] & { application: { name: string }; pages: SeedBundle['pages'] };
      effective.set(raw.application.name, {
        name: raw.application.name,
        raw,
        pages: raw.pages ?? [],
      });
    }
  }
  return [...effective.values()];
}

const BUNDLES = seedBundles();

/** All `table` configs across the templates. */
function seedTables(): SeedTable[] {
  const out: SeedTable[] = [];
  for (const bundle of BUNDLES) {
    for (const page of bundle.pages) {
      for (const el of page.elements ?? []) {
        if (el.element_type !== 'table') continue;
        out.push({
          template: bundle.name,
          columns: (el.config?.['columns'] as Record<string, unknown>[]) ?? [],
          options: (el.config?.['options'] as Record<string, unknown>) ?? {},
        });
      }
    }
  }
  return out;
}

const TABLES = seedTables();

describe('Ab-Werk-Vorlagen: Bündel und Element-Configs', () => {
  it('parses every seeded bundle as a template, and in every language as an app bundle', () => {
    for (const bundle of BUNDLES) {
      const res = templateBundleSchema.safeParse(bundle.raw);
      expect(res.success, `${bundle.name}: ${JSON.stringify(res.error?.issues)}`).toBe(true);
      for (const sprache of SPRACHEN) {
        const app = appBundleSchema.safeParse(
          localizeTemplateData(bundle.raw as Record<string, unknown>, sprache)
        );
        expect(app.success, `${bundle.name}/${sprache}: ${JSON.stringify(app.error?.issues)}`).toBe(
          true
        );
      }
    }
  });

  it('validates every element config that has a strict schema', () => {
    for (const bundle of BUNDLES) {
      for (const page of bundle.pages) {
        for (const el of page.elements ?? []) {
          const schema = ELEMENT_CONFIG_SCHEMAS[el.element_type];
          if (!schema) continue;
          for (const sprache of SPRACHEN) {
            const res = schema.safeParse(localizeDeep(el.config ?? {}, sprache));
            expect(
              res.success,
              `${bundle.name}/${page.slug}/${el.element_type}/${sprache}: ${JSON.stringify(res.error?.issues)}`
            ).toBe(true);
          }
        }
      }
    }
  });

  it('uses only known data-source types', () => {
    for (const bundle of BUNDLES) {
      for (const page of bundle.pages) {
        for (const el of page.elements ?? []) {
          const type = el.data_source?.['type'];
          if (type === undefined) continue;
          expect(DATA_SOURCE_TYPES, `${bundle.name}/${page.slug}`).toContain(type);
        }
      }
    }
  });

  it('points every record data source at a collection the bundle declares', () => {
    for (const bundle of BUNDLES) {
      const declared = new Set([
        ...((bundle.raw as { recordSchemas?: { collection: string }[] }).recordSchemas ?? []).map(
          (s) => s.collection
        ),
        ...((bundle.raw as { sampleRecords?: { collection: string }[] }).sampleRecords ?? []).map(
          (s) => s.collection
        ),
      ]);
      for (const page of bundle.pages) {
        for (const el of page.elements ?? []) {
          if (el.data_source?.['type'] !== 'record') continue;
          const collection = el.data_source['collection'] as string;
          // A template that points to a collection that it does not bring along delivers
          // an empty table on first opening — exactly the effect that ADR 0067 eliminates.
          expect(declared, `${bundle.name}/${page.slug}: "${collection}"`).toContain(collection);
        }
      }
    }
  });

  it('gives record-form elements a collection the bundle declares', () => {
    for (const bundle of BUNDLES) {
      const declared = new Set(
        ((bundle.raw as { recordSchemas?: { collection: string }[] }).recordSchemas ?? []).map(
          (s) => s.collection
        )
      );
      for (const page of bundle.pages) {
        for (const el of page.elements ?? []) {
          if (el.element_type !== 'record-form') continue;
          // A form with its own fields that writes via its action needs no schema
          // (cooling log in the village shop: device as a choice, the recorder sets the action).
          const eigeneFelder =
            Array.isArray(el.config?.['fields']) && el.config['fields'].length > 0;
          if (eigeneFelder && typeof el.config?.['_submitActionName'] === 'string') continue;
          const collection = el.config?.['collection'] as string | undefined;
          expect(typeof collection, `${bundle.name}/${page.slug}`).toBe('string');
          // Without a schema the form would have no fields to render.
          expect(declared, `${bundle.name}/${page.slug}: "${collection}"`).toContain(collection);
        }
      }
    }
  });

  it('references only existing elements from every layout', () => {
    for (const bundle of BUNDLES) {
      for (const page of bundle.pages) {
        const layouts = (page as { layouts?: Record<string, { items?: { elementId: number }[] }> })
          .layouts;
        for (const layout of Object.values(layouts ?? {})) {
          for (const item of layout.items ?? []) {
            // In the bundle `elementId` is the index in `page.elements`.
            expect(
              page.elements[item.elementId],
              `${bundle.name}/${page.slug}: Layout zeigt auf Element ${item.elementId}`
            ).toBeDefined();
          }
        }
      }
    }
  });

  it('resolves every reloadRefs target to a ref_name on the same page', () => {
    for (const bundle of BUNDLES) {
      for (const page of bundle.pages) {
        const refs = new Set(
          (page.elements ?? [])
            .map((el) => (el as { ref_name?: string }).ref_name)
            .filter((r): r is string => typeof r === 'string')
        );
        for (const el of page.elements ?? []) {
          // List or comma text (ADR 0189), on the element and on the actions of a table.
          const options = el.config?.['options'] as Record<string, unknown> | undefined;
          const aktionen = [
            ...((options?.['rowActions'] as Record<string, unknown>[] | undefined) ?? []),
            ...((options?.['headerActions'] as Record<string, unknown>[] | undefined) ?? []),
          ];
          const angaben = [el.config?.['reloadRefs'], ...aktionen.map((a) => a['reloadRefs'])];
          const genannt = angaben.flatMap((r) =>
            Array.isArray(r) ? r.map(String) : typeof r === 'string' ? r.split(',') : []
          );
          for (const ref of genannt.map((r) => r.trim()).filter(Boolean)) {
            // A typo here silently reloads nothing after saving.
            expect(refs, `${bundle.name}/${page.slug}: reloadRefs "${ref}"`).toContain(ref);
          }
        }
      }
    }
  });
});

describe('Ab-Werk-Vorlagen: Tabellen-Konfiguration', () => {
  it('finds seeded tables at all (the test would be vacuously green otherwise)', () => {
    expect(TABLES.length).toBeGreaterThan(0);
  });

  it('uses only row-format operators the renderer knows', () => {
    for (const t of TABLES) {
      const rules = (t.options['rowFormat'] as { op?: string }[] | undefined) ?? [];
      for (const rule of rules) {
        expect(ROW_FORMAT_OPS, `${t.template}: op "${rule.op}"`).toContain(rule.op);
      }
    }
  });

  it('uses only row-format styles the preset map defines', () => {
    for (const t of TABLES) {
      const rules = (t.options['rowFormat'] as { style?: string }[] | undefined) ?? [];
      for (const rule of rules) {
        if (rule.style === undefined) continue;
        expect(Object.keys(ROW_FORMAT_STYLES), `${t.template}: style "${rule.style}"`).toContain(
          rule.style
        );
      }
    }
  });

  it('declares column filters as `filter: { type }`, never as a string `headerFilter`', () => {
    for (const t of TABLES) {
      for (const col of t.columns) {
        // `headerFilter` is the boolean short form — a string there is the classic mistake.
        if ('headerFilter' in col) {
          expect(typeof col['headerFilter'], `${t.template}.${String(col['field'])}`).toBe(
            'boolean'
          );
        }
        const filter = col['filter'] as { type?: string } | undefined;
        if (filter) {
          expect(FILTER_TYPES, `${t.template}.${String(col['field'])}`).toContain(filter.type);
        }
      }
    }
  });

  it('declares footer aggregates as `footer`, with a known kind', () => {
    for (const t of TABLES) {
      for (const col of t.columns) {
        expect(col, `${t.template}.${String(col['field'])}`).not.toHaveProperty('footerAggregate');
        if (col['footer'] !== undefined) {
          expect(AGGREGATES, `${t.template}.${String(col['field'])}`).toContain(col['footer']);
        }
      }
    }
  });

  it('uses only formatter types the renderer implements', () => {
    for (const t of TABLES) {
      for (const col of t.columns) {
        const fmt = col['formatter'] as { type?: string } | undefined;
        if (!fmt) continue;
        expect(FORMATTER_TYPES, `${t.template}.${String(col['field'])}: "${fmt.type}"`).toContain(
          fmt.type
        );
      }
    }
  });

  it('gives every column a field and a title (a column without either renders empty)', () => {
    for (const t of TABLES) {
      for (const col of t.columns) {
        expect(typeof col['field'], t.template).toBe('string');
        for (const sprache of SPRACHEN) {
          expect(typeof localizeDeep(col['title'], sprache), `${t.template}/${sprache}`).toBe(
            'string'
          );
        }
      }
    }
  });
});
