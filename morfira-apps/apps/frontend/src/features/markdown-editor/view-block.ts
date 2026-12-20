/**
 * Live data from an app in a note (notebook editor, ADR 0520) — pure.
 *
 * A code block with the identifier `morfira-ansicht` names a **released view** of an app (the
 * view register of the assistant, ADR 0099); the notebook shows its rows in its place. For every
 * other Markdown tool it stays an ordinary code block:
 *
 * ```morfira-ansicht
 * app: dachdecker
 * ansicht: auftraege.offene
 * zeilen: 10
 * felder: kunde, betrag
 * sortierung: betrag absteigend
 * ```
 */

export interface ViewSpec {
  /** Short name of the app; empty = the app the notebook is in. */
  app: string;
  /** Key of the view (`<page>.<building block>`). */
  view: string;
  rows: number | null;
  /** Columns in this order; empty = all released ones. */
  fields: string[];
  sort: { field: string; dir: 'asc' | 'desc' } | null;
}

export const VIEW_INFO = /^(morfira-ansicht|morfira-view)$/i;
export const VIEW_FENCE_OPEN = /^[ \t]{0,3}(```|~~~)[ \t]*(morfira-ansicht|morfira-view)[ \t]*$/i;

const KEYS: Record<string, keyof ViewSpec> = {
  app: 'app',
  ansicht: 'view',
  view: 'view',
  zeilen: 'rows',
  rows: 'rows',
  limit: 'rows',
  felder: 'fields',
  fields: 'fields',
  spalten: 'fields',
  sortierung: 'sort',
  sort: 'sort',
};

/** The details from inside the block (pure). Unknown lines are skipped. */
export function parseViewSpec(body: string): ViewSpec {
  const spec: ViewSpec = { app: '', view: '', rows: null, fields: [], sort: null };
  for (const line of body.split(/\r?\n/)) {
    const m = /^\s*([\p{L}-]+)\s*:\s*(.*?)\s*$/u.exec(line);
    const key = m ? KEYS[(m[1] ?? '').toLowerCase()] : undefined;
    const value = m?.[2] ?? '';
    if (!key || !value) continue;
    if (key === 'app') spec.app = value;
    else if (key === 'view') spec.view = value;
    else if (key === 'rows') {
      const n = Number(value);
      if (Number.isInteger(n) && n > 0) spec.rows = Math.min(50, n);
    } else if (key === 'fields') {
      spec.fields = value
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean);
    } else if (key === 'sort') {
      const [field, richtung] = value.split(/\s+/);
      if (field) {
        spec.sort = { field, dir: /^(desc|absteigend|ab)$/i.test(richtung ?? '') ? 'desc' : 'asc' };
      }
    }
  }
  return spec;
}

/** The block as the slash menu inserts it — the view is chosen afterward. */
export function viewBlockTemplate(view = ''): string {
  return `\`\`\`morfira-ansicht\nansicht: ${view}\nzeilen: 10\n\`\`\``;
}

/** Set or add a detail in the block — the other lines stay as they are (pure). */
export function setViewValue(block: string, key: 'app' | 'ansicht', value: string): string {
  const lines = block.split('\n');
  const aliases = Object.entries(KEYS)
    .filter(([, k]) => k === (key === 'ansicht' ? 'view' : 'app'))
    .map(([name]) => name);
  const index = lines.findIndex((l) =>
    aliases.includes((/^\s*([\p{L}-]+)\s*:/u.exec(l)?.[1] ?? '').toLowerCase())
  );
  if (index >= 0) lines[index] = `${key}: ${value}`;
  else lines.splice(1, 0, `${key}: ${value}`);
  return lines.join('\n');
}

/** Cell value as text — objects readable, nothing as `[object Object]`. */
export function viewCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
