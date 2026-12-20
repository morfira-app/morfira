// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { PostgreSQL, MySQL, MSSQL } from '@codemirror/lang-sql';
import { connectorTypeToDialect, builderDialect, dialectOf } from '../dialect.js';

describe('connectorTypeToDialect', () => {
  it('maps connector types to CodeMirror dialects, defaulting to postgres', () => {
    expect(connectorTypeToDialect('postgres')).toBe(PostgreSQL);
    expect(connectorTypeToDialect('mysql')).toBe(MySQL);
    expect(connectorTypeToDialect('mssql')).toBe(MSSQL);
    expect(connectorTypeToDialect(undefined)).toBe(PostgreSQL);
  });
});

describe('builderDialect', () => {
  it('quotes dotted identifiers per dialect', () => {
    expect(builderDialect('postgres').quote('a.b')).toBe('"a"."b"');
    expect(builderDialect('mysql').quote('a.b')).toBe('`a`.`b`');
    expect(builderDialect('mssql').quote('a.b')).toBe('[a].[b]');
  });

  it('escapes the closing delimiter', () => {
    expect(builderDialect('postgres').quote('a"b')).toBe('"a""b"');
    expect(builderDialect('mssql').quote('a]b')).toBe('[a]]b]');
  });

  it('flags TOP-N only for mssql', () => {
    expect(builderDialect('mssql').usesTopN).toBe(true);
    expect(builderDialect('postgres').usesTopN).toBe(false);
    expect(builderDialect('mysql').usesTopN).toBe(false);
  });
});

describe('dialectOf — Dialekt aus losen Connector-Listen (Aktions-Schritte, Berichte, DB-Konsole)', () => {
  it('nimmt bei remote den am Connector festgehaltenen Dialekt, nicht den Typ', () => {
    expect(dialectOf({ type: 'remote', config: { dialect: 'mssql' } })).toBe('mssql');
    expect(dialectOf({ type: 'remote', config: null })).toBe('postgres');
  });

  it('nimmt sonst den Typ und kennt unbekannte Typen nicht', () => {
    expect(dialectOf({ type: 'mariadb' })).toBe('mariadb');
    expect(dialectOf({ type: 'oracle' })).toBeUndefined();
    expect(dialectOf(undefined)).toBeUndefined();
  });
});
