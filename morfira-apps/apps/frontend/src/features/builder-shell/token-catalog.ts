/**
 * Context inspector “Verfügbare Variablen” (available variables) (ADR 0054) — pure data model.
 *
 * Builds the panel's group structure from the static token model (scope prefixes/system keys, identical to
 * `token-completion`) and the backend's dynamic app catalog
 * (`GET /api/admin/apps/:appId/token-catalog`: variables, secret refs, collections).
 * Labels are i18n keys — the component translates.
 */

export interface TokenCatalogData {
  variables: Array<{ key: string; value: string }>;
  secretKeys: string[];
  collections: Array<{ collection: string; fields: string[] }>;
}

export interface TokenEntry {
  /** Insert/copy form, e.g. `${app.KUNDEN_URL}`. */
  token: string;
  /** Short context (value, collection, explanation) — already translated or raw value. */
  hint?: string;
}

export interface TokenGroup {
  id: string;
  /** i18n key (`inspector.group…`) — the component translates. */
  labelKey: string;
  entries: TokenEntry[];
}

const MAX_HINT_CHARS = 60;

function hintValue(value: string): string {
  const oneLine = value.replace(/\s+/g, ' ').trim();
  return oneLine.length > MAX_HINT_CHARS ? `${oneLine.slice(0, MAX_HINT_CHARS)}…` : oneLine;
}

/** Static token model (congruent with `token-completion.ts` — one truth). */
export const STATIC_GROUPS: TokenGroup[] = [
  {
    id: 'params',
    labelKey: 'inspector.groupParams',
    entries: [{ token: '${params.<name>}', hint: 'inspector.hintParams' }],
  },
  {
    id: 'page',
    labelKey: 'inspector.groupPage',
    entries: [
      { token: '${page.PAGE_ID}' },
      { token: '${page.PAGE_SLUG}' },
      { token: '${page.PAGE_NAME}' },
    ],
  },
  {
    id: 'user',
    labelKey: 'inspector.groupUser',
    entries: [
      { token: '${user.USERNAME}' },
      { token: '${user.DISPLAY_NAME}' },
      { token: '${user.USER_ID}' },
    ],
  },
  {
    id: 'sys',
    labelKey: 'inspector.groupSys',
    entries: [
      { token: '${sys.CURRENT_DATE}' },
      { token: '${sys.CURRENT_DATETIME}' },
      { token: '${sys.CURRENT_TIMESTAMP}' },
      { token: '${sys.LOCALE}' },
    ],
  },
  {
    id: 'appmeta',
    labelKey: 'inspector.groupAppMeta',
    entries: [
      { token: '${app.APP_ID}' },
      { token: '${app.APP_NAME}' },
      { token: '${app.APP_SLUG}' },
    ],
  },
  {
    id: 'flow',
    labelKey: 'inspector.groupFlow',
    entries: [{ token: '${flow.<name>}', hint: 'inspector.hintFlow' }],
  },
  {
    id: 'vars',
    labelKey: 'inspector.groupVars',
    entries: [{ token: '${vars.<name>}', hint: 'inspector.hintVars' }],
  },
];

/** Element refs of the open page (page builder) as a group of their own. */
export function elementRefGroup(refs: string[]): TokenGroup {
  return {
    id: 'elements',
    labelKey: 'inspector.groupElements',
    entries: refs.map((ref) => ({ token: `\${page.elements.${ref}.value}` })),
  };
}

/** Gesamtstruktur: dynamischer Katalog + Extra-Gruppen (z. B. Element-Refs) + statisches Modell. */
export function buildTokenGroups(
  catalog: TokenCatalogData | undefined,
  extraGroups: TokenGroup[] = []
): TokenGroup[] {
  const dynamic: TokenGroup[] = [];
  if (catalog) {
    if (catalog.variables.length > 0) {
      dynamic.push({
        id: 'variables',
        labelKey: 'inspector.groupVariables',
        entries: catalog.variables.map((v) => ({
          token: `\${app.${v.key}}`,
          hint: hintValue(v.value),
        })),
      });
    }
    if (catalog.secretKeys.length > 0) {
      dynamic.push({
        id: 'secrets',
        labelKey: 'inspector.groupSecrets',
        entries: catalog.secretKeys.map((key) => ({
          token: `\${secret:db:${key}}`,
          hint: 'inspector.hintSecret',
        })),
      });
    }
    if (catalog.collections.length > 0) {
      dynamic.push({
        id: 'collections',
        labelKey: 'inspector.groupCollections',
        entries: catalog.collections.flatMap((c) =>
          c.fields.length > 0
            ? c.fields.map((f) => ({ token: `\${row.${f}}`, hint: c.collection }))
            : [{ token: c.collection, hint: 'inspector.hintCollectionNoSchema' }]
        ),
      });
    }
  }
  return [...extraGroups.filter((g) => g.entries.length > 0), ...dynamic, ...STATIC_GROUPS];
}

/** Search across token + hint; empty groups drop out. Empty query = everything. */
export function filterTokenGroups(groups: TokenGroup[], query: string): TokenGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups;
  return groups
    .map((g) => ({
      ...g,
      entries: g.entries.filter(
        (e) => e.token.toLowerCase().includes(q) || (e.hint ?? '').toLowerCase().includes(q)
      ),
    }))
    .filter((g) => g.entries.length > 0);
}

/**
 * Completion entries (without `${}`) for the CodeMirror token autocomplete — feeds the
 * dynamic suggestions in addition to the static model of `token-completion`.
 */
export function catalogCompletionTokens(catalog: TokenCatalogData | undefined): string[] {
  if (!catalog) return [];
  return [
    ...catalog.variables.map((v) => `app.${v.key}`),
    ...catalog.secretKeys.map((key) => `secret:db:${key}`),
  ];
}
