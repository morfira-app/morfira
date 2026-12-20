// ── Entry points whose permission an element offers (ADR 0331) ────────────────────────────────
// Three routes named no element at all until now: a report could be rendered with any ID of the app,
// an image fetched via any HTTP connector of the app, a note attachment via any connector
// whose name one knows. After “die Seite ist die Berechtigung” (the page is the permission) (E3b): what is allowed is what an
// element of a page that the caller may see offers — the report via `pdf-preview`, the
// image via `image`, the attachment via `note-editor`. Global admins are not even checked by the route.

import { AppError } from '../../middleware/error-handler.js';
import { elementeDerSeiten } from './elemente.js';
import type { Seitensicht } from './sichtbar.js';

async function bietetAn(
  appId: number,
  sicht: Seitensicht,
  typ: string,
  passt: (config: Record<string, unknown>) => boolean
): Promise<boolean> {
  return (await elementeDerSeiten(appId, sicht, [typ])).some((e) => passt(e.config));
}

/** A report is rendered by whoever sees a page whose `pdf-preview` shows it. */
export async function assertBerichtAufSeite(
  appId: number,
  reportId: number,
  sicht: Seitensicht
): Promise<void> {
  if (!(await bietetAn(appId, sicht, 'pdf-preview', (c) => Number(c['reportId']) === reportId))) {
    throw new AppError(403, 'FORBIDDEN', 'No page you may see shows this report').withMessageKey(
      'serverErrors.angebote.report'
    );
  }
}

/** Images via an HTTP connector are fetched by whoever sees a page whose `image` names it. */
export async function assertBildConnectorAufSeite(
  appId: number,
  connectorId: number,
  sicht: Seitensicht
): Promise<void> {
  const nennt = (c: Record<string, unknown>) => Number(c['imageConnectorId']) === connectorId;
  if (!(await bietetAn(appId, sicht, 'image', nennt))) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'No page you may see shows images through this connector'
    ).withMessageKey('serverErrors.angebote.imageConnector');
  }
}

/** Note attachments via a connector, if a `note-editor` or `notebook` of a visible page names it. */
export async function assertAnhangConnectorAufSeite(
  appId: number,
  connectorName: string,
  sicht: Seitensicht
): Promise<void> {
  const nennt = (c: Record<string, unknown>) => c['attachmentConnector'] === connectorName;
  // The notebook (ADR 0385) offers attachments just like the note editor — with the same specification.
  if (
    !(await bietetAn(appId, sicht, 'note-editor', nennt)) &&
    !(await bietetAn(appId, sicht, 'notebook', nennt))
  ) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'No page you may see offers attachments through this connector'
    ).withMessageKey('serverErrors.angebote.attachmentConnector');
  }
}
