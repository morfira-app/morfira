import { describe, it, expect } from 'vitest';
import {
  allWrittenVars,
  collectWorkflowVarProblems,
  readVars,
  varsBefore,
  writtenVars,
} from '../workflow-variablen.js';

const config = {
  nodes: [
    { id: 'start', type: 'start' },
    { id: 'a', type: 'query', resultKey: 'angebot', targetAppId: 1 },
    { id: 'b', type: 'set_variable', key: 'summe', value: '${vars.angebot.summe}' },
    {
      id: 'c',
      type: 'user_interaction',
      outputKey: 'pruefung',
      fields: [
        { key: 'kunde', mode: 'show', from: 'angebot.kunde' },
        { key: 'rabatt', mode: 'fill' },
      ],
    },
    {
      id: 'd',
      type: 'send_email',
      to: '${vars.kunde_mail}',
      body: '${vars.pruefng.rabatt} ${vars.versand}',
    },
    { id: 'e', type: 'set_variable', key: 'versand', value: 'ja' },
  ],
  edges: [
    { source: 'start', target: 'a' },
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'c', target: 'd' },
    { source: 'd', target: 'e' },
  ],
};

describe('workflow-variablen', () => {
  it('kennt geschriebene und gelesene Variablen eines Schritts', () => {
    expect(writtenVars(config.nodes[1]!)).toEqual(['angebot']);
    expect(writtenVars({ type: 'user_interaction', inputKey: 'zeilen' })).toEqual(['zeilen']);
    expect(writtenVars({ type: 'user_interaction', fields: [{ key: 'x', mode: 'fill' }] })).toEqual(
      ['interactionResult']
    );
    expect(readVars(config.nodes[3]!)).toEqual(['angebot']);
  });

  it('rechnet die Variablen vor einem Schritt aus dem Graphen', () => {
    expect(varsBefore(config, 'd')).toEqual(['angebot', 'pruefung', 'summe']);
    expect(allWrittenVars(config)).toEqual(['angebot', 'pruefung', 'summe', 'versand']);
  });

  it('meldet „erst später gesetzt“ und Tippfehler, schweigt zu Startwerten', () => {
    const p = collectWorkflowVarProblems(config);
    expect(p.map((x) => [x.messageKey, x.messageParams?.['variable']])).toEqual([
      ['problems.varTypo', 'pruefng'],
      ['problems.varSetLater', 'versand'],
    ]);
    expect(p[0]!.messageParams?.['suggestion']).toBe('pruefung');
  });
});
