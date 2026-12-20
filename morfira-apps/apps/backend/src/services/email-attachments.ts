import type { EmailAttachmentSpec } from '@morfira/zod-schemas';

import { fileFromVars, type FileEnvelope } from './file-envelope.js';

/**
 * Attachments of the `send_email` step (ADR 0313) — one resolution for action **and** workflow.
 *
 * The step only names **where** a file comes from (stored resource, variable, export of this
 * run); here it becomes what the mail transport needs. The engines only pass in their access:
 * the action loads resources on its run transaction and has exports, the workflow loads from its
 * target app and has none.
 */

/** Upper limit of all attachments of a mail together. Many mail servers accept around 20–25 MB. */
export const MAX_EMAIL_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** An attachment as nodemailer expects it. */
export interface MailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
  /** Checksum of the stored resource, if it comes from there (ADR 0319). */
  sha256?: string | null;
}

export interface AttachmentSources {
  vars: Record<string, unknown>;
  /** Token resolution in the context of the run (resource id, file name). */
  resolve: (template: string) => string;
  /** Loads a stored file; if it is missing, the run has no app from which it may load. */
  loadResource?: (resourceId: number) => Promise<FileEnvelope>;
  /** The exports of this run — only in an action. */
  artifacts?: ReadonlyArray<{ filename: string; mimeType: string; base64: string }>;
  /** Name of the step in error messages — the same resolution serves `send_email` and `e_invoice`. */
  step?: string;
}

/**
 * The name in the attachment: without path and control characters. Umlauts stay — nodemailer encodes them per
 * RFC 2231, and "Prüfbericht.pdf" should be called that at the customer's.
 */
// eslint-disable-next-line no-control-regex
const UNSAFE_FILENAME_CHARS = /[\u0000-\u001f\u007f/\\]/g;

export function mailFilename(name: string): string {
  const clean = name.replace(UNSAFE_FILENAME_CHARS, '_').trim().slice(0, 150);
  return clean || 'anhang';
}

async function loadOne(spec: EmailAttachmentSpec, src: AttachmentSources): Promise<FileEnvelope> {
  const step = src.step ?? 'send_email';
  switch (spec.source) {
    case 'resource': {
      if (!src.loadResource) {
        throw new Error(`${step}: a resource attachment needs the app it belongs to (targetAppId)`);
      }
      const idStr = src.resolve(spec.resourceId);
      const id = Number(idStr);
      if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`${step}: attachment resourceId '${idStr}' is not a valid resource id`);
      }
      return src.loadResource(id);
    }
    case 'var':
      return fileFromVars(src.vars, spec.sourceKey, step);
    case 'artifact': {
      const artifacts = src.artifacts ?? [];
      if (artifacts.length === 0) {
        throw new Error(`${step}: no export in this run to attach (run an export step first)`);
      }
      const index = spec.artifactIndex ?? artifacts.length - 1;
      const artifact = artifacts[index];
      if (!artifact) throw new Error(`${step}: no export at index ${index}`);
      return {
        bytes: Buffer.from(artifact.base64, 'base64'),
        mimeType: artifact.mimeType,
        filename: artifact.filename,
      };
    }
  }
}

/** Resolves the attachments in their order; throws on a missing source or too large a size. */
export async function resolveEmailAttachments(
  specs: readonly EmailAttachmentSpec[],
  src: AttachmentSources
): Promise<MailAttachment[]> {
  const step = src.step ?? 'send_email';
  const out: MailAttachment[] = [];
  let total = 0;
  for (const spec of specs) {
    const file = await loadOne(spec, src);
    if (file.bytes.length === 0) {
      throw new Error(`${step}: attachment '${file.filename}' is empty`);
    }
    total += file.bytes.length;
    if (total > MAX_EMAIL_ATTACHMENT_BYTES) {
      throw new Error(`${step}: attachments exceed ${MAX_EMAIL_ATTACHMENT_BYTES} bytes in total`);
    }
    out.push({
      filename: mailFilename(spec.filename ? src.resolve(spec.filename) : file.filename),
      contentType: file.mimeType || 'application/octet-stream',
      content: file.bytes,
      ...(file.sha256 !== undefined ? { sha256: file.sha256 } : {}),
    });
  }
  return out;
}
