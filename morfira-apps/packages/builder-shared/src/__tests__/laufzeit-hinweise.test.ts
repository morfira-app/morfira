import { describe, it, expect } from 'vitest';
import {
  sammleLaufzeitHinweise,
  type HinweisEingabe,
  type HinweisElement,
} from '../laufzeit-hinweise.js';

/**
 * Guard for ADR 0145 — the deterministic hints.
 *
 * Every rule is tested **twice**: it must fire when the case is present, and it must stay **silent**
 * when it is not. The good case is the more important test: a hint system with false alarms is
 * ignored after the second wrong message — then it is worse than none. (The same lesson as with the
 * i18n guard, which deliberately screens conservatively.)
 */

const gesundesElement: HinweisElement = {
  id: 1,
  ref: 'kundenliste',
  type: 'table',
  sourceType: 'sql',
  rowCount: 12,
  anweisung: { text: 'SELECT * FROM app.kunde WHERE id = $1', values: [7], durationMs: 40 },
};

function eingabe(over: Partial<HinweisEingabe> = {}): HinweisEingabe {
  return { elements: [gesundesElement], trace: [], ...over };
}

const codes = (e: HinweisEingabe) => sammleLaufzeitHinweise(e).map((h) => h.code);

describe('der Gut-Fall schweigt', () => {
  it('eine gesunde Seite erzeugt keinen einzigen Hinweis', () => {
    expect(sammleLaufzeitHinweise(eingabe())).toEqual([]);
  });

  it('auch mit Ereignissen, die alle in Ordnung sind', () => {
    expect(
      codes(
        eingabe({
          trace: [
            { at: '2026-09-07T10:00:00Z', kind: 'page:load', detail: '3 Elemente', status: 'ok' },
            { at: '2026-09-07T10:00:01Z', kind: 'resolve', ref: 'kundenliste', detail: 'ok' },
            { at: '2026-09-07T10:00:02Z', kind: 'action:run', detail: 'erfolgreich', status: 'ok' },
          ],
        })
      )
    ).toEqual([]);
  });
});

describe('Datenquelle gescheitert', () => {
  it('meldet den Klartext', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({
        elements: [{ ...gesundesElement, error: { kind: 'failed', detail: 'HTTP 401' } }],
      })
    );
    expect(h[0]?.code).toBe('quelle-gescheitert');
    expect(h[0]?.severity).toBe('error');
    expect(h[0]?.messageParams?.['grund']).toBe('HTTP 401');
  });

  it('kommt ohne Klartext mit der Art aus (Nicht-Admin)', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({ elements: [{ ...gesundesElement, error: { kind: 'timeout' } }] })
    );
    expect(h[0]?.messageParams?.['grund']).toBe('timeout');
  });
});

describe('wörtlich gebliebener Token', () => {
  it('erkennt ein `${…}` in der ausgeführten Anweisung', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({
        elements: [
          {
            ...gesundesElement,
            anweisung: { text: 'GET https://api.example.com/?q=${params.SUCHE}', values: [] },
          },
        ],
      })
    );
    expect(h[0]?.code).toBe('token-unaufgeloest');
    expect(h[0]?.messageParams?.['token']).toBe('${params.SUCHE}');
  });

  it('schlägt bei gebundenen `$n`-Werten **nicht** an — die sind der Normalfall', () => {
    expect(codes(eingabe())).toEqual([]);
  });
});

describe('leere Quelle wegen fehlendem Parameter', () => {
  const leer: HinweisElement = { ...gesundesElement, rowCount: 0, sourceParams: ['FILM'] };

  it('meldet, welcher Parameter fehlt', () => {
    const h = sammleLaufzeitHinweise(eingabe({ elements: [leer], params: {} }));
    expect(h[0]?.code).toBe('quelle-leer-parameter');
    expect(h[0]?.messageParams?.['params']).toBe('FILM');
  });

  it('schweigt, wenn der Parameter gesetzt ist — dann ist leer eine Aussage', () => {
    expect(codes(eingabe({ elements: [leer], params: { FILM: '42' } }))).toEqual([]);
  });

  it('schweigt bei einer leeren Quelle ohne Parameter — leer ist nicht per se ein Fehler', () => {
    expect(codes(eingabe({ elements: [{ ...gesundesElement, rowCount: 0 }] }))).toEqual([]);
  });

  it('schweigt, wenn die Quelle ohnehin gescheitert ist — der Fehler ist der Befund', () => {
    const h = codes(
      eingabe({ elements: [{ ...leer, error: { kind: 'failed', detail: 'kaputt' } }], params: {} })
    );
    expect(h).toEqual(['quelle-gescheitert']);
  });
});

describe('verstecktes Element', () => {
  it('nennt den Grund, den der Geist trägt', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({
        elements: [
          { ...gesundesElement, hidden: { by: 'rule', reason: "status == 'offen' (ist: 'x')" } },
        ],
      })
    );
    expect(h[0]?.code).toBe('element-versteckt');
    expect(String(h[0]?.messageParams?.['grund'])).toContain("status == 'offen'");
  });
});

describe('langsam', () => {
  it('schlägt ab der Schwelle an und nennt beide Zahlen', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({
        elements: [
          { ...gesundesElement, anweisung: { text: 'SELECT 1', values: [], durationMs: 3200 } },
        ],
        slowSourceMs: 2000,
      })
    );
    expect(h[0]?.code).toBe('langsam');
    expect(h[0]?.messageParams).toMatchObject({ ms: 3200, schwelle: 2000 });
  });

  it('richtet sich nach der eingestellten Schwelle, nicht nach einer festen Zahl', () => {
    const el = { ...gesundesElement, anweisung: { text: 'x', values: [], durationMs: 3200 } };
    expect(codes(eingabe({ elements: [el], slowSourceMs: 5000 }))).toEqual([]);
  });
});

describe('Regel, die nie feuerte', () => {
  it('meldet sie mit ihrem Auslöser', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({ rules: [{ name: 'Treffer zeigen', trigger: 'data_loaded' }] })
    );
    expect(h[0]?.code).toBe('regel-ohne-treffer');
    expect(h[0]?.messageParams?.['ausloeser']).toBe('data_loaded');
  });

  it('schweigt, sobald sie einmal getroffen hat', () => {
    expect(
      codes(
        eingabe({
          rules: [{ name: 'Treffer zeigen', trigger: 'data_loaded' }],
          trace: [
            { at: '2026-09-07T10:00:00Z', kind: 'rule:hit', ref: 'Treffer zeigen', detail: '1' },
          ],
        })
      )
    ).toEqual([]);
  });
});

describe('Nachlade-Schleife', () => {
  const resolves = (n: number, abstandMs: number) =>
    Array.from({ length: n }, (_, i) => ({
      at: new Date(Date.parse('2026-09-07T10:00:00Z') + i * abstandMs).toISOString(),
      kind: 'resolve',
      ref: 'sammlung',
      detail: 'cascade',
    }));

  it('meldet fünf Nachladungen desselben Refs in zehn Sekunden', () => {
    const h = sammleLaufzeitHinweise(eingabe({ trace: resolves(6, 1000) }));
    expect(h[0]?.code).toBe('reload-schleife');
    expect(h[0]?.ref).toBe('sammlung');
  });

  it('schweigt bei denselben Nachladungen über eine Minute verteilt', () => {
    expect(codes(eingabe({ trace: resolves(6, 20_000) }))).toEqual([]);
  });

  it('schweigt bei wenigen Nachladungen', () => {
    expect(codes(eingabe({ trace: resolves(3, 500) }))).toEqual([]);
  });
});

describe('gescheiterte Aktion und Client-Fehler', () => {
  it('nimmt die Lauf-Nummer mit — sie ist der Sprung in den Drilldown', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({
        trace: [
          {
            at: '2026-09-07T10:00:00Z',
            kind: 'action:run',
            ref: '7',
            detail: 'Schritt 2 kaputt',
            status: 'error',
            runId: 42,
          },
        ],
      })
    );
    expect(h[0]?.code).toBe('aktion-gescheitert');
    expect(h[0]?.runId).toBe(42);
  });

  it('meldet einen Fehler im Browser mit seiner Fundstelle', () => {
    const h = sammleLaufzeitHinweise(
      eingabe({
        trace: [
          {
            at: '2026-09-07T10:00:00Z',
            kind: 'error',
            ref: 'karte',
            detail: 'Element-Fehlergrenze: x is not a function',
          },
        ],
      })
    );
    expect(h[0]?.code).toBe('client-fehler');
    expect(h[0]?.ref).toBe('karte');
  });
});

describe('die Codes sind stabil — Prüfstand und Werkzeuge sprechen darüber', () => {
  it('kennt genau die neun Regeln', () => {
    const alle = sammleLaufzeitHinweise({
      elements: [
        {
          ...gesundesElement,
          rowCount: 0,
          sourceParams: ['FILM'],
          error: { kind: 'failed', detail: 'x' },
          hidden: { by: 'override', reason: 'Regel A' },
          anweisung: { text: '${params.X}', values: [], durationMs: 9000 },
        },
        { ...gesundesElement, id: 2, ref: 'zweit', rowCount: 0, sourceParams: ['SUCHE'] },
      ],
      params: {},
      rules: [{ name: 'R', trigger: 'data_loaded' }],
      trace: [
        ...Array.from({ length: 6 }, (_, i) => ({
          at: new Date(Date.parse('2026-09-07T10:00:00Z') + i * 1000).toISOString(),
          kind: 'resolve',
          ref: 'sammlung',
          detail: 'x',
        })),
        { at: '2026-09-07T10:00:00Z', kind: 'action:run', detail: 'x', status: 'error' },
        { at: '2026-09-07T10:00:00Z', kind: 'error', detail: 'x' },
      ],
    });
    expect(new Set(alle.map((h) => h.code))).toEqual(
      new Set([
        'quelle-gescheitert',
        'token-unaufgeloest',
        'quelle-leer-parameter',
        'element-versteckt',
        'langsam',
        'regel-ohne-treffer',
        'reload-schleife',
        'aktion-gescheitert',
        'client-fehler',
      ])
    );
  });
});
