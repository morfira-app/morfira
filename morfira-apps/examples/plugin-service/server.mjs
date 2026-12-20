// Reference plugin service (Agentic Low Code, stage C / AL6, ADR 0032).
//
// Out-of-process plugin: a standalone, language-agnostic service to which Morfira delegates the
// `remote_call` step. Plain Node (no dependencies) — the operator starts it as its
// own container/process; Morfira calls it over the stable HTTP contract.
//
// CONTRACT (x-morfira-plugin-contract: 1):
//   GET  /health        -> 200 { "ok": true }
//   POST /              -> Body  { "step": "<stepKey>", "input": <json|null>, "params": <obj> }
//                         Response 200 { "output": <json> }   (success)
//                          or     200 { "error": "<msg>" }    (domain error ⇒ step error)
//   POST /query         -> Body  { "database": "<name>", "user"?: "<name>", "sql": "<select>",
//                                  "values": [<param>, ...] }   (`remote`-Connector-Treiber, AL6)
//                         Response 200 { "rows": [<row>, ...] }   (success)
//                          or     200 { "error": "<msg>" }       (domain error ⇒ connector error)
//   Optional: Authorization: Bearer <token>  (from secret_ref, secrets seam)
//
// Security: the service has NO DB/secret access beyond what the contract passes through.
// A crash/timeout only degrades the step (Morfira-side timeout), never the backend.
//
// Start:  PLUGIN_TOKEN=secret node examples/plugin-service/server.mjs   (default port 8080)

import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 8080);
const TOKEN = process.env.PLUGIN_TOKEN; // optional; if set, Bearer auth is required

/**
 * Example handler per stepKey. Purely deterministic/local here; a real plugin would, for example, call a
 * REST geocoding API or use an exotic DB driver — full, free code, but
 * process-isolated behind the contract.
 */
const HANDLERS = {
  // Appends a capitalized label field to every row (input = rows, params = { field }).
  uppercase_field: (input, params) => {
    const field = String(params?.field ?? 'name');
    const rows = Array.isArray(input) ? input : [];
    return rows.map((r) => ({ ...r, [`${field}_upper`]: String(r?.[field] ?? '').toUpperCase() }));
  },
  // Echo (diagnostics).
  echo: (input, params) => ({ input, params }),
};

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(json);
}

/**
 * Example `/query` handler of the `remote` connector contract. A real plugin would here, for example, address an
 * exotic DB driver or a REST data source; Morfira has already checked the SQL as read-only.
 * Purely deterministic here (demo rows), process-isolated behind the contract.
 */
function handleQuery(payload) {
  const sql = String(payload?.sql ?? '');
  if (sql.trim().toUpperCase() === 'SELECT 1') return [{ '?column?': 1 }]; // testConnector probe
  return [{ database: payload?.database ?? null, sql, values: payload?.values ?? [] }];
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true });
  if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });

  if (TOKEN && req.headers['authorization'] !== `Bearer ${TOKEN}`) {
    return send(res, 401, { error: 'unauthorized' });
  }

  const url = (req.url ?? '/').split('?')[0];
  let raw = '';
  req.on('data', (chunk) => {
    raw += chunk;
    if (raw.length > 5_000_000) req.destroy(); // simple body cap
  });
  req.on('end', () => {
    let payload;
    try {
      payload = JSON.parse(raw || '{}');
    } catch {
      return send(res, 400, { error: 'invalid JSON body' });
    }
    if (url === '/query') {
      try {
        send(res, 200, { rows: handleQuery(payload) });
      } catch (err) {
        send(res, 200, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    const handler = HANDLERS[payload.step];
    if (!handler) return send(res, 200, { error: `unknown step '${payload.step}'` });
    try {
      const output = handler(payload.input, payload.params ?? {});
      send(res, 200, { output });
    } catch (err) {
      send(res, 200, { error: err instanceof Error ? err.message : String(err) });
    }
  });
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`morfira plugin-service listening on :${PORT} (auth: ${TOKEN ? 'on' : 'off'})`);
});
