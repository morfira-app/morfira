// Build-time plugin (reference) — Agentic Low Code, stage C / AL7 (ADR 0003/0032).
//
// A build-time plugin is an ordinary ESM module that is loaded at backend start (via BACKEND_PLUGINS)
// and, through the `register*` API it is passed, hooks an entry into an **existing** registry
// — here a new file parser (`tsv`). Full in-process code, no sandbox protection,
// redeploy required: that is the deliberate escalation stage for code the operator trusts
// themselves (cf. WASM/AL5 and out-of-process/AL6, which run behind a boundary).
//
// Default export = { key, version, register(api) }. `key` (kebab-case) is the key that a
// skill refers to via the `build-time-plugin` seam; `register` is handed the curated API.

/** Pure TSV→seed records: first row = header, every further row = one record (tab separator). */
function parseTsv(text) {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = src.split(/\r\n|\r|\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return [];
  const header = lines[0].split('\t');
  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split('\t');
    const data = {};
    header.forEach((field, idx) => {
      if (field) data[field] = cells[idx] ?? '';
    });
    records.push({ data });
  }
  return records;
}

export default {
  key: 'tsv-import',
  version: '1.0.0',
  register(api) {
    api.registerFileParser({ format: 'tsv', label: 'TSV (Tab-separated)', parse: parseTsv });
  },
};
