// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { ZodType } from 'zod';

import { actionStepSchema } from '../action.js';
import { workflowStepSchema } from '../workflow.js';
import { reportBlockSchema } from '../report.js';
import { dataSourceSchema } from '../data-source.js';
import {
  tableConfigSchema,
  chartConfigSchema,
  kpiConfigSchema,
  buttonConfigSchema,
  textConfigSchema,
  gaugeConfigSchema,
  progressConfigSchema,
  statusConfigSchema,
  linkConfigSchema,
  pageHeaderConfigSchema,
  htmlConfigSchema,
  formConfigSchema,
  sqlEditorConfigSchema,
  sqlBuilderConfigSchema,
  iframeConfigSchema,
} from '../element-configs.js';

/**
 * Example guard for the help system (ADR 0060): every ```json block in the canonical
 * help files docs/help/<category>/<type>.md must (1) parse and (2) — if it is an object with
 * a `type` of the respective category — validate against the corresponding Zod schema.
 * That way doc examples can no longer silently drift away from the schemas; deliberately
 * incomplete/illustrative snippets are to be marked as ```jsonc (they are ignored here).
 * The test lives in zod-schemas because schema changes originate here — the fix (schema OR
 * docs) belongs in the same work step. cwd = packages/zod-schemas → repo root two levels up.
 */
const HELP_DIR = resolve(process.cwd(), '..', '..', 'docs', 'help');

/** Category union: objects with a matching `type` are validated strictly. */
const CATEGORY_SCHEMAS: Record<string, ZodType> = {
  action_step: actionStepSchema,
  workflow_step: workflowStepSchema,
  report_block: reportBlockSchema,
};

/** Element types with a strict config schema (element-configs.ts) — the rest checks only the basic shape. */
const ELEMENT_CONFIG_SCHEMAS: Record<string, ZodType> = {
  table: tableConfigSchema,
  chart: chartConfigSchema,
  kpi: kpiConfigSchema,
  button: buttonConfigSchema,
  text: textConfigSchema,
  gauge: gaugeConfigSchema,
  progress: progressConfigSchema,
  status: statusConfigSchema,
  link: linkConfigSchema,
  'page-header': pageHeaderConfigSchema,
  html: htmlConfigSchema,
  form: formConfigSchema,
  'sql-editor': sqlEditorConfigSchema,
  'sql-builder': sqlBuilderConfigSchema,
  iframe: iframeConfigSchema,
};

const DATA_SOURCE_TYPES = new Set(['sql', 'external', 'static', 'api', 'record']);

interface JsonBlock {
  /** 1-based line of the ```json marker (for error messages). */
  line: number;
  raw: string;
}

function jsonBlocks(md: string): JsonBlock[] {
  const out: JsonBlock[] = [];
  const re = /```json\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    out.push({ line: md.slice(0, m.index).split('\n').length, raw: m[1]! });
  }
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Collect all validation errors of a document (one assertion per file, everything visible). */
function validateDoc(
  category: string,
  typeKey: string,
  md: string,
  knownTypes: Set<string>
): string[] {
  const errors: string[] = [];
  for (const block of jsonBlocks(md)) {
    const at = `${category}/${typeKey}.md:${block.line}`;
    let value: unknown;
    try {
      value = JSON.parse(block.raw);
    } catch (err) {
      errors.push(
        `${at} — kein valides JSON (illustrative Snippets als \`\`\`jsonc markieren): ${String(err)}`
      );
      continue;
    }
    if (!isRecord(value) || typeof value['type'] !== 'string') continue; // reine Werte/Arrays: Parse-Pflicht genuegt
    const type = value['type'];

    if (category === 'element') {
      if (knownTypes.has(type)) {
        if ('config' in value && !isRecord(value['config'])) {
          errors.push(`${at} — Element-\`config\` muss ein Objekt sein`);
          continue;
        }
        const configSchema = ELEMENT_CONFIG_SCHEMAS[type];
        if (configSchema && isRecord(value['config'])) {
          const r = configSchema.safeParse(value['config']);
          if (!r.success) errors.push(`${at} — config verletzt ${type}-Schema: ${r.error.message}`);
        }
        // `data_source` is the column name of the database; `add_element` expects `dataSource` and
        // silently ignores the other key — a copied example stood there without a source
        // (ADR 0308, zwei Kalender-Beispiele).
        if ('data_source' in value) {
          errors.push(
            `${at} — \`data_source\` statt \`dataSource\` (add_element liest nur dataSource)`
          );
        }
        if ('dataSource' in value) {
          const r = dataSourceSchema.safeParse(value['dataSource']);
          if (!r.success) errors.push(`${at} — dataSource invalide: ${r.error.message}`);
        }
      } else if (DATA_SOURCE_TYPES.has(type)) {
        const r = dataSourceSchema.safeParse(value);
        if (!r.success) errors.push(`${at} — dataSource-Beispiel invalide: ${r.error.message}`);
      }
      continue;
    }

    const schema = CATEGORY_SCHEMAS[category];
    if (schema && knownTypes.has(type)) {
      const r = schema.safeParse(value);
      if (!r.success) errors.push(`${at} — verletzt ${category}-Schema: ${r.error.message}`);
    }
  }
  return errors;
}

// German in the root, English in `en/` (Mehrsprachigkeit AP6) — the examples of both must hold.
const LANGUAGE_RUNS: Array<[string, string, typeof it]> = [
  ['de', HELP_DIR, it],
  ['en', join(HELP_DIR, 'en'), it],
];

describe.each(LANGUAGE_RUNS)(
  'Hilfe-Beispiele validieren gegen die Zod-Schemas (ADR 0060) — %s',
  (_lang, root, test) => {
    for (const category of ['element', 'action_step', 'workflow_step', 'report_block']) {
      test(`${category}: alle \`\`\`json-Bloecke parsen + validieren`, () => {
        const dir = join(root, category);
        const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
        expect(files.length).toBeGreaterThan(0);
        const knownTypes = new Set(files.map((f) => f.replace(/\.md$/, '')));
        const errors = files.flatMap((f) =>
          validateDoc(
            category,
            f.replace(/\.md$/, ''),
            readFileSync(join(dir, f), 'utf8'),
            knownTypes
          )
        );
        expect(errors, errors.join('\n')).toEqual([]);
      });
    }
  }
);
