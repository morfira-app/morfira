import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import {
  collectPageProblems,
  collectFlowProblems,
  collectDeadBranchEdges,
  collectReportProblems,
  serializationProblem,
  sortProblems,
  collectUnapprovedWrites,
  collectSchemalessWrites,
  type PageProblemElement,
  isCastAbort,
} from '../builder-problems.js';

// Mini union instead of the real step schemas — the collector is schema-agnostic (injection).
const nodeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), id: z.string() }),
  z.object({ type: z.literal('log'), id: z.string(), name: z.string(), message: z.string() }),
]);

function el(overrides: Partial<PageProblemElement>): PageProblemElement {
  return { id: 1, type: 'text', ref_name: null, config: {}, ...overrides };
}

describe('collectPageProblems (pure)', () => {
  it('meldet tote ${page.elements.<ref>}-Referenzen mit Sprungziel', () => {
    const problems = collectPageProblems([
      el({ id: 1, ref_name: 'umsatz' }),
      el({
        id: 2,
        type: 'kpi',
        config: { title: 'X' },
        dataSource: {
          type: 'sql',
          query: 'SELECT ${page.elements.umsatz.value}, ${page.elements.fehlt.value}',
        },
      }),
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      severity: 'error',
      messageKey: 'problems.deadRef',
      messageParams: { ref: 'fehlt', element: 'kpi' },
      targetId: 2,
    });
  });

  it('meldet doppelte Refs als Warnung und ist sonst still', () => {
    expect(
      collectPageProblems([el({ id: 1, ref_name: 'a' }), el({ id: 2, ref_name: 'b' })])
    ).toEqual([]);
    const dup = collectPageProblems([el({ id: 1, ref_name: 'a' }), el({ id: 2, ref_name: 'a' })]);
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ severity: 'warning', messageKey: 'problems.duplicateRef' });
  });
});

describe('Zeilen-Wert ohne Spalte (ADR 0395)', () => {
  // Architekturbüro, defects page: the deadline read the whole first row of the hidden tile.
  const kachel = el({
    id: 7,
    type: 'kpi',
    ref_name: 'frist_vorgabe',
    dataSource: { type: 'sql', query: "SELECT to_char(current_date + 14, 'YYYY-MM-DD') AS value" },
  });
  const formular = (vorgabe: string) =>
    el({
      id: 8,
      type: 'record-form',
      ref_name: 'mangelform',
      config: { fields: [{ name: 'frist', type: 'date', defaultValue: vorgabe }] },
    });

  it('meldet .value ohne Spalte, wo die Quelle Zeilen liefert', () => {
    const p = collectPageProblems([kachel, formular('${page.elements.frist_vorgabe.value}')]);
    expect(p).toEqual([
      expect.objectContaining({
        severity: 'warning',
        messageKey: 'problems.rowValueAsScalar',
        messageParams: { ref: 'frist_vorgabe', element: 'mangelform', type: 'kpi' },
        targetId: 8,
      }),
    ]);
    // The same with a fallback value.
    expect(
      collectPageProblems([kachel, formular('${page.elements.frist_vorgabe.value|}')]).map(
        (x) => x.messageKey
      )
    ).toEqual(['problems.rowValueAsScalar']);
  });

  it('still bei Spalte, bei Eingaben und bei einer Tabelle mit Spalte', () => {
    expect(
      collectPageProblems([kachel, formular('${page.elements.frist_vorgabe.value.value}')])
    ).toEqual([]);
    const datum = el({ id: 9, type: 'datepicker', ref_name: 'stichtag', config: {} });
    expect(collectPageProblems([datum, formular('${page.elements.stichtag.value}')])).toEqual([]);
    // A select with a data source (options) still reports its selected value.
    const auswahl = el({
      id: 10,
      type: 'dropdown',
      ref_name: 'projekt',
      dataSource: { type: 'sql', query: 'SELECT 1' },
    });
    expect(collectPageProblems([auswahl, formular('${page.elements.projekt.value}')])).toEqual([]);
    const liste = el({ id: 11, type: 'table', ref_name: 'liste' });
    expect(
      collectPageProblems([liste, formular('${page.elements.liste.value.record_key}')])
    ).toEqual([]);
    expect(
      collectPageProblems([liste, formular('${page.elements.liste.value}')]).map(
        (x) => x.messageKey
      )
    ).toEqual(['problems.rowValueAsScalar']);
  });
});

describe('collectFlowProblems (pure)', () => {
  const start = { id: 'start', type: 'start' };
  const step = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'log',
    name: id,
    message: 'hi',
    ...extra,
  });

  it('gesunder Graph ist still (inkl. Schema-Prüfung)', () => {
    const problems = collectFlowProblems(
      { nodes: [start, step('a')], edges: [{ source: 'start', target: 'a' }] },
      nodeSchema
    );
    expect(problems).toEqual([]);
  });

  it('meldet Kanten auf fehlende Nodes als Fehler', () => {
    const problems = collectFlowProblems({
      nodes: [start],
      edges: [{ source: 'start', target: 'geist' }],
    });
    expect(problems.some((p) => p.messageKey === 'problems.edgeMissingNode')).toBe(true);
  });

  it('meldet vom Start unerreichbare Steps', () => {
    const problems = collectFlowProblems({
      nodes: [start, step('a'), step('insel')],
      edges: [{ source: 'start', target: 'a' }],
    });
    const unreachable = problems.filter((p) => p.messageKey === 'problems.unreachableNode');
    expect(unreachable).toHaveLength(1);
    expect(unreachable[0]!.targetId).toBe('insel');
  });

  it('meldet schema-invalide Nodes mit Detail und Sprungziel', () => {
    const problems = collectFlowProblems(
      {
        nodes: [start, { id: 'x', type: 'log', name: 'x' } /* message missing */],
        edges: [{ source: 'start', target: 'x' }],
      },
      nodeSchema
    );
    const invalid = problems.find((p) => p.messageKey === 'problems.invalidStep')!;
    expect(invalid.severity).toBe('error');
    expect(invalid.targetId).toBe('x');
    expect(String(invalid.messageParams!['detail'])).toContain('message');
  });
});

describe('collectReportProblems / Helfer (pure)', () => {
  const blockSchema = z.object({ type: z.literal('text'), id: z.string(), text: z.string() });

  it('meldet ungültige Blöcke mit Block-ID als Sprungziel', () => {
    const problems = collectReportProblems(
      [
        { type: 'text', id: 'b1', text: 'ok' },
        { type: 'text', id: 'b2' },
      ],
      blockSchema
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ messageKey: 'problems.invalidBlock', targetId: 'b2' });
  });

  it('sortProblems: Fehler vor Warnungen', () => {
    const sorted = sortProblems([
      { id: 'w', severity: 'warning', messageKey: 'problems.noStart' },
      { id: 'e', severity: 'error', messageKey: 'problems.invalidStep' },
    ]);
    expect(sorted[0]!.severity).toBe('error');
  });

  it('serializationProblem liefert genau ein Fehler-Problem', () => {
    expect(serializationProblem('kaputt')[0]).toMatchObject({
      severity: 'error',
      messageParams: { detail: 'kaputt' },
    });
  });
});

// Audit S-08: Core enforces approval technically for actions that write externally; the action
// engine in Apps has no `approval` step. That is a product decision — but it must not be invisible.
// The hint is deliberately **advisory**: a gate that made every existing action with `send_email`
// unsaveable would be bypassed rather than followed.
describe('collectUnapprovedWrites (S-08)', () => {
  it('meldet einen Schreib-Step ohne vorgelagerte Freigabe', () => {
    const problems = collectUnapprovedWrites({
      nodes: [
        { id: 's', type: 'start' },
        { id: 'm', type: 'send_email', name: 'Rechnung senden' },
      ],
      edges: [{ source: 's', target: 'm' }],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      severity: 'warning',
      messageKey: 'problems.writeWithoutApproval',
      targetId: 'm',
    });
  });

  it('schweigt, wenn eine Freigabe davor liegt', () => {
    const problems = collectUnapprovedWrites({
      nodes: [
        { id: 's', type: 'start' },
        { id: 'a', type: 'approval' },
        { id: 'm', type: 'send_email' },
      ],
      edges: [
        { source: 's', target: 'a' },
        { source: 'a', target: 'm' },
      ],
    });
    expect(problems).toEqual([]);
  });

  it('findet die Freigabe auch mehrere Schritte davor', () => {
    const problems = collectUnapprovedWrites({
      nodes: [
        { id: 'a', type: 'user_interaction' },
        { id: 'x', type: 'transform' },
        { id: 'h', type: 'http_request' },
      ],
      edges: [
        { source: 'a', target: 'x' },
        { source: 'x', target: 'h' },
      ],
    });
    expect(problems).toEqual([]);
  });

  it('lässt lesende Steps in Ruhe', () => {
    const problems = collectUnapprovedWrites({
      nodes: [
        { id: 's', type: 'start' },
        { id: 'q', type: 'query' },
      ],
      edges: [{ source: 's', target: 'q' }],
    });
    expect(problems).toEqual([]);
  });
});

describe('collectSchemalessWrites (pure)', () => {
  const form = (collection: string, id = 1) =>
    el({ id, type: 'record-form', ref_name: 'erfassung', config: { collection } });

  it('meldet ein record-form auf einer Collection ohne deklariertes Schema', () => {
    const problems = collectSchemalessWrites(
      [form('besucher')],
      [{ collection: 'besucher', fields: [] }]
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      severity: 'warning',
      messageKey: 'problems.collectionWithoutSchema',
      messageParams: { collection: 'besucher', element: 'erfassung' },
      targetId: 1,
    });
  });

  it('meldet auch eine Collection, die der Katalog gar nicht kennt', () => {
    expect(collectSchemalessWrites([form('ganz_neu')], [])).toHaveLength(1);
  });

  it('schweigt, sobald die Collection deklarierte Felder hat', () => {
    expect(
      collectSchemalessWrites(
        [form('besucher')],
        [{ collection: 'besucher', fields: ['name', 'status'] }]
      )
    ).toEqual([]);
  });

  it('lässt lesende Elemente in Ruhe — geprüft wird der Schreibpfad', () => {
    const table = el({ id: 2, type: 'table', config: { collection: 'besucher' } });
    expect(collectSchemalessWrites([table], [{ collection: 'besucher', fields: [] }])).toEqual([]);
  });

  it('meldet nichts ohne gesetzte Collection (halbfertiges Element)', () => {
    expect(collectSchemalessWrites([form('')], [])).toEqual([]);
    expect(collectSchemalessWrites([el({ id: 3, type: 'record-form', config: {} })], [])).toEqual(
      []
    );
  });

  it('ist über collectPageProblems nur aktiv, wenn der Katalog übergeben wurde', () => {
    expect(collectPageProblems([form('besucher')])).toEqual([]);
    expect(
      collectPageProblems([form('besucher')], [{ collection: 'besucher', fields: [] }])
    ).toHaveLength(1);
  });
});

describe('Cast-Abbruch statt Abweisen (ADR 0387)', () => {
  it('erkennt die Abbrüche der Demo-Läufe — auch geklammert', () => {
    // Verbatim from the Dorfladen app (Sonnet) and the Architekturbüro app (Opus).
    expect(isCastAbort("SELECT 'Keine Buchung: Bestand reicht nicht.'::integer")).toBe(true);
    expect(
      isCastAbort(
        "SELECT ('Statuswechsel nicht möglich: „Abgenommen“ erst nach „Behoben“.')::int AS abbruch"
      )
    ).toBe(true);
  });

  it('lässt echte Umwandlungen in Ruhe', () => {
    expect(isCastAbort("SELECT '42'::int")).toBe(false);
    expect(isCastAbort('SELECT ${app.ZAHLUNGSZIEL_TAGE}::int')).toBe(false);
    expect(isCastAbort("SELECT to_char(current_date, 'YYYY-MM-DD') AS heute")).toBe(false);
  });

  it('meldet den Schritt im Ablauf als Warnung', () => {
    const problems = collectFlowProblems({
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'n0', type: 'query', name: 'Abbruch', query: "SELECT 'Nein bitte'::integer" } as {
          id: string;
          type: string;
          name?: string;
        },
      ],
      edges: [{ source: 'start', target: 'n0' }],
    });
    expect(problems.find((p) => p.messageKey === 'problems.castAbort')).toMatchObject({
      severity: 'warning',
      targetId: 'n0',
    });
  });
});

describe('doppeltes Nachladen über UI-Regeln (ADR 0388)', () => {
  // The plan list of the Architekturbüro demo, shortened: the dispatch table and the form hang on the
  // plan selection through their tokens — the rule reloaded them anyway.
  const elemente: PageProblemElement[] = [
    { id: 1, type: 'table', ref_name: 'liste', config: {} },
    {
      id: 2,
      type: 'table',
      ref_name: 'versand',
      config: {},
      dataSource: {
        type: 'sql',
        query: 'SELECT * FROM v WHERE plan = ${page.elements.liste.value.record_key}',
      },
    },
    { id: 3, type: 'table', ref_name: 'unabhaengig', config: {} },
  ];
  const regel = (ziel: string) => [
    {
      name: 'Plan gewählt',
      trigger: { type: 'value_change', sourceRef: 'liste' },
      actions: [
        { type: 'show', targetRef: ziel },
        { type: 'reload_data', targetRef: ziel },
      ],
    },
  ];

  it('meldet das Nachladen eines ohnehin abhängigen Elements', () => {
    const befund = collectPageProblems(elemente, undefined, undefined, regel('versand')).find(
      (p) => p.messageKey === 'problems.reloadRedundant'
    );
    expect(befund).toMatchObject({ severity: 'warning', targetId: 2 });
  });

  it('schweigt, wenn das Ziel nicht vom Auslöser abhängt', () => {
    const befunde = collectPageProblems(elemente, undefined, undefined, regel('unabhaengig'));
    expect(befunde.some((p) => p.messageKey === 'problems.reloadRedundant')).toBe(false);
  });
});

describe('collectDeadBranchEdges (ADR 0418)', () => {
  it('meldet eine out-Kante an einem verzweigenden Schritt — nicht an einem gewöhnlichen', () => {
    const p = collectDeadBranchEdges({
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'a', type: 'user_interaction', name: 'Angebot prüfen' },
        { id: 'b', type: 'set_variable' },
        { id: 'c', type: 'condition' },
      ],
      edges: [
        { source: 'start', target: 'a', sourceHandle: 'out' },
        { source: 'a', target: 'b', sourceHandle: 'out' },
        { source: 'b', target: 'c', sourceHandle: 'out' },
        { source: 'c', target: 'b', sourceHandle: 'true' },
      ],
    });
    expect(p.map((x) => x.id)).toEqual(['dead-branch-edge:a->b']);
    expect(p[0]!.messageParams).toEqual({ name: 'Angebot prüfen' });
  });
});
