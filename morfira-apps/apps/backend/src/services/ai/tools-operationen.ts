import {
  connectorOperationsSchema,
  httpConnectorConfigSchema,
  liestNur,
  type ConnectorOperation,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { alleOperationsFundstellen } from '../http-connectors/fundstellen.js';
import {
  holeBeschreibung,
  indexAnlegen,
  indexKopf,
  lueckeSatz,
  quellAnzeige,
  sucheIn,
  vorschlagFuer,
} from '../http-connectors/openapi-katalog.js';
import { operationKurz, wirkungText } from '../http-connectors/operation-kurz.js';
import { anfrageSprache, verlangeBestaetigung } from './bestaetigung.js';
import { text } from '../texte/index.js';
import { reqAppId } from './tools-helfer.js';
import type { AgentTool } from './tools.js';

/**
 * **Operations of a connector for the build assistant** (ADR 0444).
 *
 * Four tools: read operations, set/remove them, search the index of an API description and fetch a
 * proposal for a hit. The **server** fetches the description (`openapi-katalog.ts`) — the model
 * sees only hits and proposals, never the description and never a secret (an operation cannot carry
 * one, ADR 0439).
 *
 * **Whoever sets `effect` carries the statement:** on an **active** connector the assistant changes
 * operations only with a human's consent — the same follow-up question with code as for
 * `update_http_connector` (ADR 0374), and it names every new, changed or removed operation with
 * method, path and effect, a changed effect expressly. A draft (inactive) changes immediately; a
 * human switches it on anyway. What would break a step or a data source is rejected by the tool
 * like the administration does (`OPERATION_IN_USE`).
 */

/** JSON with sorted keys — two identical states give the same text (and the same code). */
function kanonisch(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(kanonisch).join(',')}]`;
  if (wert && typeof wert === 'object') {
    const o = wert as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${kanonisch(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(wert);
}

/**
 * What a change to the operations causes — for the follow-up question (server text, in the person's
 * language `sprache`; the short form of an operation comes from `operationKurz`). Every new, changed and removed operation in short form (`operationKurz`: method,
 * path, effect, header lines, fixed and prefilled values); a changed effect and a new
 * confirmation "POST reads" are expressly stated.
 */
export function operationsAenderung(
  connector: { id: number; name: string },
  vorher: ConnectorOperation[],
  nachher: ConnectorOperation[],
  sprache: string
): { teile: string[]; beschreibung: string; neueLeseBestaetigung: string[] } {
  const alt = new Map(vorher.map((o) => [o.key, o]));
  const neu = new Map(nachher.map((o) => [o.key, o]));
  const teile: string[] = [];
  const neueLeseBestaetigung: string[] = [];
  for (const o of nachher) {
    const a = alt.get(o.key);
    // A confirmation "this POST reads" applies only to the operation as a human saw it: if it is new
    // or changed and carries the confirmation, a human must give it (again).
    if (o.readConfirmed && (!a || kanonisch(a) !== kanonisch(o))) neueLeseBestaetigung.push(o.key);
    if (!a) teile.push(text(sprache, 'bau.opNeu', { op: operationKurz(o) }));
    else if (kanonisch(a) !== kanonisch(o)) {
      const wirkung =
        a.effect !== o.effect
          ? text(sprache, 'bau.opWirkungGeaendert', {
              vorher: wirkungText(a.effect),
              nachher: wirkungText(o.effect),
            })
          : '';
      const weg =
        a.method !== o.method || a.path !== o.path
          ? text(sprache, 'bau.opVorher', { methode: a.method, pfad: a.path })
          : '';
      teile.push(text(sprache, 'bau.opGeaendert', { op: operationKurz(o), weg, wirkung }));
    }
  }
  for (const a of vorher) {
    if (!neu.has(a.key)) teile.push(text(sprache, 'bau.opEntfernt', { op: operationKurz(a) }));
  }
  const bestaetigung =
    neueLeseBestaetigung.length > 0
      ? text(sprache, 'bau.opLeseBestaetigung', { keys: neueLeseBestaetigung.join(', ') })
      : '';
  return {
    teile,
    neueLeseBestaetigung,
    beschreibung: text(sprache, 'bau.operationenAendern', {
      name: connector.name,
      id: connector.id,
      teile: teile.join('; '),
      bestaetigung,
    }),
  };
}

/** Hits as a short English sentence for the model. */
function fundstellenSatz(
  funde: Array<{
    art: string;
    name: string;
    app?: string | undefined;
    problem: string;
    operation: string;
    param?: string | undefined;
  }>
): string {
  return funde
    .slice(0, 10)
    .map(
      (f) =>
        `${f.art} "${f.name}"${f.app ? ` (app ${f.app})` : ''}: ${f.problem.replace('problems.', '')} (${f.operation}${f.param ? `.${f.param}` : ''})`
    )
    .join('; ');
}

function zahl(input: Record<string, unknown>, feld: string): number {
  const v = input[feld];
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    throw new AppError(400, 'BAD_REQUEST', `${feld} (number) is required`);
  }
  return v;
}

export const OPERATION_TOOLS: AgentTool[] = [
  {
    // Labels and descriptions can come from a foreign API description (correction M2).
    untrustedOutput: true,
    definition: {
      name: 'list_connector_operations',
      description:
        'List the operations of an HTTP connector this app can use (key, label, effect, method, path, parameters, readableByAgents — whether read_connector_operation may call it). With `operation`: that one operation in full (the shape set_connector_operations takes). Read-only; operations never contain secrets.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          connectorId: { type: 'number', description: 'id from get_app_overview.' },
          operation: { type: 'string', description: 'Optional: key of one operation.' },
        },
        required: ['connectorId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const connectorId = zahl(input, 'connectorId');
      // What the app may use: own and released instance-wide ones (ADR 0222).
      const res = await pool.query<{ name: string; config: unknown; is_active: boolean }>(
        `SELECT c.name, c.config, c.is_active FROM app.application_http_connector c
          WHERE c.id = $1 AND (c.app_id = $2 OR (c.app_id IS NULL AND EXISTS (
                SELECT 1 FROM app.application_connector_grant g
                 WHERE g.app_id = $2 AND g.http_connector_id = c.id)))`,
        [connectorId, appId]
      );
      const row = res.rows[0];
      if (!row) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found for this app');
      const parsed = connectorOperationsSchema.safeParse(
        (row.config as { operations?: unknown } | null)?.operations ?? []
      );
      const ops = parsed.success ? parsed.data : [];
      const key = typeof input['operation'] === 'string' ? input['operation'] : '';
      if (key) {
        const op = ops.find((o) => o.key === key);
        if (!op) {
          throw new AppError(
            404,
            'NOT_FOUND',
            `Connector "${row.name}" has no operation "${key}". Operations: ${ops.map((o) => o.key).join(', ') || 'none'}`
          );
        }
        return JSON.stringify({ connector: row.name, isActive: row.is_active, operation: op });
      }
      // What an agent may read of it — the same decision as tier and read tool (ADR 0446);
      // reading happens with read_connector_operation. An invalid descriptor reads nothing.
      const deskriptor = httpConnectorConfigSchema.safeParse(row.config);
      return JSON.stringify({
        connector: row.name,
        isActive: row.is_active,
        operations: ops.map((o) => ({
          key: o.key,
          label: o.label,
          effect: o.effect,
          method: o.method,
          path: o.path,
          params: o.params.map((p) => `${p.key}${p.required || p.in === 'path' ? '*' : ''}`),
          readableByAgents:
            deskriptor.success &&
            liestNur({
              isActive: row.is_active,
              operation: o,
              defaultHeaders: deskriptor.data.defaultHeaders,
              baseUrl: deskriptor.data.baseUrl,
            }),
        })),
      });
    },
  },
  {
    definition: {
      name: 'set_connector_operations',
      description:
        "Add, replace (same key) or remove operations of one of THIS app's HTTP connectors. Each operation as in ADR 0439 (key, label, effect read|write|delete, method, relative path with {key} placeholders, params …) — take it from propose_connector_operation or list_connector_operations and check it. effect is YOUR statement of what the call does: DELETE must be delete, PUT/PATCH never read. On an INACTIVE draft the change applies at once; on an ACTIVE connector the first call changes nothing — the server asks the human (naming every new/changed/removed operation with method, path and effect); call again with the SAME input after the user's NEXT message quotes the code. A change that would break a step or data source is refused with the places.",
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          connectorId: { type: 'number' },
          upsert: { type: 'array', description: 'Operations to add or replace (by key).' },
          remove: { type: 'array', description: 'Operation keys to remove.' },
        },
        required: ['connectorId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const connectorId = zahl(input, 'connectorId');
      const cur = await pool.query<{
        name: string;
        config: Record<string, unknown> | null;
        is_active: boolean;
      }>(
        'SELECT name, config, is_active FROM app.application_http_connector WHERE id = $1 AND app_id = $2',
        [connectorId, appId]
      );
      const row = cur.rows[0];
      if (!row) {
        throw new AppError(
          404,
          'NOT_FOUND',
          'HTTP connector not found in this app (instance-wide connectors are changed by an admin)'
        );
      }
      const altParsed = connectorOperationsSchema.safeParse(row.config?.['operations'] ?? []);
      if (!altParsed.success) {
        // Do not silently continue with "none" (reviewer K2) — otherwise all operations that the
        // tool could not read would vanish on saving.
        throw new AppError(
          409,
          'VALIDATION_ERROR',
          `The stored operations of connector "${row.name}" are invalid (${altParsed.error.issues[0]?.path.join('.') ?? '?'}: ${altParsed.error.issues[0]?.message ?? ''}) — an admin has to fix them in the connector form first`
        );
      }
      const vorher = altParsed.data;
      const upsert = Array.isArray(input['upsert']) ? (input['upsert'] as unknown[]) : [];
      const remove = Array.isArray(input['remove'])
        ? (input['remove'] as unknown[]).filter((k): k is string => typeof k === 'string')
        : [];
      if (upsert.length === 0 && remove.length === 0) {
        throw new AppError(400, 'BAD_REQUEST', 'Nothing to do: give upsert and/or remove');
      }
      const unbekannt = remove.filter((k) => !vorher.some((o) => o.key === k));
      if (unbekannt.length > 0) {
        throw new AppError(400, 'BAD_REQUEST', `No such operation(s): ${unbekannt.join(', ')}`);
      }
      // Replace in place, append new ones at the end — the administration's order stays.
      let kandidat: unknown[] = vorher.filter((o) => !remove.includes(o.key));
      for (const u of upsert) {
        const key = (u as { key?: unknown } | null)?.key;
        const i = kandidat.findIndex((o) => (o as { key: string }).key === key);
        if (i >= 0) kandidat = kandidat.map((o, j) => (j === i ? u : o));
        else kandidat.push(u);
      }
      const parsed = connectorOperationsSchema.safeParse(kandidat);
      if (!parsed.success) {
        const meldungen = parsed.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ');
        throw new AppError(400, 'VALIDATION_ERROR', `Invalid operation(s) — ${meldungen}`);
      }
      const nachher = parsed.data;
      const { teile, beschreibung, neueLeseBestaetigung } = operationsAenderung(
        { id: connectorId, name: row.name },
        vorher,
        nachher,
        anfrageSprache(ctx)
      );
      if (teile.length === 0) {
        return JSON.stringify({ id: connectorId, unchanged: true });
      }
      // What would break a step, a data source or a query trigger — the same function as
      // the administration (final round R3: the triggers were missing here).
      const verbinder = { id: connectorId, app_id: appId, name: row.name, config: row.config };
      const funde = await alleOperationsFundstellen(verbinder, nachher);
      if (funde.length > 0) {
        throw new AppError(
          409,
          'OPERATION_IN_USE',
          `The change breaks ${funde.length} usage(s) (steps, data sources or poll triggers): ${fundstellenSatz(funde)}. Adapt them first or keep the operation.`,
          { operationUsages: funde }
        );
      }
      // On an active connector every change; on a draft the confirmation "POST reads" — only a
      // human gives that (ADR 0444, correction M1).
      if (row.is_active || neueLeseBestaetigung.length > 0) {
        const offen = verlangeBestaetigung(ctx, {
          werkzeug: 'set_connector_operations',
          appId,
          ziel: `${connectorId}\n${kanonisch(nachher)}`,
          wort: 'ÄNDERN',
          beschreibung,
        });
        if (offen) return offen;
      }
      const config = { ...(row.config ?? {}), operations: nachher };
      await pool.query(
        'UPDATE app.application_http_connector SET config = $1, updated_at = NOW() WHERE id = $2 AND app_id = $3',
        [JSON.stringify(config), connectorId, appId]
      );
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_http_connector',
        objectId: connectorId,
        before: { operations: vorher },
        after: { operations: nachher, changes: teile },
      });
      return JSON.stringify({
        id: connectorId,
        updated: true,
        changes: teile,
        operations: nachher.map((o) => `${o.key} (${o.method} ${o.path}, ${o.effect})`),
      });
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'search_api_description',
      description:
        'Find operations in a service\'s OpenAPI/Swagger description (JSON or YAML) WITHOUT reading it yourself: give `url` once — the server downloads it (limits: 16 MB, 5000 operations; Microsoft Graph is too large) and returns an indexId, a connector draft (base URL, auth, test path, warnings) and hits; then search again with `indexId`. Query in ENGLISH keywords (descriptions are English), e.g. "create issue"; `prefix` narrows the path ("/users/{user-id}/"). Max 20 hits. The index lives 15 minutes.',
      input_schema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Address of the description (first call).' },
          indexId: { type: 'string', description: 'From an earlier call.' },
          query: { type: 'string' },
          prefix: { type: 'string' },
          method: { type: 'string', description: 'GET | POST | PUT | PATCH | DELETE' },
        },
      },
    },
    handler: async (input, ctx) => {
      let indexId = typeof input['indexId'] === 'string' ? input['indexId'] : '';
      let entwurf: unknown;
      if (!indexId) {
        const url = typeof input['url'] === 'string' ? input['url'].trim() : '';
        if (!url) throw new AppError(400, 'BAD_REQUEST', 'url or indexId is required');
        const bytes = await holeBeschreibung(url);
        const angelegt = await indexAnlegen(bytes, {
          username: ctx.username,
          quelle: quellAnzeige(url),
        });
        indexId = angelegt.id;
        entwurf = angelegt.scaffold;
      }
      const query = typeof input['query'] === 'string' ? input['query'] : '';
      const method = typeof input['method'] === 'string' ? input['method'] : '';
      const prefix = typeof input['prefix'] === 'string' ? input['prefix'] : '';
      const r = sucheIn(indexId, ctx.username, query, {
        ...(prefix ? { prefix } : {}),
        ...(method ? { method } : {}),
      });
      return JSON.stringify({
        indexId,
        source: r.quelle,
        description: r.kopf,
        ...(entwurf ? { connectorDraft: entwurf } : {}),
        hits: r.treffer.map((t) => ({
          method: t.method,
          path: t.path,
          ...(t.operationId ? { operationId: t.operationId } : {}),
          ...(t.summary ? { summary: t.summary } : {}),
          ...(t.deprecated ? { deprecated: true } : {}),
        })),
        note:
          r.treffer.length === 0
            ? 'No hits — try other English keywords or drop the prefix.'
            : 'Pick a hit and call propose_connector_operation { indexId, method, path }.',
      });
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'propose_connector_operation',
      description:
        'Turn one hit of search_api_description into a PROPOSED operation (ADR 0439 shape): params with location and type, flat body fields, result path, paging where the description says it, error paths, fields. Nothing is saved. Read `gaps` (what the description does not reliably say — e.g. required body fields, headers, effect) and fix them, then add it with set_connector_operations.',
      input_schema: {
        type: 'object',
        properties: {
          indexId: { type: 'string' },
          method: { type: 'string' },
          path: { type: 'string', description: 'Exactly as in the hit.' },
          connectorId: {
            type: 'number',
            description: 'The connector it is for — the path is laid against its base address.',
          },
        },
        required: ['indexId', 'method', 'path'],
      },
    },
    handler: async (input, ctx) => {
      const indexId = String(input['indexId'] ?? '');
      const method = String(input['method'] ?? '').toUpperCase();
      const path = String(input['path'] ?? '');
      indexKopf(indexId, ctx.username); // expired ⇒ clear message before the thread
      let basisUrl: string | undefined;
      if (typeof input['connectorId'] === 'number') {
        const appId = reqAppId(input, ctx);
        const c = await pool.query<{ base_url: string | null }>(
          `SELECT c.config->>'baseUrl' AS base_url FROM app.application_http_connector c
            WHERE c.id = $1 AND (c.app_id = $2 OR c.app_id IS NULL)`,
          [input['connectorId'], appId]
        );
        basisUrl = c.rows[0]?.base_url ?? undefined;
      }
      const v = await vorschlagFuer(indexId, ctx.username, method, path, { basisUrl });
      return JSON.stringify({
        operation: v.operation,
        valid: v.gueltig,
        ...(v.befunde.length > 0
          ? { issues: v.befunde.map((b) => `${b.field || 'operation'}: ${b.message}`) }
          : {}),
        gaps: v.luecken.map(lueckeSatz),
      });
    },
  },
];
