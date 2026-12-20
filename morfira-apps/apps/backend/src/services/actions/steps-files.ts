import { resolveTokens } from '@morfira/token-resolver';

import {
  parseSourceFromValue,
  parseSourceToRows,
  readVarPath,
  seedRecordsToRows,
  type ParseSource,
} from '../file-parsers/parse-source.js';
import { importRecordsOnClient, parseFile } from '../file-parsers/service.js';
import { fileFromVars } from '../file-envelope.js';
import { loadResourceBytes, storeGeneratedResource } from '../resource-storage.js';
import { extractHtmlRows } from './html-extract.js';
import { registerStep } from './registry.js';
import type {
  HtmlExtractStep,
  ImportFileStep,
  ParseFileStep,
  SaveResourceStep,
} from './step-types.js';
import type { ExportArtifact, StepContext } from './types.js';

/**
 * File/resource step handlers: the bridge between the action and the file parser seam (rule 15g) or
 * the server file storage (R5). `parse_file` reads a file into rows in the variables,
 * `import_file` loads file text from `${vars.sourceKey}` into a record collection (on the
 * run transaction client — commits only with the action); `save_resource` persists a previously
 * generated export artifact into `application_resource`.
 */

/** Resolve action vars into the token tree before a step so `${vars.*}` is current. */
function syncVars(ctx: StepContext): void {
  ctx.context.vars = ctx.vars;
}

// ── parse_file ─────────────────────────────────────────────────────────────────
/** Where the content comes from: from a variable or from a stored resource. */
async function resolveParseSource(step: ParseFileStep, ctx: StepContext): Promise<ParseSource> {
  if (step.resourceId) {
    const idStr = resolveTokens(step.resourceId, ctx.context, ctx.isAdmin);
    const id = Number(idStr);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`parse_file: resourceId '${idStr}' is not a valid resource id`);
    }
    const doc = await loadResourceBytes(ctx.client, ctx.context.app.APP_ID, id);
    return { kind: 'bytes', bytes: doc.bytes };
  }
  if (!step.sourceKey) throw new Error('parse_file: either sourceKey or resourceId must be set');
  const source = parseSourceFromValue(readVarPath(ctx.vars, step.sourceKey));
  if (!source) {
    throw new Error(
      `parse_file: vars.${step.sourceKey} is neither file content nor a { base64 } object`
    );
  }
  return source;
}

registerStep<ParseFileStep>('parse_file', async (step, ctx) => {
  syncVars(ctx);
  const source = await resolveParseSource(step, ctx);
  // Reading happens in a test run too: the step writes nothing, and exactly the read error (wrong
  // delimiter, header row off) is what a test run is meant to show.
  const rows = seedRecordsToRows(await parseSourceToRows(step.format, source, step.options));
  return { output: { format: step.format, rows: rows.length }, value: rows };
});

// ── html_extract ───────────────────────────────────────────────────────────────
registerStep<HtmlExtractStep>('html_extract', async (step, ctx) => {
  syncVars(ctx);
  const source = parseSourceFromValue(readVarPath(ctx.vars, step.sourceKey));
  if (!source) {
    throw new Error(`html_extract: vars.${step.sourceKey} carries no HTML`);
  }
  const html = source.kind === 'text' ? source.text : source.bytes.toString('utf8');
  const rows = extractHtmlRows({
    html,
    ...(step.rowSelector ? { rowSelector: step.rowSelector } : {}),
    fields: step.fields,
    ...(step.baseUrl ? { baseUrl: resolveTokens(step.baseUrl, ctx.context, ctx.isAdmin) } : {}),
  });
  return { output: { rows: rows.length }, value: rows };
});

// ── import_file ────────────────────────────────────────────────────────────────
registerStep<ImportFileStep>('import_file', async (step, ctx) => {
  syncVars(ctx);
  const collection = resolveTokens(step.collection, ctx.context, ctx.isAdmin);
  const raw = ctx.vars[step.sourceKey];
  if (typeof raw !== 'string') {
    throw new Error(`import_file: vars.${step.sourceKey} is not a string of file text`);
  }
  const opts = {
    ...(step.keyField ? { keyField: step.keyField } : {}),
    ...(step.options ? { formatOptions: step.options } : {}),
  };

  if (ctx.dryRun) {
    // Parse only (no DB write) so the dry-run still surfaces a parse error / the record count.
    const records = await parseFile(step.format, raw, opts.formatOptions);
    return {
      output: { would: 'import_file', collection, format: step.format, records: records.length },
    };
  }

  // Without `mode` it stays with replacing (ADR 0077): the step has always had this behavior, and the
  // new default `upsert` applies only at the admin endpoint. `resultKey` still gets the **number**
  // — an action that computes with it should not suddenly find an object.
  const outcome = await importRecordsOnClient(
    ctx.client,
    ctx.context.app.APP_ID,
    collection,
    step.format,
    raw,
    opts
  );
  const count = outcome.created + outcome.updated;
  return { output: { collection, records: count }, value: count };
});

// ── save_resource ──────────────────────────────────────────────────────────────
function pickArtifact(step: SaveResourceStep, ctx: StepContext): ExportArtifact {
  if (ctx.artifacts.length === 0) {
    throw new Error('save_resource: no export artifact in this run (run an export step first)');
  }
  const index = step.artifactIndex ?? ctx.artifacts.length - 1;
  const artifact = ctx.artifacts[index];
  if (!artifact) throw new Error(`save_resource: no artifact at index ${index}`);
  return artifact;
}

function envelopeAsArtifact(sourceKey: string, ctx: StepContext): ExportArtifact {
  const file = fileFromVars(ctx.vars, sourceKey, 'save_resource');
  return {
    filename: file.filename,
    mimeType: file.mimeType,
    base64: file.bytes.toString('base64'),
  };
}

registerStep<SaveResourceStep>('save_resource', async (step, ctx) => {
  syncVars(ctx);
  // A file envelope from the variables (as in the workflow) or an export of this run.
  const artifact = step.sourceKey
    ? envelopeAsArtifact(step.sourceKey, ctx)
    : pickArtifact(step, ctx);

  const filename = step.filename
    ? resolveTokens(step.filename, ctx.context, ctx.isAdmin)
    : artifact.filename;
  const appId = ctx.context.app.APP_ID;

  if (ctx.dryRun) {
    return { output: { would: 'save_resource', filename, mimeType: artifact.mimeType } };
  }

  // The same storage path as in the workflow (ADR 0313). The bytes land in storage immediately, the row on
  // the run transaction — a rolled-back run leaves a file without a row (tolerated).
  const out = await storeGeneratedResource(ctx.client, {
    appId,
    filename,
    mimeType: artifact.mimeType,
    bytes: Buffer.from(artifact.base64, 'base64'),
    createdBy: String(ctx.context.user.USERNAME),
    retainYears: step.retainYears,
  });
  return { output: out };
});
