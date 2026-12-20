import { describe, it, expect } from 'vitest';
import {
  configFieldOptionSourcesToNames,
  configFieldOptionSourcesToIds,
} from '../services/app-transfer.js';

/**
 * A select field's own data source travels via names, not via identifiers.
 *
 * `optionsSource.source` (A7) sits in a place that the transfer did not know: not in the element's
 * `data_source`, but deep in its config. Without translation `_httpConnectorName` travelled
 * unchanged into the target instance — the source found no connector, and the
 * select field stayed **empty**, while route and configuration looked right. On the live
 * instance `core-admin` has a different identifier than in the instance exported from.
 *
 * Exactly the case ADR 0156 warns about: “a forgotten mapper would be exactly the bug that was fixed.”
 */

const HTTP_IDS: Record<string, number> = { 'core-admin': 143 };
const HTTP_NAMEN: Record<number, string> = { 50: 'core-admin' };
const httpIdToName = (id: number) => HTTP_NAMEN[id];
const httpNameToId = (name: string) => HTTP_IDS[name];
const sqlIdToName = (id: number) => (id === 7 ? 'lager-db' : undefined);
const sqlNameToId = (name: string) => (name === 'lager-db' ? 99 : undefined);

const configMit = (source: Record<string, unknown>) => ({
  fields: [
    { name: 'name', type: 'text' },
    { name: 'model', type: 'select', optionsSource: { source, valueField: 'name' } },
  ],
});
const quelleVon = (cfg: Record<string, unknown>) =>
  (cfg['fields'] as Record<string, unknown>[])[1]!['optionsSource'] as {
    source: Record<string, unknown>;
  };

describe('Transfer: die Quelle eines Auswahlfelds', () => {
  it('wird beim Export zum Connector-NAMEN', () => {
    const aus = configFieldOptionSourcesToNames(
      configMit({ type: 'api', httpConnectorId: 50, endpoint: '/x' }),
      sqlIdToName,
      httpIdToName
    );
    expect(quelleVon(aus).source).toEqual({
      type: 'api',
      endpoint: '/x',
      _httpConnectorName: 'core-admin',
    });
  });

  it('wird beim Import zur Kennung DIESER Instanz', () => {
    const ein = configFieldOptionSourcesToIds(
      configMit({ type: 'api', _httpConnectorName: 'core-admin', endpoint: '/x' }),
      sqlNameToId,
      httpNameToId
    );
    // 143 instead of 50: the source instance's identifier would be a foreign connector here.
    expect(quelleVon(ein).source).toEqual({ type: 'api', endpoint: '/x', httpConnectorId: 143 });
  });

  it('übersetzt auch SQL-Verbindungen', () => {
    const aus = configFieldOptionSourcesToNames(
      configMit({ type: 'sql', connectionId: 7, query: 'SELECT 1' }),
      sqlIdToName,
      httpIdToName
    );
    expect(quelleVon(aus).source['_connectorName']).toBe('lager-db');
  });

  it('lässt ein Feld ohne eigene Quelle unberührt', () => {
    const cfg = {
      fields: [{ name: 'model', type: 'select', optionsSource: { ref: 'modelle', valueField: 'n' } }],
    };
    expect(configFieldOptionSourcesToNames(cfg, sqlIdToName, httpIdToName)).toEqual(cfg);
    expect(configFieldOptionSourcesToIds(cfg, sqlNameToId, httpNameToId)).toEqual(cfg);
  });

  it('lässt eine Config ohne Felder unberührt', () => {
    const cfg = { title: 'ohne Felder' };
    expect(configFieldOptionSourcesToNames(cfg, sqlIdToName, httpIdToName)).toBe(cfg);
  });

  it('überlebt den Rundlauf Export → Import', () => {
    const start = configMit({ type: 'api', httpConnectorId: 50, endpoint: '/models' });
    const zurueck = configFieldOptionSourcesToIds(
      configFieldOptionSourcesToNames(start, sqlIdToName, httpIdToName),
      sqlNameToId,
      httpNameToId
    );
    expect(quelleVon(zurueck).source).toEqual({
      type: 'api',
      endpoint: '/models',
      httpConnectorId: 143,
    });
  });
});
