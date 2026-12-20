import { registerDataSourceType } from '../registry.js';

// `sse` (B6): a live-pushed REST source (server-sent events, e.g. core's `/live`). The actual
// data flow does NOT run through this handler but through the SSE proxy endpoint
// (`…/elements/:id/stream`) + the fetch-based reader in the frontend. On the initial page load there is
// no data yet — the handler therefore returns empty rows; the first push update fills the
// table. Endpoint/connector/`rootPath` are read by the proxy or frontend (shared with `api`).
//
// **A source without rows explains itself too** (B5): until now it was the only one to ignore `collectDebug` —
// in inspection mode it was missing entirely from the table of executed sources, and the
// admin saw not "waiting for push" but nothing at all. That is the difference between "this
// source delivers nothing (yet)" and "this source does not exist".
registerDataSourceType('sse', async (dataSource, { collectDebug }) => {
  if (!collectDebug) return { rows: [] };
  const endpoint = String(dataSource['endpoint'] ?? '');
  return {
    rows: [],
    debug: {
      text: endpoint ? `sse ${endpoint}` : 'sse',
      values: [],
      durationMs: 0,
      rowCount: 0,
    },
  };
});
