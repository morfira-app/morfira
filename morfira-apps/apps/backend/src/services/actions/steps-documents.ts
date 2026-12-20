import { resolveTokens } from '@morfira/token-resolver';

import { extractDocumentFields, extractDocumentText } from '../ai/document-extract.js';
import { readVarPath } from '../file-parsers/parse-source.js';
import { loadResourceBytes, type ResourceBytes } from '../resource-storage.js';
import { registerStep } from './registry.js';
import type { AiVisionExtractStep, LoadResourceStep, OcrExtractStep } from './step-types.js';
import type { StepContext } from './types.js';

/**
 * Which app the run comes from — also selects the LLM connection (migration 108): an app-owned
 * connection beats the global one. The `StepContext` carries no `appId`, but the ContextTree does.
 */
function stepScope(ctx: StepContext): { appId?: number } {
  const id = ctx.context.app['APP_ID'];
  return typeof id === 'number' && id > 0 ? { appId: id } : {};
}

/**
 * Document step handlers (ADR 0033): the bridge from the scanned document to data. `load_resource`
 * stores the bytes of an `application_resource` as base64 in the variables; `ocr_extract` extracts text via
 * the OCR engine; `ai_vision_extract` extracts structured fields via the vision model. Source
 * of the bytes is `resourceId` (stored resource) **or** `sourceKey` (base64 from `${vars.*}`).
 */

/** Resolve action vars into the token tree before a step so `${vars.*}` is current. */
function syncVars(ctx: StepContext): void {
  ctx.context.vars = ctx.vars;
}

/** Resolve the document bytes for a step: from a stored resource (`resourceId`) or base64 (`sourceKey`). */
async function resolveDocumentBytes(
  step: {
    resourceId?: string | undefined;
    sourceKey?: string | undefined;
    mimeType?: string | undefined;
  },
  ctx: StepContext
): Promise<ResourceBytes> {
  if (step.resourceId) {
    const idStr = resolveTokens(step.resourceId, ctx.context, ctx.isAdmin);
    const id = Number(idStr);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`document step: resourceId '${idStr}' is not a valid resource id`);
    }
    return loadResourceBytes(ctx.client, ctx.context.app.APP_ID, id);
  }
  if (step.sourceKey) {
    // `sourceKey` may name a subfield (`antwort.body`) — the response of a fetch comes as
    // `{ status, ok, body }`, and `body` could previously be reached only through an inserted
    // `set_variable`.
    const raw = readVarPath(ctx.vars, step.sourceKey);
    const explicitMime = step.mimeType
      ? resolveTokens(step.mimeType, ctx.context, ctx.isAdmin)
      : '';

    // The file envelope from `load_resource` / a base64 fetch: it brings its MIME type along,
    // and without this branch exactly the flow both steps are built for would fail.
    if (raw !== null && typeof raw === 'object') {
      const doc = raw as Partial<ResourceBytes> & { base64?: unknown; mimeType?: unknown };
      if (typeof doc.base64 === 'string') {
        const mimeType = explicitMime || (typeof doc.mimeType === 'string' ? doc.mimeType : '');
        if (!mimeType) throw new Error('document step: the source carries no mimeType');
        return {
          bytes: Buffer.from(doc.base64, 'base64'),
          mimeType,
          filename: typeof doc.filename === 'string' ? doc.filename : step.sourceKey,
        };
      }
    }

    if (typeof raw !== 'string') {
      throw new Error(
        `document step: vars.${step.sourceKey} is neither a base64 string nor a { base64 } object`
      );
    }
    if (!explicitMime) {
      throw new Error('document step: mimeType is required when reading from sourceKey');
    }
    return { bytes: Buffer.from(raw, 'base64'), mimeType: explicitMime, filename: step.sourceKey };
  }
  throw new Error('document step: either resourceId or sourceKey must be set');
}

// ── load_resource ────────────────────────────────────────────────────────────────
registerStep<LoadResourceStep>('load_resource', async (step, ctx) => {
  syncVars(ctx);
  const doc = await resolveDocumentBytes(step, ctx);
  return {
    output: { filename: doc.filename, mimeType: doc.mimeType, bytes: doc.bytes.length },
    value: { base64: doc.bytes.toString('base64'), mimeType: doc.mimeType, filename: doc.filename },
  };
});

// ── ocr_extract ──────────────────────────────────────────────────────────────────
registerStep<OcrExtractStep>('ocr_extract', async (step, ctx) => {
  syncVars(ctx);
  if (ctx.dryRun) return { output: { would: 'ocr_extract', resultKey: step.resultKey } };
  const doc = await resolveDocumentBytes(step, ctx);
  const ocrOpts: { languages?: string[]; blankThreshold?: number } = {};
  if (step.languages) ocrOpts.languages = step.languages;
  if (step.blankThreshold !== undefined) ocrOpts.blankThreshold = step.blankThreshold;
  const text = await extractDocumentText(doc.bytes, doc.mimeType, ocrOpts);
  return { output: { length: text.length, mimeType: doc.mimeType }, value: text };
});

// ── ai_vision_extract ──────────────────────────────────────────────────────────────
registerStep<AiVisionExtractStep>('ai_vision_extract', async (step, ctx) => {
  syncVars(ctx);
  if (ctx.dryRun)
    return { output: { would: 'ai_vision_extract', fields: Object.keys(step.schema) } };
  const doc = await resolveDocumentBytes(step, ctx);
  const prompt = step.prompt ? resolveTokens(step.prompt, ctx.context, ctx.isAdmin) : undefined;
  const fields = await extractDocumentFields(doc.bytes, doc.mimeType, {
    ...stepScope(ctx),
    schema: step.schema,
    ...(prompt ? { prompt } : {}),
    ...(step.model ? { model: step.model } : {}),
  });
  return { output: fields };
});
