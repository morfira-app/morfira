import { readVarPath } from './var-path.js';

/** A file as it travels between the steps of a run. */
export interface FileEnvelope {
  bytes: Buffer;
  mimeType: string;
  filename: string;
  /** Checksum at storing time — only for a stored resource (migration 210, ADR 0319). */
  sha256?: string | null;
}

/**
 * The file envelope `{ base64, mimeType, filename }` from `${vars.<sourceKey>}` (dot paths allowed).
 *
 * This shape is delivered by `render_report` in the workflow, `load_resource` and `http_request`
 * with `responseAs: base64` — the document steps have long read it. Anyone who wants to **pass a
 * file on** (`save_resource` in the workflow, a mail attachment from a variable) needs the same
 * reading and a message that names the step instead of an empty attachment. The type is required:
 * without it one could neither decide whether the file may be stored nor how a mail program opens it.
 */
export function fileFromVars(
  vars: Record<string, unknown>,
  sourceKey: string,
  step: string
): FileEnvelope {
  const raw = readVarPath(vars, sourceKey);
  if (raw === null || typeof raw !== 'object') {
    throw new Error(`${step}: vars.${sourceKey} carries no file ({ base64, mimeType, filename })`);
  }
  const doc = raw as { base64?: unknown; mimeType?: unknown; filename?: unknown };
  if (typeof doc.base64 !== 'string') {
    throw new Error(`${step}: vars.${sourceKey} has no base64 content`);
  }
  if (typeof doc.mimeType !== 'string' || doc.mimeType.trim() === '') {
    throw new Error(`${step}: vars.${sourceKey} carries no mimeType`);
  }
  const lastPart = sourceKey.split('.').pop() ?? sourceKey;
  return {
    bytes: Buffer.from(doc.base64, 'base64'),
    mimeType: (doc.mimeType.split(';')[0] ?? '').trim().toLowerCase(),
    filename: typeof doc.filename === 'string' && doc.filename.trim() ? doc.filename : lastPart,
  };
}
