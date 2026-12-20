import { describe, it, expect } from 'vitest';
import { huellenPfadeKorrigieren } from '../http-huelle.js';
import { collectFlowProblems } from '../builder-problems.js';

/** The action of the page “Bücher” (books) (app “Listen” (lists)), as the assistant built it on 2026-10-30. */
const buecher = [
  { id: 'start', type: 'start' },
  {
    id: 'n0',
    type: 'http_request',
    method: 'GET',
    url: '/volumes?q=isbn:${params.isbn}',
    resultKey: 'lookup',
    httpConnectorId: 239,
  },
  { id: 'n1', type: 'condition', left: '${vars.lookup.totalItems}', operator: '>', right: '0' },
  {
    id: 'n2',
    type: 'upsert_record',
    collection: 'buecher',
    data: {
      titel: '${vars.lookup.items.0.volumeInfo.title}',
      autor: '${vars.lookup.items.0.volumeInfo.authors.0}',
      isbn: '${params.isbn}',
    },
  },
];

describe('Pfade an der Antwort-Hülle eines Abrufs vorbei', () => {
  it('berichtigt Vorlagen auf den Körper und nennt jede Stelle', () => {
    const { nodes, funde } = huellenPfadeKorrigieren(buecher);
    expect((nodes[2] as { left: string }).left).toBe('${vars.lookup.body.totalItems}');
    expect((nodes[3] as { data: Record<string, string> }).data).toEqual({
      titel: '${vars.lookup.body.items.0.volumeInfo.title}',
      autor: '${vars.lookup.body.items.0.volumeInfo.authors.0}',
      isbn: '${params.isbn}',
    });
    expect(funde).toEqual([
      { nodeId: 'n1', vorher: 'vars.lookup.totalItems', nachher: 'vars.lookup.body.totalItems' },
      { nodeId: 'n2', vorher: 'vars.lookup.items', nachher: 'vars.lookup.body.items' },
      { nodeId: 'n2', vorher: 'vars.lookup.items', nachher: 'vars.lookup.body.items' },
    ]);
    // Untouched nodes stay the same objects.
    expect(nodes[1]).toBe(buecher[1]);
  });

  it('lässt richtige Pfade und Felder der Hülle stehen', () => {
    const richtig = [
      { id: 'a', type: 'http_request', url: '/x', resultKey: 'r' },
      {
        id: 'b',
        type: 'condition',
        left: '${vars.r.status} ${vars.r.ok} ${vars.r.body.total} ${vars.r.headers.etag}',
      },
    ];
    expect(huellenPfadeKorrigieren(richtig).funde).toEqual([]);
  });

  it('berichtigt auch Variablen-Pfade in *Key-Feldern (sourceKey)', () => {
    const { nodes, funde } = huellenPfadeKorrigieren([
      { id: 'a', type: 'http_request', url: '/x', resultKey: 'r' },
      { id: 'b', type: 'for_each', sourceKey: 'r.items', resultKey: 'out' },
    ]);
    expect((nodes[1] as { sourceKey: string }).sourceKey).toBe('r.body.items');
    expect(funde).toEqual([{ nodeId: 'b', vorher: 'r.items', nachher: 'r.body.items' }]);
  });

  it('rät nicht, wenn ein anderer Schritt denselben Schlüssel beschreibt', () => {
    const { funde } = huellenPfadeKorrigieren([
      { id: 'a', type: 'http_request', url: '/x', resultKey: 'r' },
      { id: 'b', type: 'query', query: 'SELECT 1', resultKey: 'r' },
      { id: 'c', type: 'condition', left: '${vars.r.total}' },
    ]);
    expect(funde).toEqual([]);
  });

  it('meldet den Pfad im Editor als Fehler am Schritt', () => {
    const probleme = collectFlowProblems({
      nodes: buecher,
      edges: [
        { source: 'start', target: 'n0' },
        { source: 'n0', target: 'n1' },
        { source: 'n1', target: 'n2' },
      ],
    }).filter((p) => p.messageKey === 'problems.httpEnvelopePath');
    expect(probleme.map((p) => [p.severity, p.targetId])).toEqual([
      ['error', 'n1'],
      ['error', 'n2'],
    ]);
  });
});
