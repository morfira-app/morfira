import { describe, it, expect } from 'vitest';
import { fragmentConfigFromTransfer, fragmentConfigToTransfer } from '../services/app-transfer.js';

/**
 * Fragments translate their connector references like page elements (ADR 0062, addendum).
 *
 * Until 2026-09-17 fragment configs travelled raw. In the Core console bundle there was therefore
 * `httpConnectorId: 50` — the identifier of the development instance. On a production instance
 * `core-admin` is 143, and five pages reported “HTTP connector 50 not found”.
 */
describe('Fragment-Connectoren überleben Export und Import', () => {
  const httpIdToName = (id: number) => (id === 50 ? 'core-admin' : undefined);
  const httpNameToId = (n: string) => (n === 'core-admin' ? 143 : undefined);
  const sqlIdToName = (id: number) => (id === 9 ? 'Lager' : undefined);
  const sqlNameToId = (n: string) => (n === 'Lager' ? 21 : undefined);

  const ausDerQuelle = {
    params: [{ key: 'resource' }],
    elements: [
      {
        element_type: 'table',
        ref_name: 'list',
        config: { columns: [], options: { rowActions: [{ _actionName: 'delete' }] } },
        data_source: {
          type: 'api',
          method: 'GET',
          endpoint: '/api/v1/admin/${param.resource}',
          httpConnectorId: 50,
        },
      },
      {
        element_type: 'table',
        ref_name: 'bestand',
        config: {},
        data_source: { type: 'sql', connectionId: 9, query: 'SELECT 1' },
      },
      {
        element_type: 'image',
        ref_name: 'bild',
        config: { imageConnectorId: 50 },
        data_source: null,
      },
    ],
    actions: [
      {
        name: 'delete',
        config: { nodes: [{ id: 'h', type: 'http_request', httpConnectorId: 50, url: '/x' }] },
      },
    ],
    layout: [{ ref: 'list', x: 0, y: 0, w: 12, h: 4 }],
  };

  it('schreibt beim Export Namen statt Kennungen — Datenquellen, Bild und Action-Schritte', () => {
    const bündel = fragmentConfigToTransfer(ausDerQuelle, sqlIdToName, httpIdToName);
    const [liste, bestand, bild] = bündel['elements'] as Record<string, Record<string, unknown>>[];
    expect(liste!['data_source']).toEqual({
      type: 'api',
      method: 'GET',
      endpoint: '/api/v1/admin/${param.resource}',
      _httpConnectorName: 'core-admin',
    });
    expect(bestand!['data_source']).toEqual({
      type: 'sql',
      query: 'SELECT 1',
      _connectorName: 'Lager',
    });
    expect(bild!['config']).toEqual({ _imageConnectorName: 'core-admin' });
    const [aktion] = bündel['actions'] as { config: { nodes: Record<string, unknown>[] } }[];
    expect(aktion!.config.nodes[0]).toEqual({
      id: 'h',
      type: 'http_request',
      url: '/x',
      _httpConnectorName: 'core-admin',
    });
    // What has nothing to do with connectors stays untouched.
    expect(bündel['params']).toEqual(ausDerQuelle.params);
    expect(bündel['layout']).toEqual(ausDerQuelle.layout);
    expect((liste!['config'] as Record<string, unknown>)['options']).toEqual({
      rowActions: [{ _actionName: 'delete' }],
    });
  });

  it('setzt beim Import die Kennungen der Zielinstanz — der Fall 50 → 143', () => {
    const bündel = fragmentConfigToTransfer(ausDerQuelle, sqlIdToName, httpIdToName);
    const ziel = fragmentConfigFromTransfer(bündel, sqlNameToId, httpNameToId);
    const [liste, bestand, bild] = ziel['elements'] as Record<string, Record<string, unknown>>[];
    expect(liste!['data_source']).toMatchObject({ httpConnectorId: 143 });
    expect(liste!['data_source']).not.toHaveProperty('_httpConnectorName');
    expect(bestand!['data_source']).toMatchObject({ connectionId: 21 });
    expect(bild!['config']).toEqual({ imageConnectorId: 143 });
  });

  it('lässt beim Import die Verweise weg, deren Connector im Ziel fehlt', () => {
    // Do not guess a foreign identifier: a source without a connector reports itself, one with a wrong one possibly
    // fetches the data of another service.
    const ziel = fragmentConfigFromTransfer(
      { elements: [{ data_source: { type: 'api', _httpConnectorName: 'gibt-es-nicht' } }] },
      sqlNameToId,
      httpNameToId
    );
    expect((ziel['elements'] as Record<string, unknown>[])[0]!['data_source']).toEqual({
      type: 'api',
    });
  });

  it('verträgt Fragmente ohne Elemente oder Actions', () => {
    expect(fragmentConfigToTransfer({}, sqlIdToName, httpIdToName)).toEqual({});
    expect(fragmentConfigFromTransfer({ params: [] }, sqlNameToId, httpNameToId)).toEqual({
      params: [],
    });
  });
});
