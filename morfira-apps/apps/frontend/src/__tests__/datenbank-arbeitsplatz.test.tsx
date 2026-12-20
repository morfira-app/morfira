import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../lib/i18n.js';
import i18n from 'i18next';
import DatabaseTree from '../features/admin/database/DatabaseTree.js';
import StructureTab from '../features/admin/database/StructureTab.js';
import RelationsTab from '../features/admin/database/RelationsTab.js';
import {
  fieldRules,
  foreignSections,
  historyLine,
  objectKey,
  previewSql,
  relationsOf,
  restoreTargetName,
  type AuditRow,
  type DbObject,
} from '../features/admin/database/database-model.js';
import type { SchemaIntrospection } from '../features/sql/use-schema.js';

/**
 * Guard for phase 1 of the database administration — the “Datenbank” (database) workbench of an app: what the
 * tree shows (own schema, only released foreign ones, external sources), what it derives from it
 * (relations in both directions, preview SQL per dialect) and how the history reads both forms of the
 * log (before and after ADR 0229).
 */

const t = i18n.t.bind(i18n);

const INTRO: SchemaIntrospection = {
  tables: [
    { schema: 'kino', name: 'filme', columns: [{ name: 'record_key', dataType: 'text' }] },
    { schema: 'kino', name: 'ausleihen', columns: [{ name: 'kunde', dataType: 'text' }] },
    { schema: 'stamm', name: 'top_kunden', kind: 'view', columns: [] },
    { schema: 'stamm', name: 'kunden', columns: [{ name: 'record_key', dataType: 'text' }] },
    // Visible, but not released — must not appear as “freigegeben” (released).
    { schema: 'public', name: 'spatial_ref_sys', columns: [] },
  ],
  foreignKeys: [
    {
      schema: 'kino',
      table: 'ausleihen',
      column: 'kunde',
      refSchema: 'stamm',
      refTable: 'kunden',
      refColumn: 'record_key',
    },
    {
      schema: 'kino',
      table: 'ausleihen',
      column: 'film',
      refSchema: 'kino',
      refTable: 'filme',
      refColumn: 'record_key',
    },
  ],
};

describe('Modell des Arbeitsplatzes', () => {
  it('fremde Schemata nur mit Freigabe, Views hinter den Tabellen, leere Freigabe bleibt stehen', () => {
    const sections = foreignSections(INTRO, [
      { zielSchema: 'stamm', zielName: 'Stammdaten', recht: 'lesen' },
      { zielSchema: 'leer', zielName: null, recht: 'schreiben' },
    ]);
    expect(sections.map((s) => s.schema)).toEqual(['stamm', 'leer']);
    expect(sections[0]?.tables.map((x) => x.name)).toEqual(['kunden', 'top_kunden']);
    expect(sections[1]?.tables).toEqual([]);
  });

  it('Beziehungen in beide Richtungen', () => {
    const filme = relationsOf(INTRO, 'kino', 'filme');
    expect(filme.outgoing).toEqual([]);
    expect(filme.incoming.map((fk) => `${fk.table}.${fk.column}`)).toEqual(['ausleihen.film']);
    const ausleihen = relationsOf(INTRO, 'kino', 'ausleihen');
    expect(ausleihen.outgoing.map((fk) => fk.refTable)).toEqual(['kunden', 'filme']);
    expect(ausleihen.incoming).toEqual([]);
  });

  it('Vorschau-SQL folgt dem Dialekt — LIMIT, TOP, Quoting', () => {
    expect(previewSql('stamm', 'kunden')).toMatch(/FROM "stamm"\."kunden"[\s\S]*LIMIT 25/);
    expect(previewSql('dbo', 'Kunden', 'mssql')).toMatch(/SELECT TOP 25 \*/);
    expect(previewSql('dbo', 'Kunden', 'mssql')).toContain('[dbo].[Kunden]');
    expect(previewSql('erp', 'kunden', 'mysql')).toContain('`erp`.`kunden`');
    // An own query is read unqualified — the app role's search path finds it.
    expect(previewSql('', 'offene_posten')).toMatch(/FROM "offene_posten"/);
  });

  it('Objektschlüssel sind über alle Arten eindeutig', () => {
    const objects: DbObject[] = [
      { kind: 'table', name: 'kunden', count: 1 },
      { kind: 'query', name: 'kunden', aktiv: true },
      {
        kind: 'foreign',
        schema: 'stamm',
        name: 'kunden',
        appName: null,
        recht: 'lesen',
        isView: false,
      },
      {
        kind: 'external',
        connectorId: 3,
        connectorName: 'ERP',
        schema: 'stamm',
        name: 'kunden',
        isView: false,
      },
      { kind: 'console' },
    ];
    expect(new Set(objects.map(objectKey)).size).toBe(objects.length);
  });

  it('Verlauf liest das ausführliche Protokoll (ADR 0229) und das knappe davor', () => {
    const neu: AuditRow = {
      id: 1,
      username: 'anna',
      action: 'update',
      object_type: 'application_record_schema',
      object_id: 'filme',
      before: { fields: [] },
      after: {
        via: 'agent',
        changes: [
          { kind: 'field_added', field: 'jahr' },
          { kind: 'type_changed', field: 'nr' },
        ],
        lostValues: 3,
      },
      created_at: '2026-10-06T08:00:00Z',
    };
    expect(historyLine(neu)).toMatchObject({
      via: 'agent',
      changes: ['field_added: jahr', 'type_changed: nr'],
      lostValues: 3,
    });
    const alt: AuditRow = { ...neu, id: 2, after: { collection: 'filme', fieldCount: 4 } };
    expect(historyLine(alt)).toMatchObject({ changes: [], fieldCount: 4 });
    expect(historyLine(alt).via).toBeUndefined();
    const geloescht: AuditRow = {
      ...neu,
      id: 3,
      action: 'delete',
      after: null,
      before: { via: 'admin', deletedRecords: 12 },
    };
    expect(historyLine(geloescht)).toMatchObject({ via: 'admin', deletedRecords: 12 });
  });

  it('Verlauf zeigt Exporte mit Format und Zeilen, abgebrochene als solche (Phase 2)', () => {
    const exp: AuditRow = {
      id: 4,
      username: 'anna',
      action: 'export',
      object_type: 'db_export',
      object_id: 'filme',
      before: null,
      after: { source: 'table', format: 'xlsx', rowCount: 838, aborted: true },
      created_at: '2026-10-06T09:00:00Z',
    };
    expect(historyLine(exp)).toMatchObject({
      exportFormat: 'xlsx',
      exportRows: 838,
      exportAborted: true,
    });
    // A schema entry with `rowCount` is not an export.
    expect(historyLine({ ...exp, action: 'update' }).exportRows).toBeUndefined();
  });
});

function render(node: ReturnType<typeof createElement>): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, node));
}

describe('Baum des Arbeitsplatzes', () => {
  const base = {
    appId: 1,
    dbSchema: 'kino',
    tables: [{ collection: 'filme', count: 838 }],
    queries: [{ name: 'offene_posten', aktiv: false }],
    snapshots: [],
    selectedKey: 'table:filme',
    onSelect: () => undefined,
  };

  it('ohne Freigaben: der Hinweis auf die Daten-App; Konsole nur mit Quellen-Zugang', () => {
    const html = render(
      createElement(DatabaseTree, { ...base, foreign: [], externals: undefined })
    );
    expect(html).toContain(t('database.ownSchema', { schema: 'kino' }));
    expect(html).toContain('>filme<');
    expect(html).toContain('>838<');
    expect(html).toContain(t('database.inactive'));
    expect(html).toContain(t('database.foreignNone'));
    // Console switched off → neither external sources nor console.
    expect(html).not.toContain(t('database.externalSection'));
    expect(html).not.toContain('database-open-console');
    expect(html).toContain('aria-current="true"');
  });

  it('mit Freigabe und Quellen: fremdes Schema mit Recht, Quellen, Konsole', () => {
    const html = render(
      createElement(DatabaseTree, {
        ...base,
        foreign: foreignSections(INTRO, [
          { zielSchema: 'stamm', zielName: 'Stammdaten', recht: 'lesen' },
        ]),
        externals: [{ connectorId: 9, name: 'ERP', type: 'mssql', appId: null, appName: null }],
      })
    );
    expect(html).toContain(`Stammdaten · ${t('database.rightRead')}`);
    expect(html).toContain('>kunden<');
    expect(html).not.toContain('spatial_ref_sys');
    expect(html).toContain('ERP (mssql)');
    expect(html).toContain('database-open-console');
  });
});

describe('Papierkorb (ADR 0232)', () => {
  it('schlägt den alten Namen vor, wenn er frei ist — sonst einen freien', () => {
    expect(restoreTargetName('ausleihen', new Set(['filme']))).toBe('ausleihen');
    expect(restoreTargetName('filme', new Set(['filme']))).toBe('filme_wiederhergestellt');
    expect(restoreTargetName('filme', new Set(['filme', 'filme_wiederhergestellt']))).toBe(
      'filme_wiederhergestellt_2'
    );
  });

  it('der Baum zeigt Schnappschüsse mit ihrem Anlass, leer einen Hinweis', () => {
    const leer = render(
      createElement(DatabaseTree, {
        appId: 1,
        dbSchema: 'kino',
        tables: [],
        queries: [],
        foreign: [],
        externals: undefined,
        snapshots: [],
        selectedKey: null,
        onSelect: () => undefined,
      })
    );
    expect(leer).toContain(t('database.trashNone'));
    const voll = render(
      createElement(DatabaseTree, {
        appId: 1,
        dbSchema: 'kino',
        tables: [],
        queries: [],
        foreign: [],
        externals: undefined,
        snapshots: [
          {
            id: 7,
            collection: 'ausleihen',
            reason: 'drop',
            rowCount: 1,
            fieldCount: 3,
            createdBy: 'anna',
            createdAt: '2026-10-06T08:00:00Z',
            expiresAt: '2026-10-20T08:00:00Z',
          },
        ],
        selectedKey: 'snapshot:7',
        onSelect: () => undefined,
      })
    );
    expect(voll).toContain('database-node-snapshot:7');
    expect(voll).toContain(t('database.snapshotReasonShort.drop'));
    expect(voll).toContain('aria-current="true"');
  });
});

describe('Reiter', () => {
  it('Struktur nennt Schlüssel, Pflicht, Verweis, Auto-Wert und Auswahlwerte', () => {
    const regeln = (f: Parameters<typeof fieldRules>[0]) =>
      fieldRules(f, 'nr').map((r) => t(r.key, r.params ?? {}));
    expect(
      regeln({ name: 'nr', type: 'number', required: true, auto: { kind: 'sequence' } })
    ).toEqual([t('database.ruleKey'), t('database.ruleRequired'), t('database.ruleAuto')]);
    expect(
      regeln({ name: 'kunde', type: 'reference', reference: { collection: 'kunden' } })
    ).toEqual([t('database.ruleReference', { target: 'kunden' })]);
    expect(regeln({ name: 'status', type: 'select', options: ['offen', 'bezahlt'] })).toEqual([
      t('database.ruleOptions', { count: 2 }),
    ]);
    // Uniqueness and key bring the index with them — it does not appear twice.
    expect(regeln({ name: 'mail', type: 'text', unique: true, indexed: true })).toEqual([
      t('database.ruleUnique'),
    ]);
  });

  it('Struktur eines nur lesbaren Objekts: die Spalten der Introspektion', () => {
    const html = renderToStaticMarkup(
      createElement(StructureTab, { columns: [{ name: 'record_key', dataType: 'text' }] })
    );
    expect(html).toContain('record_key');
  });

  it('Beziehungen: Ziel im eigenen Schema ohne Präfix, fremdes mit', () => {
    const html = renderToStaticMarkup(
      createElement(RelationsTab, {
        relations: relationsOf(INTRO, 'kino', 'ausleihen'),
        schema: 'kino',
      })
    );
    expect(html).toContain('kunde → stamm.kunden.record_key');
    expect(html).toContain('film → filme.record_key');
  });
});
