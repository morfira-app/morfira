import type { IntakeMessage } from './types.js';

/** A resource to be stored, derived from a message/file. */
export interface IntakeResource {
  kind: 'body' | 'attachment';
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

export interface IntakeToResourcesOptions {
  /**
   * Platform rule: under which type an attachment is stored, or `undefined` if its type
   * is not allowed (`attachmentMimeFor` — which also falls back to the extension for
   * `application/octet-stream`).
   */
  mimeFor: (mime: string, filename: string) => string | undefined;
  /** Optional, narrower allowlist per channel (subset of the platform rule). */
  mimeWhitelist?: string[];
}

/** An attachment that was **not** taken over — with a reason, so that nobody has to look for it. */
export interface SkippedAttachment {
  filename: string;
  mimeType: string;
  /** `type` = platform does not allow the type · `channel` = channel list · `size` = empty or too large. */
  reason: 'type' | 'channel' | 'size';
}

export interface IntakeMapping {
  resources: IntakeResource[];
  skipped: SkippedAttachment[];
}

/** Base MIME for the email body — deliberately `text/plain` (contained in the attachment allowlist). */
const BODY_MIME = 'text/plain';

/**
 * **Pure** mapping of a fetched message/file to resources to be stored: a non-empty
 * plain-text body becomes a `text/plain` resource, each attachment its own resource (for
 * file providers the body is empty and the file itself is the only “attachment”). Attachments run through
 * the platform rule (`mimeFor`) **and** an optional, narrower channel list. What drops out in the process
 * is listed in `skipped` — until ADR 0312 it dropped silently, and an XRechnung in the mailbox was simply
 * not there. No IO, no side effects — trivially testable.
 */
export function intakeToResources(msg: IntakeMessage, opts: IntakeToResourcesOptions): IntakeMapping {
  const resources: IntakeResource[] = [];
  const skipped: SkippedAttachment[] = [];

  const body = msg.text.trim();
  if (body.length > 0) {
    resources.push({
      kind: 'body',
      filename: bodyFilename(msg),
      mimeType: BODY_MIME,
      bytes: Buffer.from(msg.text, 'utf-8'),
    });
  }

  const narrow = opts.mimeWhitelist && opts.mimeWhitelist.length > 0 ? new Set(opts.mimeWhitelist) : null;
  for (const att of msg.attachments) {
    const mime = opts.mimeFor(att.mimeType, att.filename);
    if (!mime) {
      skipped.push({ filename: att.filename, mimeType: att.mimeType, reason: 'type' });
      continue;
    }
    if (narrow && !narrow.has(mime) && !narrow.has(att.mimeType)) {
      skipped.push({ filename: att.filename, mimeType: mime, reason: 'channel' });
      continue;
    }
    resources.push({
      kind: 'attachment',
      filename: att.filename && att.filename.trim() ? att.filename : `anhang${extForMime(mime)}`,
      mimeType: mime,
      bytes: att.bytes,
    });
  }

  return { resources, skipped };
}

/** Derivable, descriptive file name for the body — from the subject, otherwise “email”. */
function bodyFilename(msg: IntakeMessage): string {
  const subject = msg.subject.trim().replace(/[^\p{L}\p{N}\-_. ]/gu, '').slice(0, 80);
  return `${subject || 'email'}.txt`;
}

/** Minimal extension fallback when an attachment comes without a file name. */
function extForMime(mime: string): string {
  if (mime === 'application/pdf') return '.pdf';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'application/xml' || mime === 'text/xml') return '.xml';
  return '';
}
