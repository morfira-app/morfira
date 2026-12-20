import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';

/**
 * Token autocomplete for CodeMirror SQL/text fields. Triggers inside an unclosed `${ … }` and
 * suggests the available scopes/keys (params, page, user, app, flow, sys, vars) plus the current
 * page's element refs as `page.elements.<ref>.value`. Source is the known token model — no backend.
 */
const SCOPE_SUGGESTIONS = [
  'params.',
  'page.',
  'user.',
  'app.',
  'flow.',
  'sys.',
  'vars.',
  'page.PAGE_ID',
  'page.PAGE_SLUG',
  'page.PAGE_NAME',
  'user.USERNAME',
  'user.DISPLAY_NAME',
  'user.USER_ID',
  'app.APP_ID',
  'app.APP_NAME',
  'app.APP_SLUG',
  'sys.CURRENT_DATE',
  'sys.CURRENT_DATETIME',
  'sys.CURRENT_TIMESTAMP',
  'sys.LOCALE',
];

/**
 * Pure core: given the document text *before the cursor*, the page's element refs and optional
 * dynamic tokens (app variables, secret refs — from the token catalog, ADR 0054), returns the
 * replace-from offset + token-path options — or `null` when the cursor is not inside an unclosed
 * `${ … }`. Exported for unit testing.
 */
export function completeTokenAt(
  before: string,
  refs: string[],
  extra: string[] = []
): { from: number; options: string[] } | null {
  const open = before.lastIndexOf('${');
  if (open === -1) return null;
  const between = before.slice(open + 2);
  if (between.includes('}')) return null; // token already closed before the cursor

  const options = [...SCOPE_SUGGESTIONS, ...refs.map((r) => `page.elements.${r}.value`), ...extra];
  return { from: open + 2, options };
}

/**
 * CodeMirror extension. `getRefs`/`getExtra` are read lazily so they always reflect the current
 * page respectively the freshly loaded token catalog (no stale closure).
 */
export function tokenCompletion(getRefs: () => string[], getExtra?: () => string[]) {
  const source = (context: CompletionContext): CompletionResult | null => {
    const before = context.state.sliceDoc(0, context.pos);
    const res = completeTokenAt(before, getRefs(), getExtra?.() ?? []);
    if (!res) return null;
    const options: Completion[] = res.options.map((label) => ({ label, type: 'variable' }));
    return { from: res.from, options, validFor: /^[\w.:-]*$/ };
  };
  return autocompletion({ override: [source] });
}
