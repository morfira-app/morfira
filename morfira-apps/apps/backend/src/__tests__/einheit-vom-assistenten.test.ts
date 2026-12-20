import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  ddlPool: { connect: vi.fn() },
  queryReadOnly: vi.fn(),
}));
const apply = vi.fn();
vi.mock('../services/records/ddl.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/ddl.js')>()),
  applyCollectionSchema: (...a: unknown[]) => apply(...a),
}));

const { bedeutungVomAssistenten } = await import('../services/ai/app-sicht.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

/**
 * ADR 0496 (follow-up app look C1): `define_collection` sets the unit. Before, the tool silently
 * dropped `unit` along with the rest of the meaning — form (ADR 0485) and column format (ADR 0477)
 * read it, the assistant could never set it.
 */
describe('bedeutungVomAssistenten', () => {
  it('lässt die Einheit durch, die Deutung nicht', () => {
    const out = bedeutungVomAssistenten(
      {
        fields: [
          { name: 'netto', type: 'number', unit: ' € ', description: 'vom Modell erfunden' },
          { name: 'st', type: 'select', options: ['A'], valueMeanings: { A: 'x' } },
        ],
      },
      []
    );
    expect(out.fields).toEqual([
      { name: 'netto', type: 'number', unit: '€' },
      { name: 'st', type: 'select', options: ['A'] },
    ]);
  });

  it('mit Einheit erbt das Feld die übrige gepflegte Bedeutung selbst', () => {
    // `behalteBedeutung` only inherits for fields with no meaning at all — a unit must not take away
    // a person's description.
    const out = bedeutungVomAssistenten(
      { fields: [{ name: 'netto', type: 'number', unit: '€' }] },
      [
        {
          name: 'netto',
          type: 'number',
          unit: 'EUR',
          description: 'Nettobetrag der Rechnung',
          synonyms: ['Summe'],
        },
      ]
    );
    expect(out.fields).toEqual([
      {
        name: 'netto',
        type: 'number',
        unit: '€',
        description: 'Nettobetrag der Rechnung',
        synonyms: ['Summe'],
      },
    ]);
  });

  it('ohne Einheit bleibt das Feld ohne Bedeutung — der DDL-Dienst erbt dann alles, die Einheit eingeschlossen', () => {
    const out = bedeutungVomAssistenten({ fields: [{ name: 'netto', type: 'number' }] }, [
      { name: 'netto', type: 'number', unit: '€', description: 'x' },
    ]);
    expect(out.fields).toEqual([{ name: 'netto', type: 'number' }]);
  });
});

describe('define_collection speichert die Einheit', () => {
  beforeEach(() => {
    query.mockReset();
    apply.mockReset();
    apply.mockResolvedValue(undefined);
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('FROM app.application_record_schema'))
        return {
          rows: [{ fields: [{ name: 'betrag', type: 'number', description: 'Rechnungsbetrag' }] }],
        };
      return { rows: [], rowCount: 0 };
    });
  });

  it('reicht unit an den DDL-Dienst weiter und behält die gepflegte Beschreibung', async () => {
    const tool = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
    const out = JSON.parse(
      await tool.handler(
        {
          collection: 'rechnungen',
          fields: [
            { name: 'betrag', type: 'number', unit: '€' },
            { name: 'anteil', type: 'number', unit: '%', synonyms: ['Quote'] },
          ],
        },
        { appId: 7, username: 'admin' }
      )
    );
    expect(out.saved).toBe(true);
    const schema = apply.mock.calls[0]![2] as { fields: Array<Record<string, unknown>> };
    expect(schema.fields).toEqual([
      { name: 'betrag', type: 'number', unit: '€', description: 'Rechnungsbetrag' },
      // Synonyms remain the human's business — even next to a unit.
      { name: 'anteil', type: 'number', unit: '%' },
    ]);
  });

  it('die Werkzeugbeschreibung nennt unit als Ausnahme', () => {
    const d = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!.definition;
    expect(d.description).toContain('`unit` is the exception');
    expect(d.description).toContain('maxLength?, unit? }');
    // The interpretation stays with the human (E3).
    expect(d.description).toContain('cannot be set here');
  });
});
