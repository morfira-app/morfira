import { describe, it, expect } from 'vitest';
import {
  clientAppScope,
  clientDataSourceView,
  clientElementConfig,
  dataSourceDependencyTokens,
} from '../client-sicht.js';

/**
 * The client view of a page (ADR 0175): what a non-admin gets of the configuration.
 * Compatibility with the viewer is checked by `client-sicht-vertraeglich.test.tsx` in the frontend.
 */

describe('clientDataSourceView — die Quelle bleibt am Server', () => {
  it('eine SQL-Quelle verliert ihren Text und behält Typ und Abhängigkeiten', () => {
    const sicht = clientDataSourceView({
      type: 'sql',
      query:
        "SELECT * FROM kunden WHERE region = ${page.elements.region.value} AND id = ${params.kid|0} AND m = '${app.MANDANT}'",
      connectionId: 4,
    });
    expect(sicht).toEqual({
      type: 'sql',
      dependsOn: ['${page.elements.region}', '${params.kid}'],
    });
  });

  it('eine api-Quelle verliert Adresse, Kopfzeilen, Körper und Connector', () => {
    const sicht = clientDataSourceView({
      type: 'api',
      endpoint: 'https://dienst.example/v1/filme?q=${page.elements.suche.value}',
      httpConnectorId: 7,
      method: 'POST',
      headers: { 'X-Api-Key': '${secret:filmdienst}' },
      body: { token: '${app.DIENST_TOKEN}' },
      rootPath: 'data.items',
      apiPaging: { limitParam: 'limit' },
      assistant: { enabled: true, purpose: 'Filme' },
    });
    expect(sicht).toEqual({ type: 'api', dependsOn: ['${page.elements.suche}'] });
    expect(JSON.stringify(sicht)).not.toMatch(/dienst\.example|secret|DIENST_TOKEN|X-Api-Key/);
  });

  it('record behält die Tabelle (Standard-Aktionen), sse den Pfad in den Rahmen', () => {
    expect(
      clientDataSourceView({ type: 'record', collection: 'kunden', filters: { owner: '${user.USERNAME}' } })
    ).toEqual({ type: 'record', collection: 'kunden' });
    expect(
      clientDataSourceView({ type: 'sse', endpoint: '/strom', httpConnectorId: 2, rootPath: 'runs' })
    ).toEqual({ type: 'sse', rootPath: 'runs' });
    // Only for the type that reads it: the server evaluates the `rootPath` of an api source.
    expect(clientDataSourceView({ type: 'api', rootPath: 'x' })).toEqual({ type: 'api' });
  });

  it('keine Quelle bleibt keine, eine vorhandene bleibt vorhanden', () => {
    expect(clientDataSourceView(null)).toBeNull();
    expect(clientDataSourceView(undefined)).toBeNull();
    // Mere presence already controls reloading and publishing — even without a type.
    expect(clientDataSourceView({ query: 'SELECT 1' })).toEqual({});
  });

  it('die Hülsen sind ohne Feld und doppelt nur einmal', () => {
    expect(
      dataSourceDependencyTokens({
        a: '${page.elements.t.value.id} ${page.elements.t.rows.0.x}',
        b: ['${params.p}', '${params.p}', '${flow.f}', '${user.USERNAME}', '${page.PAGE_ID}'],
      })
    ).toEqual(['${page.elements.t}', '${params.p}']);
  });
});

describe('clientElementConfig — die Oberfläche bleibt, die Server-Quellen gehen', () => {
  it('Kontextquellen der Laufzeit-KI schrumpfen auf ihren Typ, die Anzahl bleibt', () => {
    const cfg = clientElementConfig({
      systemPrompt: 'Du hilfst.',
      contextSources: [
        { type: 'sql', query: 'SELECT * FROM gehalt', label: 'Gehälter' },
        { type: 'schema', maxTables: 5 },
      ],
    }) as Record<string, unknown>;
    expect(cfg).toEqual({ systemPrompt: 'Du hilfst.', contextSources: [{ type: 'sql' }, { type: 'schema' }] });
  });

  it('die eigene Quelle eines Auswahlfelds wird zur Client-Sicht, Verweis und Felder bleiben', () => {
    const cfg = clientElementConfig({
      collection: 'agenten',
      fields: [
        {
          name: 'modell',
          type: 'select',
          optionsSource: {
            valueField: 'id',
            labelField: 'name',
            source: { type: 'api', endpoint: '/intern/modelle', httpConnectorId: 9 },
          },
        },
        { name: 'ziel', type: 'select', optionsSource: { ref: 'liste', valueField: 'id' } },
      ],
    }) as { fields: Array<Record<string, unknown>> };
    expect(cfg.fields[0]!['optionsSource']).toEqual({
      valueField: 'id',
      labelField: 'name',
      source: { type: 'api' },
    });
    expect(cfg.fields[1]!['optionsSource']).toEqual({ ref: 'liste', valueField: 'id' });
  });

  it('alles andere bleibt unverändert', () => {
    const roh = { title: 'T', options: { rowActions: [{ url: '/x/${row.id}' }] }, n: 3, leer: null };
    expect(clientElementConfig(roh)).toEqual(roh);
  });
});

describe('clientAppScope — nur die Variablen, die die Seite nennt', () => {
  const app = {
    APP_ID: 1,
    APP_NAME: 'Demo',
    SICHTBAR: 'a',
    OHNE_BEREICH: 'b',
    PFAD: 'c',
    NUR_IN_DER_QUELLE: 'd',
    SAMMLUNG: 'e',
  };

  it('behält System-Schlüssel und jede genannte Variable, egal in welcher Schreibweise', () => {
    const geliefert = [
      { config: { knowledgeBase: '${app.SICHTBAR}' } },
      { config: { content: 'Hallo ${OHNE_BEREICH}' } },
      { config: { options: { pendingParams: ['app.PFAD'] } } },
      // The source is now present only as a client view — its `${app.NUR_IN_DER_QUELLE}` is gone.
      { data_source: { type: 'sql' } },
      // A partial word does not count: `WISSEN_SAMMLUNG` does not name `SAMMLUNG`.
      { config: { text: '${app.WISSEN_SAMMLUNG}' } },
    ];
    expect(clientAppScope(app, geliefert)).toEqual({
      APP_ID: 1,
      APP_NAME: 'Demo',
      SICHTBAR: 'a',
      OHNE_BEREICH: 'b',
      PFAD: 'c',
    });
  });

  it('ohne Nennung bleiben nur die System-Schlüssel', () => {
    expect(clientAppScope(app, { elements: [] })).toEqual({ APP_ID: 1, APP_NAME: 'Demo' });
  });
});
