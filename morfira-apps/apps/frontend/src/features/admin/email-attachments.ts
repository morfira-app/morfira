/**
 * Attachments of the `send_email` step in the editor (ADR 0313) — one model for the action **and** the
 * workflow editor. Per row the source and a reference: for `resource` the resource id
 * (token-capable), for `var` the variable path of the file envelope, for `artifact` the index of an
 * export of this run (empty = the most recently generated).
 */
export type EmailAttachmentSource = 'resource' | 'var' | 'artifact';

export interface EditableEmailAttachment {
  source: EmailAttachmentSource;
  ref: string;
  filename: string;
}

const SOURCES: readonly EmailAttachmentSource[] = ['resource', 'var', 'artifact'];

function isSource(v: unknown): v is EmailAttachmentSource {
  return typeof v === 'string' && (SOURCES as readonly string[]).includes(v);
}

/** Saved attachments → editor rows; unknown things drop out instead of bursting the editor. */
export function attachmentsFromRaw(raw: unknown): EditableEmailAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: EditableEmailAttachment[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    if (!isSource(a['source'])) continue;
    const ref =
      a['source'] === 'resource'
        ? a['resourceId']
        : a['source'] === 'var'
          ? a['sourceKey']
          : a['artifactIndex'];
    out.push({
      source: a['source'],
      ref: ref === undefined || ref === null ? '' : String(ref),
      filename: typeof a['filename'] === 'string' ? a['filename'] : '',
    });
  }
  return out;
}

/**
 * Editor rows → saved shape. A row without a reference is dropped — except for the export, where
 * “empty” means the most recently generated. Without rows there is no field, so that a step without attachments is
 * saved the same way as before.
 */
export function attachmentsToPayload(
  list: readonly EditableEmailAttachment[]
): Array<Record<string, unknown>> | undefined {
  const out: Array<Record<string, unknown>> = [];
  for (const a of list) {
    const ref = a.ref.trim();
    const name = a.filename.trim() ? { filename: a.filename.trim() } : {};
    if (a.source === 'resource' && ref) out.push({ source: 'resource', resourceId: ref, ...name });
    if (a.source === 'var' && ref) out.push({ source: 'var', sourceKey: ref, ...name });
    if (a.source === 'artifact') {
      out.push({ source: 'artifact', ...(ref ? { artifactIndex: Number(ref) } : {}), ...name });
    }
  }
  return out.length > 0 ? out : undefined;
}
