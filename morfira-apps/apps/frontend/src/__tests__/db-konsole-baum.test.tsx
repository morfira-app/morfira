// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import '../lib/i18n.js';
import i18n from 'i18next';
import SchemaTree from '../features/admin/db-console/SchemaTree.js';
import SourcePicker from '../features/admin/db-console/SourcePicker.js';
import {
  columnKey,
  fkTargets,
  groupBySchema,
} from '../features/admin/db-console/schema-tree-model.js';
import type { SchemaIntrospection } from '../features/sql/use-schema.js';

/**
 * Guard for phase 0 of the database administration (L2/L3): the DB console's tree shows what the
 * introspection always supplied — views as queries behind the tables, foreign keys at
 * their column —, and the source selection lists global connectors as a group of their own.
 */

const t = i18n.t.bind(i18n);

const SCHEMA: SchemaIntrospection = {
  tables: [
    {
      schema: 'kino',
      name: 'aktuell',
      kind: 'view',
      columns: [{ name: 'titel', dataType: 'text' }],
    },
    { schema: 'kino', name: 'ausleihen', columns: [{ name: 'film', dataType: 'text' }] },
    { schema: 'kino', name: 'filme', columns: [{ name: 'record_key', dataType: 'text' }] },
  ],
  foreignKeys: [
    {
      schema: 'kino',
      table: 'ausleihen',
      column: 'film',
      refSchema: 'kino',
      refTable: 'filme',
      refColumn: 'record_key',
    },
    {
      schema: 'kino',
      table: 'ausleihen',
      column: 'kunde',
      refSchema: 'stammdaten',
      refTable: 'kunden',
      refColumn: 'record_key',
    },
  ],
};

describe('Baum der DB-Konsole', () => {
  it('stellt Views hinter die Tabellen, sonst alphabetisch', () => {
    const kino = groupBySchema(SCHEMA.tables).get('kino') ?? [];
    expect(kino.map((x) => x.name)).toEqual(['ausleihen', 'filme', 'aktuell']);
  });

  it('nennt das Verweisziel, das Schema nur, wenn es ein anderes ist', () => {
    const targets = fkTargets(SCHEMA.foreignKeys);
    expect(targets.get(columnKey('kino', 'ausleihen', 'film'))).toBe('filme.record_key');
    expect(targets.get(columnKey('kino', 'ausleihen', 'kunde'))).toBe(
      'stammdaten.kunden.record_key'
    );
    expect(targets.get(columnKey('kino', 'filme', 'record_key'))).toBeUndefined();
  });

  it('trägt am View ein Etikett, an Tabellen keines', () => {
    const html = renderToStaticMarkup(
      createElement(SchemaTree, { schema: SCHEMA, isLoading: false, onInsert: () => undefined })
    );
    expect(html.match(/data-testid="schema-tree-view-badge"/g)).toHaveLength(1);
    expect(html).toContain(t('dbConsole.viewBadge'));
    // Order in the markup: tables, then the query.
    expect(html.indexOf('>filme<')).toBeLessThan(html.indexOf('>aktuell<'));
  });
});

describe('Quellenauswahl der DB-Konsole', () => {
  it('führt globale Connectoren als eigene Gruppe, die übrigen je App', () => {
    const html = renderToStaticMarkup(
      createElement(SourcePicker, {
        sources: {
          localPoolAvailable: true,
          connectors: [
            { connectorId: 9, name: 'ERP', type: 'mssql', appId: null, appName: null },
            { connectorId: 7, name: 'CRM', type: 'postgres', appId: 2, appName: 'Sales' },
          ],
        },
        value: null,
        onChange: () => undefined,
      })
    );
    expect(html).toContain(`label="${t('dbConsole.globalGroup')}"`);
    expect(html).toContain('label="Sales"');
    expect(html).toContain('ERP (mssql)');
  });
});
