import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { postHttpConnectorBytes } from '../http-connectors/service.js';
import { zugang } from './context.js';
import { folderInScope, relativeFolder, type NotebookCall } from './notebook.js';

/**
 * Store an email as a note (ADR 0525, Core ADR-090). Apps only passes the file through — reading,
 * assigning a title, detecting duplicates and storing attachments is done by Core, which owns them.
 */

/** Limit of the transport — the same as for an attachment; the actual limit is drawn by Core. */
export const MAIL_MAX_BYTES = 25 * 1024 * 1024;

export interface FiledMail {
  duplicate: boolean;
  note: { id: string; title: string; folder: string | null };
  attachments: string[];
  original: string | null;
  skipped: { name: string; reason: string }[];
}

/** A notebook at the place of work stores no emails: an email hangs on no record. */
function nurOhneAnker(call: NotebookCall): void {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'A notebook of a record cannot file mails');
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** The response from Core, with the folder relative to the scope — the way the element shows it (pure). */
export function filedMail(row: Record<string, unknown>, scope: string | null): FiledMail {
  const note = (row['note'] ?? {}) as Record<string, unknown>;
  const ordner = typeof note['folder'] === 'string' ? note['folder'] : null;
  return {
    duplicate: row['duplicate'] === true,
    note: {
      id: text(note['id']),
      title: text(note['title']),
      folder: relativeFolder(ordner, scope),
    },
    attachments: Array.isArray(row['attachments']) ? row['attachments'].map(String) : [],
    original: typeof row['original'] === 'string' ? row['original'] : null,
    skipped: Array.isArray(row['skipped'])
      ? (row['skipped'] as Record<string, unknown>[]).map((s) => ({
          name: text(s['name']),
          reason: text(s['reason']),
        }))
      : [],
  };
}

export async function fileNotebookMail(
  call: NotebookCall,
  bytes: Uint8Array,
  opts: { folder?: string | undefined; visibility: 'shared' | 'private'; filename: string }
): Promise<FiledMail> {
  nurOhneAnker(call);
  if (bytes.length === 0) throw new AppError(400, 'EMPTY_UPLOAD', 'Empty upload body');
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const ziel = folderInScope(opts.folder, call.scope) ?? '';
  const row = await postHttpConnectorBytes(
    call.appId,
    z.connectorId,
    '/api/v1/notes/mail',
    {
      collection: z.collection,
      folder: ziel,
      visibility: opts.visibility,
      filename: opts.filename.slice(0, 200),
      ...(call.scope ? { scope: call.scope } : {}),
    },
    bytes,
    'application/octet-stream',
    endUserHeaders()
  );
  return filedMail((row ?? {}) as Record<string, unknown>, call.scope);
}
