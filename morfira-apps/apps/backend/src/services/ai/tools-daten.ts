import {
  checkActionParams,
  deriveActionRisk,
  normalizeActionConfig,
  paramsUsedBy,
  type ActionConfig,
  type ActionRisk,
  type RunActionInput,
} from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { runAction } from '../actions/engine.js';
import { buildSystemContextTree } from '../context.js';
import { applyAppVariables } from '../app-variables.js';
import { getRunDetail } from '../monitoring-service.js';
import { aktuellerDatenLauf, runNurMitLesendenOperationen } from '../records/daten-lauf.js';
import { operationenFuerStufe } from '../http-connectors/operation-stufe.js';
import { requireCollectionTable } from '../records/collection-table.js';
import { assertUnique, deleteRecord, upsertRecord } from '../records/record-store.js';
import { validateAndCoerce } from '../records/record-schema.js';
import { DatumsAusdruckFehler, loeseDatumsausdruecke } from '../records/datums-ausdruecke.js';
import {
  entferneDemoDaten,
  instanzHeute,
  markiereDemo,
  verschiebeDemoDaten,
  verschiebeTage,
  zaehleDemo,
} from '../records/demo-daten.js';
import { folgeWorkflowPruefer } from '../workflows/folge-workflows.js';
import { anfrageSprache, verlangeBestaetigung, type Bestaetigungswort } from './bestaetigung.js';
import { kanonisch } from './kanonisch.js';
import { text } from '../texte/index.js';
import { capJson, reqAppId } from './tools-helfer.js';
import type { ContextTree } from '@morfira/types';
import type { AgentTool, AgentToolContext } from './tools.js';

/**
 * **The build assistant changes data** (ADR 0252).
 *
 * Up to here no tool wrote a record; "set the invoice to paid" ended with instructions for the
 * human. Two tools close the gap, both tiered by what a rollback can catch again:
 *
 *  - `write_record` — the **derived standard actions** of every table: create, change, delete.
 *    Create and change run without a follow-up question, delete only with the human's code (ADR 0169).
 *  - `run_action` — a **built** action of the app, with a checked parameter contract. Its tier is
 *    derived by `deriveActionRisk` from the steps; everything except pure data steps asks first.
 *
 * **No run, no writing.** Autonomous here means: reversible. The rollback bundles by the run ID in
 * the history (ADR 0251) — if it is missing, there would be nothing to roll back, and the tool
 * refuses instead of silently writing irreversibly.
 */

/** At most this many records per call — more is a case for an action with `for_each`. */
const MAX_DATENSAETZE = 50;

const OPERATIONEN = ['create', 'update', 'delete'] as const;
type Operation = (typeof OPERATIONEN)[number];

function verlangeLauf(): number {
  const lauf = aktuellerDatenLauf();
  if (lauf === undefined) {
    throw new AppError(
      409,
      'CONFLICT',
      'Data can only be changed inside a logged assistant run — without it the change could not be rolled back. Nothing was written.'
    );
  }
  return lauf;
}

interface Auftrag {
  recordKey: string | undefined;
  data: Record<string, unknown> | undefined;
}

function leseAuftraege(input: Record<string, unknown>, op: Operation): Auftrag[] {
  const roh = input['records'];
  if (!Array.isArray(roh) || roh.length === 0) {
    throw new AppError(400, 'BAD_REQUEST', 'records: a non-empty array is required');
  }
  if (roh.length > MAX_DATENSAETZE) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `records: at most ${MAX_DATENSAETZE} per call — for more, build an action with for_each`
    );
  }
  return roh.map((r, i) => {
    const o = r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, unknown>) : {};
    const k = o['recordKey'];
    const recordKey =
      typeof k === 'string' && k.trim() ? k.trim() : typeof k === 'number' ? String(k) : undefined;
    const d = o['data'];
    const data =
      d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : undefined;
    if (op !== 'create' && !recordKey) {
      throw new AppError(400, 'BAD_REQUEST', `records[${i}].recordKey is required for ${op}`);
    }
    if (op !== 'delete' && (!data || Object.keys(data).length === 0)) {
      throw new AppError(400, 'BAD_REQUEST', `records[${i}].data is required for ${op}`);
    }
    return { recordKey, data };
  });
}

/** The word for running an action or a write — an identifier; the person reads it in their language. */
const WORT_AUSFUEHREN: Bestaetigungswort = 'AUSFÜHREN';

const writeRecord: AgentTool = {
  definition: {
    name: 'write_record',
    description:
      'CHANGE DATA: create, update or delete records of ONE table of this app — the standard actions every table has. Use it when the user asks to change data ("set invoice R-17 to paid", "add a customer", "delete these two entries"), not to build something. ' +
      '`operation` create: records [{ data, recordKey? }] (recordKey only if the table has no key field and you need a specific key). update: records [{ recordKey, data }] — data is a PATCH, only the given fields change. delete: records [{ recordKey }]. ' +
      'Find recordKeys first with query_database (column record_key). Field names are the table fields (describe_collection); values are validated against the schema exactly like a form. At most 50 records per call, all-or-nothing. ' +
      'For SAMPLE DATA write dates RELATIVE to today, so the demo still works next week: { "$date": "today+3" } for a date field, { "$datetime": "today-14 07:30" } for a timestamp (today, today+N, today-N days; the instance time zone). ' +
      'Mark sample data with `demo: true` (create only): demo records are exempt from lock and retention — a sample invoice can be issued and still be removed later with remove_demo_data. Never mark data the user gives you as real (their customers, their invoices). ' +
      "create and update run immediately and are REVERSIBLE: the admin can roll back every data change of this run. delete needs the HUMAN's confirmation: the first call deletes nothing — the server appends a confirmation request with a code to your reply; only when the user's NEXT message quotes that code does calling this tool again (same input) execute it.",
    input_schema: {
      type: 'object',
      properties: {
        appId: { type: 'number' },
        collection: { type: 'string', description: 'Table name of this app (no schema prefix).' },
        operation: { type: 'string', enum: [...OPERATIONEN] },
        demo: {
          type: 'boolean',
          description: 'create only: these records are SAMPLE data (no lock/retention, removable).',
        },
        records: {
          type: 'array',
          description: 'Up to 50 entries: { recordKey?, data? } — see the tool description.',
          items: {
            type: 'object',
            properties: { recordKey: { type: 'string' }, data: { type: 'object' } },
          },
        },
      },
      required: ['collection', 'operation', 'records'],
    },
  },
  handler: async (input, ctx) => {
    const appId = reqAppId(input, ctx);
    const collection = typeof input['collection'] === 'string' ? input['collection'].trim() : '';
    if (!collection || collection.includes('.')) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'collection: a table of this app, without schema prefix'
      );
    }
    const op = input['operation'] as Operation;
    if (!OPERATIONEN.includes(op)) {
      throw new AppError(400, 'BAD_REQUEST', `operation must be one of ${OPERATIONEN.join(', ')}`);
    }
    const auftraege = leseAuftraege(input, op);
    const demo = input['demo'] === true;
    if (demo && op !== 'create') {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'demo: only new records can be sample data (operation create)'
      );
    }
    verlangeLauf();

    const table = await requireCollectionTable(pool, appId, collection, 'write');
    const felder = new Set((table.schema.fields ?? []).map((f) => f.name));
    if (felder.size > 0) {
      for (const [i, a] of auftraege.entries()) {
        const fremd = Object.keys(a.data ?? {}).filter((k) => !felder.has(k));
        if (fremd.length > 0) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `records[${i}]: unknown field(s) ${fremd.join(', ')} — the table has: ${[...felder].join(', ')}`
          );
        }
      }
    }

    // Which keys already exist — mandatory for change/delete, an obstacle for create.
    const kf = table.schema.keyField;
    const schluesselVon = (a: Auftrag): string | undefined => {
      if (a.recordKey) return a.recordKey;
      const v = kf ? a.data?.[kf] : undefined;
      return v !== undefined && v !== null && String(v) !== '' ? String(v) : undefined;
    };
    const genannt = auftraege.map(schluesselVon).filter((k): k is string => k !== undefined);
    const vorhanden = new Set(
      genannt.length === 0
        ? []
        : (
            await pool.query<{ record_key: string }>(
              `SELECT record_key FROM ${table.ident} WHERE record_key = ANY($1::text[])`,
              [genannt]
            )
          ).rows.map((r) => r.record_key)
    );
    if (op === 'create') {
      const doppelt = genannt.filter((k) => vorhanden.has(k));
      if (doppelt.length > 0) {
        throw new AppError(
          409,
          'CONFLICT',
          `already exists: ${doppelt.join(', ')} — use operation "update" to change it`
        );
      }
    } else {
      const fehlt = genannt.filter((k) => !vorhanden.has(k));
      if (fehlt.length > 0) {
        throw new AppError(404, 'RECORD_NOT_FOUND', `no record with recordKey ${fehlt.join(', ')}`);
      }
    }

    if (op === 'delete') {
      const keys = [...new Set(genannt)].sort();
      const offen = verlangeBestaetigung(ctx, {
        werkzeug: 'write_record',
        appId,
        ziel: `${collection}\n${keys.join('\n')}`,
        beschreibung: text(
          anfrageSprache(ctx),
          keys.length === 1 ? 'bau.loeschenDatensatz' : 'bau.loeschenDatensaetze',
          {
            n: keys.length,
            collection,
            keys: `${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ' …' : ''}`,
          }
        ),
      });
      if (offen) return offen;
    } else if (await appFragtImmer(appId)) {
      // The app asks before every change (ADR 0615) — creating and changing too, not only deleting.
      // The target carries the data: a confirmation covers exactly the records that were shown — in
      // whatever order their fields arrive the second time (ADR 0642).
      const offen = verlangeBestaetigung(ctx, {
        werkzeug: 'write_record',
        appId,
        ziel: `${collection}\n${op}\n${kanonisch(auftraege)}`,
        beschreibung: text(
          anfrageSprache(ctx),
          op === 'create' ? 'bau.anlegenDatensaetze' : 'bau.aendernDatensaetze',
          { n: auftraege.length, collection }
        ),
        wort: WORT_AUSFUEHREN,
      });
      if (offen) return offen;
    }

    // Resolve date expressions (`{ $date: "today+3" }`, ADR 0390) before the schema check — against
    // the calendar day of the instance, not that of the server in UTC.
    const heute = await instanzHeute();
    for (const a of auftraege) {
      if (!a.data) continue;
      try {
        a.data = loeseDatumsausdruecke(a.data, heute);
      } catch (err) {
        if (err instanceof DatumsAusdruckFehler)
          throw new AppError(400, 'BAD_REQUEST', err.message);
        throw err;
      }
    }

    const client = await pool.connect();
    const geschrieben: string[] = [];
    try {
      await client.query('BEGIN');
      for (const a of auftraege) {
        if (op === 'delete') {
          await deleteRecord(client, appId, collection, a.recordKey!, ctx.username);
          geschrieben.push(a.recordKey!);
          continue;
        }
        const key = schluesselVon(a);
        const daten = validateAndCoerce(table.schema, a.data ?? {}, { isInsert: op === 'create' });
        await assertUnique(
          client,
          appId,
          collection,
          table.schema,
          daten,
          op === 'update' ? key : undefined
        );
        const r = await upsertRecord(client, appId, collection, key, daten, ctx.username);
        if (demo) await markiereDemo(client, appId, collection, r.recordKey);
        geschrieben.push(r.recordKey);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    await audit({
      appId,
      username: ctx.username,
      runId: ctx.runId ?? null,
      action: op,
      objectType: 'record',
      objectId: null,
      after: {
        collection,
        count: geschrieben.length,
        recordKeys: geschrieben.slice(0, 20),
        ...(demo ? { demo: true } : {}),
      },
    });
    return JSON.stringify({
      executed: true,
      operation: op,
      collection,
      ...(demo ? { demo: true } : {}),
      count: geschrieben.length,
      recordKeys: geschrieben,
      reversible: true,
      note: 'Done. The admin can roll back all data changes of this run ("Roll back data changes"; German UI: "Datenänderungen zurücknehmen").',
    });
  },
};

/**
 * Shift demo data to today (demo finding L12, ADR 0390): all date and time fields of all tables of
 * the app by the same number of days. Many rows at once — hence with the human's consent, even
 * though the run's rollback catches the shift again.
 */
const shiftDemoDates: AgentTool = {
  definition: {
    name: 'shift_demo_dates',
    description:
      'Move ALL date and datetime values of ALL tables of this app by the same number of days, so a demo built some days ago works today again (expiry warnings, pickups, deadlines). The gaps between the values stay as built. ' +
      'Give EITHER days (whole number, negative moves back) OR builtOn (YYYY-MM-DD, the day the sample data was made — the server shifts by builtOn → today). Locked rows (posted documents) are not touched. ' +
      "Needs the HUMAN's confirmation: the first call shifts nothing — the server appends a confirmation request with a code to your reply; only when the user's NEXT message quotes that code does calling this tool again (same input) execute it. Reversible like every data change of a run.",
    input_schema: {
      type: 'object',
      properties: {
        appId: { type: 'number' },
        days: { type: 'number', description: 'Days to add; negative moves back.' },
        builtOn: { type: 'string', description: 'YYYY-MM-DD — shift so this day becomes today.' },
      },
    },
  },
  handler: async (input, ctx) => {
    const appId = reqAppId(input, ctx);
    const heute = await instanzHeute();
    let tage: number;
    try {
      tage = verschiebeTage({ days: input['days'], builtOn: input['builtOn'] }, heute);
    } catch (err) {
      if (err instanceof RangeError) throw new AppError(400, 'BAD_REQUEST', err.message);
      throw err;
    }
    verlangeLauf();
    const offen = verlangeBestaetigung(ctx, {
      werkzeug: 'shift_demo_dates',
      appId,
      ziel: String(tage),
      wort: 'VERSCHIEBEN',
      beschreibung: text(anfrageSprache(ctx), 'bau.datumVerschieben', {
        tage: `${tage > 0 ? '+' : ''}${tage}`,
      }),
    });
    if (offen) return offen;

    const client = await pool.connect();
    let ergebnis;
    try {
      ergebnis = await verschiebeDemoDaten(client, appId, tage, ctx.username);
    } finally {
      client.release();
    }
    await audit({
      appId,
      username: ctx.username,
      runId: ctx.runId ?? null,
      action: 'shift_dates',
      objectType: 'record',
      objectId: null,
      after: { ...ergebnis },
    });
    return JSON.stringify({
      executed: true,
      ...ergebnis,
      reversible: true,
      note:
        Object.keys(ergebnis.tabellen).length === 0
          ? 'No table of this app has a date or datetime field — nothing was shifted.'
          : 'Done. The admin can roll back all data changes of this run ("Roll back data changes"; German UI: "Datenänderungen zurücknehmen").',
    });
  },
};

/**
 * Remove demo data (demo finding A11, ADR 0394): all records of the app created with `demo: true` —
 * including locked sample invoices that would otherwise stay for years. Deleting needs the human's
 * consent.
 */
const removeDemoData: AgentTool = {
  definition: {
    name: 'remove_demo_data',
    description:
      'Delete ALL sample records of this app that were created with write_record demo: true — in every table, including issued (locked) sample invoices. Real records are never touched. ' +
      "Needs the HUMAN's confirmation: the first call deletes nothing and reports how many demo records each table has — the server appends a confirmation request with a code to your reply; only when the user's NEXT message quotes that code does calling this tool again execute it.",
    input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
  },
  handler: async (input, ctx) => {
    const appId = reqAppId(input, ctx);
    const bestand = await zaehleDemo(pool, appId);
    const anzahl = Object.values(bestand).reduce((a, b) => a + b, 0);
    if (anzahl === 0) {
      return JSON.stringify({ executed: false, note: 'This app has no demo records.' });
    }
    verlangeLauf();
    const offen = verlangeBestaetigung(ctx, {
      werkzeug: 'remove_demo_data',
      appId,
      ziel: kanonisch(bestand),
      beschreibung: text(anfrageSprache(ctx), 'bau.demoLoeschen', {
        n: anzahl,
        liste: Object.entries(bestand)
          .map(([t, n]) => `${t}: ${n}`)
          .join(', '),
      }),
    });
    if (offen) return JSON.stringify({ ...JSON.parse(offen), demoRecords: bestand });

    const client = await pool.connect();
    let ergebnis;
    try {
      ergebnis = await entferneDemoDaten(client, appId, ctx.username);
    } finally {
      client.release();
    }
    await audit({
      appId,
      username: ctx.username,
      runId: ctx.runId ?? null,
      action: 'remove_demo_data',
      objectType: 'record',
      objectId: null,
      after: { ...ergebnis },
    });
    return JSON.stringify({ executed: true, ...ergebnis });
  },
};

/** All actions of the app — for the tier of sub-actions (`invoke_action` & co.). */
async function aktionenDerApp(
  appId: number
): Promise<
  Map<
    number,
    { name: string; description: string | null; active: boolean; config: ActionConfig | null }
  >
> {
  const res = await pool.query<{
    id: number;
    name: string;
    description: string | null;
    is_active: boolean;
    config: unknown;
  }>(
    'SELECT id, name, description, is_active, config FROM app.application_action WHERE app_id = $1',
    [appId]
  );
  const map = new Map<
    number,
    { name: string; description: string | null; active: boolean; config: ActionConfig | null }
  >();
  for (const r of res.rows) {
    let config: ActionConfig | null;
    try {
      config = normalizeActionConfig(r.config);
    } catch {
      config = null; // broken config: rated like not found → confirm
    }
    map.set(r.id, { name: r.name, description: r.description, active: r.is_active, config });
  }
  return map;
}

/**
 * Does the assistant ask before EVERY action in this app (`assistant_always_confirm`, ADR 0615)?
 * Read per call, like the actions themselves: the switch takes effect at once, without a cache that
 * would have to be invalidated.
 */
export async function appFragtImmer(appId: number): Promise<boolean> {
  const res = await pool.query<{ fragt: boolean }>(
    'SELECT assistant_always_confirm AS fragt FROM app.application WHERE id = $1',
    [appId]
  );
  return res?.rows?.[0]?.fragt === true;
}

/**
 * Tier, contract and read parameters of every action of the app — for `list_actions` and `run_action`.
 * An inactive sub-action counts as not found: the engine would not find it.
 */
export async function aktionsUebersicht(appId: number): Promise<
  Map<
    number,
    {
      name: string;
      description: string | null;
      risk: ActionRisk;
      params: ActionConfig['params'];
      paramsUsed: string[];
      config: ActionConfig | null;
      active: boolean;
    }
  >
> {
  const alle = await aktionenDerApp(appId);
  const folgeWorkflow = await folgeWorkflowPruefer(appId);
  const fragtImmer = await appFragtImmer(appId);
  // Connectors and operations as a run would load them **now** (ADR 0446) — not as at the time the
  // action was saved. Loaded only if an action of the app calls an operation at all.
  const mitOperation = [...alle.values()].some((a) =>
    (a.config?.nodes ?? []).some((n) => n.type === 'connector_call')
  );
  const operationen = mitOperation ? await operationenFuerStufe(appId) : undefined;
  const lookup = (id: number) => {
    const a = alle.get(id);
    return a?.active ? a.config : undefined;
  };
  const out = new Map();
  for (const [id, a] of alle) {
    const risk: ActionRisk = a.config
      ? deriveActionRisk(a.config, lookup, new Set([id]), operationen)
      : { level: 'confirm', reasons: [{ kind: 'unknown_step' }] };
    // What a workflow does after completion is not in the steps (review MCP S-25).
    if (folgeWorkflow(id)) {
      risk.level = 'confirm';
      risk.reasons.push({ kind: 'workflow' });
    }
    // The app asks before every action (ADR 0615): one place, and with it every way an action is
    // reached — the user assistant, the build assistant and a foreign agent (there the action moves
    // from "runs at once" to "only with consent").
    if (fragtImmer) {
      risk.level = 'confirm';
      risk.reasons.push({ kind: 'app' });
    }
    out.set(id, {
      name: a.name,
      description: a.description,
      risk,
      params: a.config?.params,
      paramsUsed: a.config ? paramsUsedBy(a.config) : [],
      config: a.config,
      active: a.active,
    });
  }
  return out;
}

/**
 * A reason in plain words, English — for a model (`list_actions`, MCP tool results; Mehrsprachigkeit
 * AP9). One parameter only, so that `reasons.map(grundText)` stays safe.
 */
export function grundText(r: ActionRisk['reasons'][number]): string {
  return grundTextIn(r, 'en');
}

/** A reason in the words of a person's language — the request for consent shows it. */
export function grundTextIn(r: ActionRisk['reasons'][number], sprache: string): string {
  switch (r.kind) {
    case 'delete':
      return text(sprache, 'bau.grundLoescht');
    case 'side_effect':
      return r.connector
        ? connectorGrundText(r.connector, r.operation, sprache, r.ungueltig)
        : text(sprache, 'bau.grundAussen', { step: r.stepType ?? '?' });
    case 'sql':
      return text(sprache, 'bau.grundSql');
    case 'admin':
      return text(sprache, 'bau.grundAdmin');
    case 'sub_action':
      return text(sprache, 'bau.grundTeilAktion');
    case 'workflow':
      return text(sprache, 'bau.grundWorkflow');
    case 'app':
      return text(sprache, 'bau.grundApp');
    default:
      return text(sprache, 'bau.grundUnbekannt', { step: r.stepType ?? '?' });
  }
}

/** Why a `connector_call` does not count as reading — in plain words (ADR 0446). */
function connectorGrundText(
  grund: NonNullable<ActionRisk['reasons'][number]['connector']>,
  operation: string | undefined,
  sprache: string,
  ungueltig?: string
): string {
  const op = operation
    ? text(sprache, 'bau.opBenannt', { op: operation })
    : text(sprache, 'bau.opUnbenannt');
  switch (grund) {
    case 'write':
      return text(sprache, 'bau.grundOpSchreibt', { op });
    case 'delete':
      return text(sprache, 'bau.grundOpLoescht', { op });
    case 'read_not_get':
      return text(sprache, 'bau.grundOpPost', { op });
    case 'method_override':
      return text(sprache, 'bau.grundOpMethode', { op });
    case 'inactive':
      return text(sprache, 'bau.grundOpAus', { op });
    case 'invalid':
      return text(sprache, 'bau.grundOpUngueltig', { op, feld: ungueltig ?? '?' });
    default:
      return text(sprache, 'bau.grundOpUnklar', { op });
  }
}

const runActionTool: AgentTool = {
  untrustedOutput: true,
  definition: {
    name: 'run_action',
    description:
      'RUN one of the app\'s server actions FOR REAL (not a dry run) — to carry out what the user asked, e.g. "approve request 17" when an approval action exists. Read list_actions first: it shows each action\'s parameter contract (`params`, or `paramsUsed` when none is declared) and its risk level. ' +
      'Pass `params` exactly as the contract names them (values as strings or numbers). Actions whose steps only read and write records — and call connector operations that only READ (GET, or a POST a human confirmed as reading) — run immediately; their record changes are REVERSIBLE with the run. ' +
      "Actions that delete, send, notify, call out (http_request, a connector operation that writes, deletes or is an unconfirmed non-GET), use AI, run SQL or were marked by the admin need the HUMAN's confirmation: the first call runs nothing — the server appends a confirmation request with a code to your reply; only when the user's NEXT message quotes that code does calling this tool again with the SAME params run it. " +
      'Use dry_run_action instead to diagnose or try an action out.',
    input_schema: {
      type: 'object',
      properties: {
        appId: { type: 'number' },
        actionId: { type: 'number' },
        params: { type: 'object', description: 'Action params per its contract.' },
      },
      required: ['actionId'],
    },
  },
  handler: async (input, ctx: AgentToolContext) => {
    const appId = reqAppId(input, ctx);
    const actionId = typeof input['actionId'] === 'number' ? input['actionId'] : NaN;
    if (!Number.isInteger(actionId)) {
      throw new AppError(400, 'BAD_REQUEST', 'actionId (number) is required');
    }
    const aktion = (await aktionsUebersicht(appId)).get(actionId);
    if (!aktion || !aktion.active) {
      throw new AppError(404, 'ACTION_NOT_FOUND', 'No active action with this id in this app');
    }
    const context = buildSystemContextTree({ appId, username: ctx.username, isAdmin: true });
    await applyAppVariables(context, appId);
    return fuehreAktionGestuftAus({
      appId,
      actionId,
      aktion,
      rohParams: input['params'],
      ctx,
      context,
      isAdmin: true,
    });
  },
};

/** What `fuehreAktionGestuftAus` must know about the action — an entry from `aktionsUebersicht`. */
export interface GestufteAktion {
  name: string;
  risk: ActionRisk;
  params: ActionConfig['params'];
  paramsUsed: string[];
}

/**
 * The shared core of `run_action` — for the build assistant (as admin, ADR 0252) and the user
 * assistant (with the asker's permissions, ADR 0253). Which action comes into question at all and
 * in which context it runs is decided by the caller; the same applies to both here:
 * check the contract, write nothing without a run, actions requiring confirmation only with the
 * human's code, log the run.
 */
export async function fuehreAktionGestuftAus(opts: {
  appId: number;
  actionId: number;
  aktion: GestufteAktion;
  rohParams: unknown;
  ctx: Pick<
    AgentToolContext,
    'username' | 'runId' | 'humanMessage' | 'confirmations' | 'kanal' | 'sprache'
  >;
  /** Context of the run — this function enters the parameters itself. */
  context: ContextTree;
  isAdmin: boolean;
  /**
   * Consent is already given: a human has approved exactly this proposal (ADR 0422). Only
   * the proposal service sets this — never a tool, because an agent that certifies its own consent
   * would have none. The parameters were frozen when the proposal was presented.
   */
  freigabe?: { von: string; vorlageId: number };
}): Promise<string> {
  const { appId, actionId, aktion, ctx, context } = opts;
  const rohParams =
    opts.rohParams && typeof opts.rohParams === 'object' && !Array.isArray(opts.rohParams)
      ? (opts.rohParams as Record<string, unknown>)
      : {};
  const { params, problems } = checkActionParams(aktion.params, rohParams);
  if (problems.length > 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Parameters do not match the contract: ${problems.join('; ')}`
    );
  }
  if (!aktion.params?.length) {
    const fehlt = aktion.paramsUsed.filter((k) => !(k in params));
    if (fehlt.length > 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `The action reads params ${fehlt.join(', ')} — pass them`
      );
    }
  }
  verlangeLauf();

  if (aktion.risk.level === 'confirm' && !opts.freigabe) {
    // The code binds to exactly these parameters: consent to "cancel invoice 17"
    // does not cover "cancel invoice 18".
    const ziel = `${actionId}\n${JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)))}`;
    const gezeigt = Object.entries(params)
      .map(([k, v]) => `${k}=${v.length > 40 ? `${v.slice(0, 40)}…` : v}`)
      .join(', ');
    const offen = verlangeBestaetigung(ctx, {
      werkzeug: 'run_action',
      appId,
      ziel,
      wort: WORT_AUSFUEHREN,
      beschreibung: text(
        anfrageSprache(ctx),
        gezeigt ? 'bau.aktionAusfuehrenMit' : 'bau.aktionAusfuehren',
        {
          name: aktion.name,
          params: gezeigt,
          gruende: aktion.risk.reasons.map((r) => grundTextIn(r, anfrageSprache(ctx))).join(', '),
        }
      ),
    });
    if (offen) return offen;
  }

  Object.assign(context.params, params);
  const runInput: RunActionInput = { params };
  const ausfuehren = () =>
    runAction(appId, actionId, {
      context,
      isAdmin: opts.isAdmin,
      username: ctx.username,
      input: runInput,
    });
  // Ran without consent because every operation only read (ADR 0446): the step checks once more at the
  // connector at the moment of sending what it is like then. If an operation was set to "writes" in
  // between, it does not send — the tier from before does not cover a call it has not seen.
  const result =
    aktion.risk.level === 'autonomous' && !opts.freigabe
      ? await runNurMitLesendenOperationen(ausfuehren)
      : await ausfuehren();
  await audit({
    appId,
    username: ctx.username,
    runId: ctx.runId ?? null,
    action: 'run',
    objectType: 'application_action',
    objectId: actionId,
    after: { actionRunId: result.runId, status: result.status, risk: aktion.risk.level },
  });
  const detail =
    result.status === 'success'
      ? null
      : await getRunDetail('action', result.runId, {
          isAdmin: opts.isAdmin,
        });
  return JSON.stringify({
    executed: true,
    actionRunId: result.runId,
    status: result.status,
    error: result.error ?? null,
    vars: capJson(result.vars, 1500),
    ...(detail
      ? { steps: (detail.steps ?? []).map((s) => ({ ...s, output: capJson(s.output, 800) })) }
      : {}),
    reversible:
      result.status === 'success'
        ? aktion.risk.level === 'autonomous'
          ? 'yes — all data changes of this run can be rolled back'
          : 'record changes yes, effects outside the records (mail, HTTP, notifications …) no'
        : 'nothing was committed — the action rolled back',
  });
}

export const DATEN_TOOLS: AgentTool[] = [
  writeRecord,
  shiftDemoDates,
  removeDemoData,
  runActionTool,
];
