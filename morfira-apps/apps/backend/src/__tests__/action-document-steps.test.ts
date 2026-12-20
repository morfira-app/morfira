import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import {
  aiVisionExtractStepSchema,
  loadResourceStepSchema,
  ocrExtractStepSchema,
} from '@morfira/zod-schemas';

/**
 * Document steps (ADR 0033). The OCR path (tesseract.js / pdf-parse) and the vision path
 * (LLM) are mocked — what is tested is the step wiring: load bytes, choose the right extractor,
 * store the result under `resultKey`, no OCR/LLM call in dry-run.
 */
const createChatMessageMock = vi.fn();
const loadResourceBytesMock = vi.fn();
const recognizeMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createChatMessage: createChatMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../services/resource-storage.js', () => ({
  loadResourceBytes: loadResourceBytesMock,
}));
vi.mock('tesseract.js', () => ({ default: { recognize: recognizeMock } }));
vi.mock('pdf-parse', () => ({
  PDFParse: class {
    async getText() {
      return { text: 'Aus der Textebene', pages: [] };
    }
    async destroy() {
      /* no-op */
    }
  },
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-documents.js'); // registers the handlers
const { runStep } = await import('./helpers/run-step.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

function makeCtx(vars: Record<string, unknown>, dryRun = false): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun,
    signal: new AbortController().signal,
    client: undefined as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

beforeEach(() => {
  createChatMessageMock.mockReset();
  loadResourceBytesMock.mockReset();
  recognizeMock.mockReset();
});

describe('load_resource (ADR 0033)', () => {
  it('loads the resource bytes as base64 into vars', async () => {
    loadResourceBytesMock.mockResolvedValueOnce({
      bytes: Buffer.from('hello'),
      mimeType: 'image/png',
      filename: 'scan.png',
    });
    const ctx = makeCtx({});
    const step = loadResourceStepSchema.parse({
      type: 'load_resource',
      resourceId: '7',
      resultKey: 'doc',
    });
    await runStep(step, ctx);
    expect(loadResourceBytesMock).toHaveBeenCalledWith(ctx.client, 1, 7);
    expect(ctx.vars['doc']).toEqual({
      base64: Buffer.from('hello').toString('base64'),
      mimeType: 'image/png',
      filename: 'scan.png',
    });
  });
});

describe('ocr_extract (ADR 0033)', () => {
  it('runs Tesseract for an image resource', async () => {
    loadResourceBytesMock.mockResolvedValueOnce({
      bytes: Buffer.from('imgbytes'),
      mimeType: 'image/png',
      filename: 'scan.png',
    });
    recognizeMock.mockResolvedValueOnce({ data: { text: 'Erkannter Text' } });
    const ctx = makeCtx({});
    const step = ocrExtractStepSchema.parse({
      type: 'ocr_extract',
      resourceId: '7',
      resultKey: 'text',
      languages: ['deu'],
    });
    await runStep(step, ctx);
    expect(recognizeMock).toHaveBeenCalledWith(expect.any(Buffer), 'deu', expect.anything());
    expect(ctx.vars['text']).toBe('Erkannter Text');
  });

  it('reads the text layer for a digital PDF', async () => {
    loadResourceBytesMock.mockResolvedValueOnce({
      bytes: Buffer.from('%PDF-1.7'),
      mimeType: 'application/pdf',
      filename: 'doc.pdf',
    });
    const ctx = makeCtx({});
    const step = ocrExtractStepSchema.parse({
      type: 'ocr_extract',
      resourceId: '7',
      resultKey: 'text',
    });
    await runStep(step, ctx);
    expect(recognizeMock).not.toHaveBeenCalled();
    expect(ctx.vars['text']).toBe('Aus der Textebene');
  });

  it('does not run OCR in dry-run', async () => {
    const ctx = makeCtx({}, true);
    const step = ocrExtractStepSchema.parse({
      type: 'ocr_extract',
      resourceId: '7',
      resultKey: 'text',
    });
    const out = (await runStep(step, ctx)).output as { would: string };
    expect(loadResourceBytesMock).not.toHaveBeenCalled();
    expect(recognizeMock).not.toHaveBeenCalled();
    expect(out.would).toBe('ocr_extract');
  });
});

describe('ai_vision_extract (ADR 0033)', () => {
  it('sends a document block and merges the parsed JSON fields', async () => {
    loadResourceBytesMock.mockResolvedValueOnce({
      bytes: Buffer.from('%PDF-1.7'),
      mimeType: 'application/pdf',
      filename: 'invoice.pdf',
    });
    createChatMessageMock.mockResolvedValueOnce({
      text: '{ "rechnungsnummer": "R-42", "betrag": 99.5 }',
    });
    const ctx = makeCtx({});
    const step = aiVisionExtractStepSchema.parse({
      type: 'ai_vision_extract',
      resourceId: '7',
      resultKey: 'fields',
      schema: { rechnungsnummer: 'string', betrag: 'number' },
    });
    await runStep(step, ctx);

    const params = createChatMessageMock.mock.calls[0]![0] as {
      messages: Array<{ content: Array<{ type: string }> }>;
    };
    const blockTypes = params.messages[0]!.content.map((b) => b.type);
    expect(blockTypes).toContain('document');
    expect(ctx.vars['fields']).toEqual({ rechnungsnummer: 'R-42', betrag: 99.5 });
  });

  it('does not call the LLM in dry-run', async () => {
    const ctx = makeCtx({}, true);
    const step = aiVisionExtractStepSchema.parse({
      type: 'ai_vision_extract',
      resourceId: '7',
      resultKey: 'fields',
      schema: { foo: 'string' },
    });
    const out = (await runStep(step, ctx)).output as {
      would: string;
    };
    expect(createChatMessageMock).not.toHaveBeenCalled();
    expect(out.would).toBe('ai_vision_extract');
  });
});
