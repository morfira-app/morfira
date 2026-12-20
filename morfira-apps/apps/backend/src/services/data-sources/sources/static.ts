import { registerDataSourceType } from '../registry.js';

// `static`: inline maintained rows — no query, return directly.
registerDataSourceType('static', async (dataSource, { collectDebug }) => {
  const rows = Array.isArray(dataSource['staticData']) ? dataSource['staticData'] : [];
  if (!collectDebug) return { rows };
  return { rows, debug: { text: 'static', values: [], durationMs: 0, rowCount: rows.length } };
});
