import { describe, it, expect } from 'vitest';

import {
  buildTokenGroups,
  filterTokenGroups,
  elementRefGroup,
  catalogCompletionTokens,
  STATIC_GROUPS,
  type TokenCatalogData,
} from '../token-catalog.js';

const catalog: TokenCatalogData = {
  variables: [{ key: 'KUNDEN_URL', value: 'https://crm.example ' }],
  secretKeys: ['smtp'],
  collections: [
    { collection: 'kunden', fields: ['name', 'ort'] },
    { collection: 'notizen', fields: [] },
  ],
};

describe('buildTokenGroups (pure)', () => {
  it('ohne Katalog/Extras bleibt das statische Modell', () => {
    expect(buildTokenGroups(undefined)).toEqual(STATIC_GROUPS);
  });

  it('baut dynamische Gruppen: Variablen mit Wert-Hint, Secret-Refs, Collection-Felder', () => {
    const groups = buildTokenGroups(catalog);
    const byId = new Map(groups.map((g) => [g.id, g]));

    expect(byId.get('variables')!.entries).toEqual([
      { token: '${app.KUNDEN_URL}', hint: 'https://crm.example' },
    ]);
    expect(byId.get('secrets')!.entries[0]!.token).toBe('${secret:db:smtp}');

    const collections = byId.get('collections')!.entries;
    expect(collections).toContainEqual({ token: '${row.name}', hint: 'kunden' });
    // Collection without schema appears as an entry with an explanatory hint instead of field tokens.
    expect(collections).toContainEqual({
      token: 'notizen',
      hint: 'inspector.hintCollectionNoSchema',
    });
  });

  it('stellt Extra-Gruppen (Element-Refs) voran und lässt leere weg', () => {
    const groups = buildTokenGroups(catalog, [elementRefGroup(['umsatz']), elementRefGroup([])]);
    expect(groups[0]!.id).toBe('elements');
    expect(groups[0]!.entries).toEqual([{ token: '${page.elements.umsatz.value}' }]);
    expect(groups.filter((g) => g.id === 'elements')).toHaveLength(1);
  });

  it('kürzt lange Variablen-Werte im Hint', () => {
    const groups = buildTokenGroups({
      variables: [{ key: 'LANG', value: 'x'.repeat(200) }],
      secretKeys: [],
      collections: [],
    });
    const hint = groups.find((g) => g.id === 'variables')!.entries[0]!.hint!;
    expect(hint.length).toBeLessThanOrEqual(61);
    expect(hint.endsWith('…')).toBe(true);
  });
});

describe('filterTokenGroups (pure)', () => {
  const groups = buildTokenGroups(catalog, [elementRefGroup(['umsatz'])]);

  it('findet über Token und Hint, Gruppen ohne Treffer fallen weg', () => {
    const byToken = filterTokenGroups(groups, 'kunden_url');
    expect(byToken).toHaveLength(1);
    expect(byToken[0]!.id).toBe('variables');

    const byHint = filterTokenGroups(groups, 'crm.example');
    expect(byHint[0]!.id).toBe('variables');
  });

  it('leere Suche liefert alles unverändert', () => {
    expect(filterTokenGroups(groups, '  ')).toEqual(groups);
  });
});

describe('catalogCompletionTokens (pure)', () => {
  it('liefert Variablen + Secret-Refs ohne ${} für das Autocomplete', () => {
    expect(catalogCompletionTokens(catalog)).toEqual(['app.KUNDEN_URL', 'secret:db:smtp']);
    expect(catalogCompletionTokens(undefined)).toEqual([]);
  });
});
