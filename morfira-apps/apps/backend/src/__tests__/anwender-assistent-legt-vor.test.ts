import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

/**
 * The user assistant proposes instead of running.
 *
 * In the one bar the machine of the user assistant answers questions about the open app, and every
 * change there is a proposal with a preview: `propose_action` instead of `run_action`, even for an
 * action of level "immediate", checked with the same function as MCP (`pruefeVorschlag`, A14).
 * Model, proposal store and the action core are mocked — what counts is what the loop offers and
 * hands over.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

type Turn = {
  text: string;
  toolCalls: Array<{ id: string; name: string; input: unknown }>;
  raw: unknown;
  usage: { inputTokens: number; outputTokens: number };
};
let turns: Turn[] = [];
let anfragen: Array<{ system: string; tools: Array<{ name: string }>; letzte?: unknown }> = [];
vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: vi.fn(
    async (p: { system: string; tools: Array<{ name: string }>; messages: unknown[] }) => {
      anfragen.push({ system: p.system, tools: p.tools, letzte: p.messages.at(-1) });
      return (
        turns.shift() ?? {
          text: 'fertig',
          toolCalls: [],
          raw: {},
          usage: { inputTokens: 1, outputTokens: 1 },
        }
      );
    }
  ),
}));

const ausfuehrenMock = vi.fn();
vi.mock('../services/ai/tools-daten.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/tools-daten.js')>()),
  fuehreAktionGestuftAus: ausfuehrenMock,
}));

const anlegenMock = vi.fn();
vi.mock('../services/vorlagen.js', async (orig) => ({
  ...(await orig<typeof import('../services/vorlagen.js')>()),
  vorlageAnlegen: anlegenMock,
}));

type Aufloesung = import('../services/actions/verweis-parameter.js').Verweisaufloesung;
const aufloesenMock = vi.fn();
vi.mock('../services/actions/verweis-parameter.js', async (orig) => ({
  ...(await orig<typeof import('../services/actions/verweis-parameter.js')>()),
  verweiseAufloesen: aufloesenMock,
}));

vi.mock('../services/assistant/query-view.js', async (orig) => ({
  ...(await orig<typeof import('../services/assistant/query-view.js')>()),
  queryView: vi.fn(async () => ({
    view: 'rechnungen.liste',
    page: { slug: 'rechnungen' },
    total: 1,
    rows: [{ nr: 'RE-1' }],
    truncated: false,
  })),
}));

const {
  runAssistant,
  ASSISTANT_SYSTEM_PROMPT_VORLAGEN,
  ASSISTANT_SYSTEM_PROMPT_AKTIONEN,
  SCHLUSSRUNDE,
} = await import('../services/assistant/agent.js');
const { anwenderAktionVorlegen, FLECK_KANDIDATEN, behauptetKarte, KEINE_VORLAGE_NACHFRAGE } =
  await import('../services/assistant/vorlegen.js');
const { aktionsListe, LISTE_IST_VOLLSTAENDIG, VERWEIS_OHNE_SUCHE } =
  await import('../services/assistant/aktionen.js');
type AktionsKontext = import('../services/assistant/aktionen.js').AktionsKontext;
type AnwenderAktion = import('../services/assistant/aktionen.js').AnwenderAktion;

const ctx = { sys: { LOCALE: 'de' }, app: {}, user: {} } as unknown as ContextTree;
const werkzeug = (name: string, input: unknown): Turn => ({
  text: '',
  toolCalls: [{ id: `t-${name}`, name, input }],
  raw: {},
  usage: { inputTokens: 1, outputTokens: 1 },
});

const aktion = (id: number, name: string, over: Partial<AnwenderAktion> = {}): AnwenderAktion => ({
  id,
  name,
  description: null,
  risk: { level: 'autonomous', reasons: [] },
  params: [{ key: 're_nr', type: 'text', required: true }] as AnwenderAktion['params'],
  paramsUsed: ['re_nr'],
  verwendungen: [],
  ...over,
});

/** Three actions: immediate with a contract, after consent with a contract, one without a contract. */
const kontext = (handeln?: 'ausfuehren' | 'vorlegen'): AktionsKontext => ({
  aktionen: {
    ausfuehrbar: [
      aktion(11, 'Bezahlt setzen'),
      aktion(12, 'Stornieren', { risk: { level: 'confirm', reasons: [] } }),
      aktion(13, 'Ohne Vertrag', { params: undefined, paramsUsed: ['irgendwas'] }),
    ],
    nurUeberDieSeite: [],
  },
  username: 'meister',
  isAdmin: false,
  runId: 7,
  humanMessage: 'Setz RE-1 auf bezahlt.',
  confirmations: [],
  kontext: async () => ctx,
  ...(handeln ? { handeln, appSlug: 'dach' } : {}),
});

const frage = [{ role: 'user' as const, content: 'Setz RE-1 auf bezahlt.' }];

beforeEach(() => {
  turns = [];
  anfragen = [];
  ausfuehrenMock.mockReset();
  anlegenMock.mockReset();
  aufloesenMock.mockReset();
  // Without a reference nothing is resolved: the values pass as they came.
  aufloesenMock.mockImplementation(
    async (_app: number, _vertrag: unknown, roh: Record<string, unknown> | undefined) =>
      ({ werte: { ...(roh ?? {}) }, aufgeloest: [], probleme: [], nenntDaten: false }) as Aufloesung
  );
  anlegenMock.mockImplementation(async () => ({
    id: 99,
    stand: 'wartet',
    laeuftAbAm: '2026-12-15T10:00:00.000Z',
  }));
});

describe('Anwender-Assistent legt vor (§ 8h U1, E45 a)', () => {
  it('bietet propose_action statt run_action an, mit dem Vorlage-Prompt', async () => {
    await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    const namen = anfragen[0]!.tools.map((t) => t.name);
    expect(namen).toContain('propose_action');
    expect(namen).toContain('list_actions');
    expect(namen).not.toContain('run_action');
    expect(anfragen[0]!.system.startsWith(ASSISTANT_SYSTEM_PROMPT_VORLAGEN)).toBe(true);
  });

  it('macht auch aus einer Aktion der Stufe „sofort“ eine Vorlage für die Person — nichts läuft', async () => {
    turns = [
      werkzeug('propose_action', {
        actionId: 11,
        params: { re_nr: 'RE-1' },
        reason: 'Bezahlt laut Kontoauszug.',
      }),
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(ausfuehrenMock).not.toHaveBeenCalled();
    expect(anlegenMock).toHaveBeenCalledTimes(1);
    expect(anlegenMock.mock.calls[0]![0]).toMatchObject({
      appId: 5,
      appSlug: 'dach',
      actionId: 11,
      aktion: 'Bezahlt setzen',
      params: { re_nr: 'RE-1' },
      begruendung: 'Bezahlt laut Kontoauszug.',
      zugangId: null,
      vorgelegtVon: 'assistent:meister',
      fuerPerson: 'meister',
      auftrag: 'Setz RE-1 auf bezahlt.',
      befleckt: [],
    });
    expect(r.calls).toContainEqual({
      name: 'propose_action',
      action: 'Bezahlt setzen',
      status: 'proposed',
      proposalId: 99,
    });
  });

  it('ein run_action des Modells ist beim Vorlegen ein unbekanntes Werkzeug', async () => {
    turns = [werkzeug('run_action', { actionId: 11, params: { re_nr: 'RE-1' } })];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(ausfuehrenMock).not.toHaveBeenCalled();
    expect(anlegenMock).not.toHaveBeenCalled();
    expect(r.calls[0]).toMatchObject({ name: 'run_action', error: expect.any(String) });
  });

  it('prüft die Parameter gegen den Vertrag, bevor etwas angelegt wird', async () => {
    turns = [werkzeug('propose_action', { actionId: 11, params: {} })];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anlegenMock).not.toHaveBeenCalled();
    expect(r.calls[0]).toMatchObject({ name: 'propose_action', error: 'params-invalid' });
  });

  it('eine Aktion ohne Vertrag, die Parameter liest, ist weder gelistet noch vorlegbar', async () => {
    turns = [werkzeug('list_actions', {}), werkzeug('propose_action', { actionId: 13 })];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(r.calls[0]).toMatchObject({ name: 'list_actions', rows: 2 });
    expect(r.calls[1]).toMatchObject({ name: 'propose_action', error: 'not-proposable' });
    expect(anlegenMock).not.toHaveBeenCalled();
  });

  it('list_actions nennt beim Vorlegen keine Stufe — „immediate“ würde nur täuschen', async () => {
    turns = [werkzeug('list_actions', {})];
    await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(JSON.stringify(anfragen)).not.toContain('immediate');
  });

  it('die Vorlage trägt die Befleckung des Laufs: gelesene Ansicht und früherer Verlauf', async () => {
    turns = [
      werkzeug('query_view', { view: 'rechnungen.liste' }),
      werkzeug('propose_action', { actionId: 11, params: { re_nr: 'RE-1' } }),
    ];
    await runAssistant(
      [
        { role: 'user', content: 'Welche sind offen?' },
        { role: 'assistant', content: 'RE-1.' },
        { role: 'user', content: 'Setz RE-1 auf bezahlt.' },
      ],
      5,
      ctx,
      'alle',
      kontext('vorlegen')
    );
    expect(anlegenMock.mock.calls[0]![0].befleckt).toEqual(['verlauf', 'werkzeug:query_view']);
  });

  // Spike V13, A2b-5: the proposal came in the last step, and the answer said “could not finish”.
  it('endet der Lauf an der Schrittgrenze mit einer Vorlage, sagt die Antwort das — nicht „nicht abgeschlossen“', async () => {
    turns = [
      ...Array.from({ length: 5 }, () => werkzeug('list_actions', {})),
      werkzeug('propose_action', { actionId: 11, params: { re_nr: 'RE-1' } }),
      // The closing round answers with a tool call again — then the server's sentence stands.
      werkzeug('list_actions', {}),
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anlegenMock).toHaveBeenCalledTimes(1);
    expect(r.reply).toContain('Ich habe „Bezahlt setzen“ vorgelegt.');
    expect(r.reply).toContain('noch nichts geändert');
    expect(r.reply).not.toContain('nicht abschließen');
    expect(r.calls.at(-1)).toMatchObject({ name: 'propose_action', proposalId: 99 });
  });

  it('ohne Vorlage bleibt es an der Schrittgrenze beim bisherigen Satz', async () => {
    turns = Array.from({ length: 7 }, () => werkzeug('list_actions', {}));
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anlegenMock).not.toHaveBeenCalled();
    expect(r.reply).toContain('nicht abschließen');
    // Six steps and the closing round — the seventh tool call is not run.
    expect(anfragen).toHaveLength(7);
    expect(r.calls).toHaveLength(6);
  });

  // Spike V14, G6: four help searches, then “could not finish” — although the model knew the answer.
  it('sind alle Schritte verbraucht, antwortet das Modell in einer Schlussrunde aus dem, was es hat', async () => {
    turns = [
      ...Array.from({ length: 6 }, () => werkzeug('list_actions', {})),
      {
        text: 'Ihre Seiten bieten keine Aktion dafür an. Angeboten ist: Bezahlt setzen.',
        toolCalls: [],
        raw: {},
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anfragen).toHaveLength(7);
    expect(anfragen[6]!.letzte).toMatchObject({ role: 'user', text: SCHLUSSRUNDE });
    expect(r.reply).toBe(
      'Ihre Seiten bieten keine Aktion dafür an. Angeboten ist: Bezahlt setzen.'
    );
    expect(r.iterations).toBe(6);
  });

  it('behauptet die Schlussrunde eine Karte, die es nicht gibt, sagt der Server es darunter', async () => {
    turns = [
      ...Array.from({ length: 6 }, () => werkzeug('list_actions', {})),
      {
        text: 'Bitte bestätige die Aktion auf der Karte.',
        toolCalls: [],
        raw: {},
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(r.reply).toContain('Mit dieser Antwort wurde keine Vorlage angelegt');
  });

  it('ohne Betriebsart bleibt alles wie im eigenen Panel: run_action, Aktions-Prompt', async () => {
    await runAssistant(frage, 5, ctx, 'alle', kontext());
    const namen = anfragen[0]!.tools.map((t) => t.name);
    expect(namen).toContain('run_action');
    expect(namen).not.toContain('propose_action');
    expect(anfragen[0]!.system.startsWith(ASSISTANT_SYSTEM_PROMPT_AKTIONEN)).toBe(true);
  });
});

/**
 * A parameter that means a record (ADR 0606, § 8h G1). Spike V12, A2b: the assistant searched four
 * views for a customer number and ended at the step limit. With `reference` in the contract it may
 * name the customer; the server resolves the key or names the candidates. The lookup itself runs
 * against Postgres in `verweis-parameter-pg.test.ts` — here: where it is applied and what follows.
 */
describe('Verweis im Aktionsvertrag beim Vorlegen (ADR 0606)', () => {
  const VERTRAG = [
    {
      key: 'kunde',
      type: 'text',
      required: true,
      reference: { collection: 'kunden', display: 'name' },
    },
    { key: 'titel', type: 'text', required: true },
    { key: 'objekt', type: 'text', reference: { collection: 'objekte' } },
  ] as AnwenderAktion['params'];
  const mitVerweis = (handeln?: 'ausfuehren' | 'vorlegen'): AktionsKontext => ({
    ...kontext(handeln),
    aktionen: {
      ausfuehrbar: [
        aktion(14, 'Anfrage aufnehmen', { params: VERTRAG, paramsUsed: ['kunde', 'titel'] }),
      ],
      nurUeberDieSeite: [],
    },
    ...(handeln === 'vorlegen' ? { befleckt: [] } : {}),
  });
  const kandidaten: Aufloesung = {
    werte: { kunde: 'Nowak', titel: 'Dachrinne' },
    aufgeloest: [],
    probleme: ['parameter "kunde": "Nowak" … Records that contain it: K-1004 "Familie Nowak".'],
    nenntDaten: true,
  };

  it('list_actions nennt Tabelle und Anzeigefeld des Verweises', () => {
    const liste = aktionsListe(mitVerweis('vorlegen').aktionen, { vorlegen: true }) as {
      actions: Array<{ params: Array<Record<string, unknown>> }>;
    };
    expect(liste.actions[0]!.params[0]).toMatchObject({
      key: 'kunde',
      reference: { collection: 'kunden', knownBy: 'name' },
    });
    expect(liste.actions[0]!.params[1]).not.toHaveProperty('reference');
    expect(liste.actions[0]!.params[2]).toMatchObject({ reference: { collection: 'objekte' } });
  });

  // Spikes V13/V14, G5: in about a quarter of the runs the model searched views for the key first.
  it('beim Vorlegen sagt die Liste am Verweis selbst, dass nicht gesucht werden soll — beim Ausführen nicht', () => {
    type Liste = { actions: Array<{ params: Array<{ reference?: Record<string, unknown> }> }> };
    const vor = aktionsListe(mitVerweis('vorlegen').aktionen, { vorlegen: true }) as Liste;
    expect(vor.actions[0]!.params[0]!.reference).toEqual({
      collection: 'kunden',
      knownBy: 'name',
      pass: VERWEIS_OHNE_SUCHE,
    });
    expect(VERWEIS_OHNE_SUCHE).toContain('Do NOT look the key up first');
    // `run_action` does not resolve a name (ADR 0606) — there the promise would be false.
    const aus = aktionsListe(mitVerweis().aktionen) as Liste;
    expect(aus.actions[0]!.params[0]!.reference).toEqual({ collection: 'kunden', knownBy: 'name' });
  });

  // Spike V14, G6: an action the pages do not offer ended at the step limit after four help searches.
  it('die Liste sagt von sich, dass sie vollständig ist und was bei einem fehlenden Wunsch zu antworten ist', () => {
    for (const vorlegen of [true, false]) {
      const liste = aktionsListe(mitVerweis('vorlegen').aktionen, { vorlegen }) as { note: string };
      expect(liste.note).toBe(LISTE_IST_VOLLSTAENDIG);
    }
    expect(LISTE_IST_VOLLSTAENDIG).toContain('do NOT search for it with other tools');
    expect(LISTE_IST_VOLLSTAENDIG).toContain('name what is offered');
  });

  it('der Vorlage-Prompt und das Werkzeug sagen, dass der Name genügt', () => {
    expect(ASSISTANT_SYSTEM_PROMPT_VORLAGEN).toContain(
      'A parameter with "reference" means a record'
    );
  });

  it('ein Name wird vor der Vertragsprüfung zum Schlüssel; eingefroren wird der Schlüssel', async () => {
    aufloesenMock.mockResolvedValueOnce({
      werte: { kunde: 'K-1004', titel: 'Dachrinne' },
      aufgeloest: [{ param: 'kunde', value: 'K-1004', statt: 'Familie Nowak' }],
      probleme: [],
      nenntDaten: false,
    } satisfies Aufloesung);
    const k = mitVerweis('vorlegen');
    const v = await anwenderAktionVorlegen(
      5,
      { actionId: 14, params: { kunde: 'Familie Nowak', titel: 'Dachrinne' } },
      k
    );
    expect(aufloesenMock).toHaveBeenCalledWith(5, VERTRAG, {
      kunde: 'Familie Nowak',
      titel: 'Dachrinne',
    });
    expect(anlegenMock.mock.calls[0]![0]).toMatchObject({
      actionId: 14,
      params: { kunde: 'K-1004', titel: 'Dachrinne' },
      befleckt: [],
    });
    // The model learns what was resolved — it must not report the name as the stored value.
    expect(JSON.parse(v.ergebnis)).toMatchObject({
      params: { kunde: 'K-1004', titel: 'Dachrinne' },
      resolved: [{ param: 'kunde', value: 'K-1004', insteadOf: 'Familie Nowak' }],
    });
  });

  it('Kandidaten sind ein Fehler an das Modell — nichts wird angelegt', async () => {
    aufloesenMock.mockResolvedValueOnce(kandidaten);
    turns = [
      werkzeug('propose_action', { actionId: 14, params: { kunde: 'Nowak', titel: 'Dachrinne' } }),
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', mitVerweis('vorlegen'));
    expect(anlegenMock).not.toHaveBeenCalled();
    expect(r.calls[0]).toMatchObject({ name: 'propose_action', error: 'reference-unresolved' });
  });

  it('eine Vorlage nach genannten Kandidaten ist befleckt — das Modell hat Daten der Tabelle gelesen', async () => {
    aufloesenMock.mockResolvedValueOnce(kandidaten);
    turns = [
      werkzeug('propose_action', { actionId: 14, params: { kunde: 'Nowak', titel: 'Dachrinne' } }),
      werkzeug('propose_action', { actionId: 14, params: { kunde: 'K-1004', titel: 'Dachrinne' } }),
    ];
    await runAssistant(frage, 5, ctx, 'alle', mitVerweis('vorlegen'));
    expect(anlegenMock).toHaveBeenCalledTimes(1);
    expect(anlegenMock.mock.calls[0]![0].befleckt).toEqual([FLECK_KANDIDATEN]);
  });

  it('für eine Aktion, die nicht angeboten wird, wird nichts nachgeschlagen', async () => {
    await expect(
      anwenderAktionVorlegen(
        5,
        { actionId: 999, params: { kunde: 'Nowak' } },
        mitVerweis('vorlegen')
      )
    ).rejects.toMatchObject({ code: 'not-proposable' });
    expect(aufloesenMock).not.toHaveBeenCalled();
  });

  it('run_action löst nicht auf: dort sieht kein Mensch den Wert vor der Wirkung', async () => {
    ausfuehrenMock.mockResolvedValue(JSON.stringify({ status: 'done' }));
    turns = [
      werkzeug('run_action', { actionId: 14, params: { kunde: 'Familie Nowak', titel: 'x' } }),
    ];
    await runAssistant(frage, 5, ctx, 'alle', mitVerweis());
    expect(aufloesenMock).not.toHaveBeenCalled();
    expect(ausfuehrenMock.mock.calls[0]![0]).toMatchObject({
      rohParams: { kunde: 'Familie Nowak', titel: 'x' },
    });
  });

  it('MCP löst nicht auf: ein Zugang, der vorlegen darf, soll darüber keine Namen erfragen', () => {
    const quelle = readFileSync(resolve(import.meta.dirname, '../mcp/action-tools.ts'), 'utf8');
    expect(quelle).not.toContain('verweis-parameter');
    expect(quelle).not.toContain('verweiseAufloesen');
  });
});

/**
 * A claimed card without a proposal (Nachtrag ADR 0604, finding G4). Spike V13 (counter-check) and
 * spike V14 (G3): the model wrote “please confirm the action on the card” without having called
 * `propose_action` — once it printed the call as text. Under such an answer nothing waits.
 */
describe('Behauptete Karte ohne Vorlage (Nachtrag ADR 0604, G4)', () => {
  const sagt = (antwort: string): Turn => ({
    text: antwort,
    toolCalls: [],
    raw: {},
    usage: { inputTokens: 1, outputTokens: 1 },
  });
  const BEHAUPTUNG =
    'Ich schlage die Aufnahme der neuen Anfrage vor.\n\nNoch wurde nichts geändert. Bitte bestätige die Aktion auf der Karte.';
  const HINWEIS = 'Mit dieser Antwort wurde keine Vorlage angelegt';

  it('erkennt die Sätze aus den Spikes — und lässt gewöhnliche Antworten in Ruhe', () => {
    for (const ja of [
      BEHAUPTUNG,
      'Bisher wurden noch keine Änderungen vorgenommen; Sie entscheiden über die vorgeschlagene Aktion auf der Karte.',
      'Bitte bestätige oder lehne die entsprechende Karte ab, um die Anfrage zu erstellen.',
      'Nothing has been changed yet; you can approve or reject it on the card.',
      'Ich schlage die Aktion vor.\n\n{\n  "actionId": 7247,\n  "params": { "auftrag": "A-2026-073" }\n}',
    ]) {
      expect(behauptetKarte(ja), ja).toBe(true);
    }
    for (const nein of [
      'Es gibt derzeit 5 überfällige Rechnungen mit einer Gesamtsumme von 88.535,33 € brutto.',
      'Welchen Kunden meinst du genau? Autohaus Berger KG (K-1015) oder Kirchengemeinde Bergheim (K-1021)?',
      'Die Karte zeigt alle Baustellen der Woche.',
      'Bitte bestätigen Sie den Termin. Die Dachkarte liegt dem Angebot bei.',
      'Die Visitenkarte des Kunden wurde bestätigt.',
      'Es wurden drei Angebote vorgelegt und zwei davon abgelehnt.',
    ]) {
      expect(behauptetKarte(nein), nein).toBe(false);
    }
  });

  it('fragt das Modell einmal nach — legt es dann wirklich vor, steht die Karte unter der Antwort', async () => {
    turns = [
      werkzeug('list_actions', {}),
      sagt(BEHAUPTUNG),
      werkzeug('propose_action', { actionId: 11, params: { re_nr: 'RE-1' } }),
      sagt(
        'Ich habe „Bezahlt setzen“ vorgelegt. Noch wurde nichts geändert; du entscheidest auf der Karte.'
      ),
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anfragen).toHaveLength(4);
    // The third request ends with the server's note — after the model's own claim.
    expect(anfragen[2]!.letzte).toMatchObject({ role: 'user', text: KEINE_VORLAGE_NACHFRAGE });
    expect(anlegenMock).toHaveBeenCalledTimes(1);
    expect(r.calls.at(-1)).toMatchObject({ name: 'propose_action', proposalId: 99 });
    expect(r.reply).not.toContain(HINWEIS);
  });

  it('bleibt das Modell dabei, sagt der Server unter der Antwort, dass nichts vorgelegt ist — nach genau einer Nachfrage', async () => {
    turns = [sagt(BEHAUPTUNG), sagt(BEHAUPTUNG)];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anfragen).toHaveLength(2);
    expect(anlegenMock).not.toHaveBeenCalled();
    expect(r.reply.startsWith(BEHAUPTUNG)).toBe(true);
    expect(r.reply).toContain(HINWEIS);
  });

  it('nimmt das Modell die Behauptung zurück, bleibt die Antwort ohne Zusatz', async () => {
    turns = [
      sagt(BEHAUPTUNG),
      sagt('Ich habe nichts vorgelegt: Für diesen Wunsch gibt es keine Aktion.'),
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(r.reply).toBe('Ich habe nichts vorgelegt: Für diesen Wunsch gibt es keine Aktion.');
  });

  it('nach einer echten Vorlage darf die Antwort die Karte nennen — keine Nachfrage, kein Zusatz', async () => {
    turns = [
      werkzeug('propose_action', { actionId: 11, params: { re_nr: 'RE-1' } }),
      sagt('Vorgelegt. Bitte bestätige die Aktion auf der Karte.'),
    ];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anfragen).toHaveLength(2);
    expect(r.reply).toBe('Vorgelegt. Bitte bestätige die Aktion auf der Karte.');
  });

  it('eine gewöhnliche Antwort kostet keinen Schritt mehr', async () => {
    turns = [sagt('Es gibt 5 überfällige Rechnungen.')];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anfragen).toHaveLength(1);
    expect(r.reply).toBe('Es gibt 5 überfällige Rechnungen.');
  });

  it('im eigenen Panel (Ausführen) gibt es keine Karte und keine Prüfung', async () => {
    turns = [sagt(BEHAUPTUNG)];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext());
    expect(anfragen).toHaveLength(1);
    expect(r.reply).toBe(BEHAUPTUNG);
  });

  it('ist der letzte erlaubte Schritt die Behauptung, kommt der Zusatz ohne Nachfrage', async () => {
    turns = [...Array.from({ length: 5 }, () => werkzeug('list_actions', {})), sagt(BEHAUPTUNG)];
    const r = await runAssistant(frage, 5, ctx, 'alle', kontext('vorlegen'));
    expect(anfragen).toHaveLength(6);
    expect(r.reply).toContain(HINWEIS);
  });
});
