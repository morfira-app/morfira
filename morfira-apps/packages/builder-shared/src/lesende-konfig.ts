/**
 * **The read configuration of an element** (ADR 0335).
 *
 * A page names in `meta.writeRoles` who writes through it; whoever may only read it gets every
 * element from the page load in this form. The server draws the boundary (write mask, actions and
 * workflow start skip a read-only page) — the read configuration makes sure the interface fits:
 * no draggable calendar, no row to create, no save button that only answers with 403.
 *
 * Two layers, both pure:
 *
 * 1. **General** — every field `actionId`/`…ActionId` and every standard action (`builtin`,
 *    `saveBuiltin`) is dropped; entries of a list that trigger a server action (`type:
 *    'run_action'` or `builtin`) are dropped entirely (row and header actions of the table). The same
 *    naming rule as `aktionsVerweise` on the server: a new element with a new action field is
 *    covered without further effort.
 * 2. **Per type** — what is not switched through action fields: calendar (`editable`, `onDayClick` —
 *    a click on a free day is a create handle), table (`editing`, `rowReorder`),
 *    spreadsheet (`editable`), button (`disabled` instead of a vanished action), and `readOnly`
 *    for the elements that write themselves (form, upload, workflow elements).
 *
 * Guard: `lesende-konfig.test.ts` — across all elements of all bundles the read configuration
 * offers the server nothing to write anymore.
 */

type Json = Record<string, unknown>;

const istObjekt = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const IST_AKTIONS_FELD = (k: string) => k === 'actionId' || /[a-z]ActionId$/.test(k);
const IST_STANDARD_AKTION = (k: string) => k === 'builtin' || k === 'saveBuiltin';

/** Does this list entry trigger a server action? */
function startetAktion(v: unknown): boolean {
  return (
    istObjekt(v) &&
    (v['type'] === 'run_action' || (typeof v['builtin'] === 'string' && v['builtin'] !== ''))
  );
}

/** Layer 1: remove action fields and action-triggering list entries (pure, copy). */
function ohneAktionen(wert: unknown, tiefe = 0): unknown {
  if (tiefe > 12) return wert;
  if (Array.isArray(wert)) {
    return wert.filter((v) => !startetAktion(v)).map((v) => ohneAktionen(v, tiefe + 1));
  }
  if (!istObjekt(wert)) return wert;
  const out: Json = {};
  for (const [k, v] of Object.entries(wert)) {
    if (IST_AKTIONS_FELD(k) && typeof v === 'number') continue;
    if (IST_STANDARD_AKTION(k) && typeof v === 'string') continue;
    out[k] = ohneAktionen(v, tiefe + 1);
  }
  return out;
}

/**
 * Elements that write themselves and therefore know a read mode (`readOnly`). Only the page load
 * sets the field — not a build field; the frontend's schema guard exempts it for that reason.
 */
export const ELEMENTE_MIT_LESEMODUS: ReadonlySet<string> = new Set([
  'record-form',
  'property-grid',
  'file-upload',
  'note-editor',
  'notebook',
  'workflow-trigger',
  'workflow-interaction',
  'approval-inbox',
]);

/**
 * The configuration with which an element is delivered on a page **for reading only**.
 * Reading fields (columns, filters, formatting, events, navigation) stay unchanged.
 */
export function lesendeKonfig(elementType: string, config: unknown): Json {
  const original = istObjekt(config) ? config : {};
  // The button keeps its action as a shell: without `action` it would have nothing left that it shows —
  // it is locked via `disabled`, the identifier is dropped with layer 1 anyway.
  const startetServerAktion =
    elementType === 'button' &&
    istObjekt(original['action']) &&
    original['action']['type'] === 'run_action';
  const cfg = ohneAktionen(original) as Json;

  switch (elementType) {
    case 'button':
      if (startetServerAktion) cfg['disabled'] = true;
      break;
    case 'calendar':
      cfg['editable'] = false;
      delete cfg['onDayClick'];
      break;
    case 'spreadsheet':
      cfg['editable'] = false;
      break;
    case 'table': {
      if (istObjekt(cfg['options'])) {
        const options = { ...cfg['options'] };
        delete options['editing'];
        delete options['rowReorder'];
        cfg['options'] = options;
      }
      break;
    }
  }
  if (ELEMENTE_MIT_LESEMODUS.has(elementType)) cfg['readOnly'] = true;
  return cfg;
}
