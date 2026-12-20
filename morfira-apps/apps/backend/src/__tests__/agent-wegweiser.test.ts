import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const werkzeug = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;
const ctx = { appId: 203, username: 'admin' };

/**
 * ADR 0127 — the three dead ends from runs 23–25. None concerned the actual task: the
 * agent built the data source correctly three times. It burned its budget on finding the app
 * and placing the element.
 */
describe('list_apps — Befund B16', () => {
  beforeEach(() => query.mockReset());

  it('listet die Apps mit Kennung, Name und Seitenzahl', async () => {
    // In run 23 nine of sixteen steps went on `get_app_overview` with appId 1,2,3,4,5.
    // The app being sought, “Test”, was 203 — not findable by guessing.
    query.mockResolvedValue({
      rows: [{ id: 203, name: 'Test', slug: 'test', pages: 4 }],
      rowCount: 1,
    });

    const out = JSON.parse(await werkzeug('list_apps').handler({}, ctx));

    expect(out).toEqual([{ id: 203, name: 'Test', slug: 'test', pages: 4 }]);
  });

  it('braucht keine App im Kontext — sonst wäre es zirkulär', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 });
    await expect(
      werkzeug('list_apps').handler({}, { appId: null, username: 'admin' })
    ).resolves.toBe('[]');
  });

  it('nennt in seiner Beschreibung, dass Kennungen nicht geraten werden', () => {
    expect(werkzeug('list_apps').definition.description).toMatch(/never guess ids/i);
  });
});

describe('layout_page verzeiht Auslassungen — Befund B17', () => {
  const seite = [
    { id: 8157, element_type: 'table' },
    { id: 8158, element_type: 'text' },
    { id: 8165, element_type: 'dialog' },
    { id: 8171, element_type: 'detail-card' },
  ];

  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM app.application_page WHERE'))
        return Promise.resolve({ rows: [{ id: 1591 }], rowCount: 1 });
      if (String(sql).includes('FROM app.application_page_element'))
        return Promise.resolve({ rows: seite, rowCount: seite.length });
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  });

  it('hängt vergessene Elemente ans Ende, statt den Aufruf zurückzuweisen', async () => {
    // The real case from run 24: eight attempts in a row, each time `text_1` (8158) was missing.
    const out = JSON.parse(
      await werkzeug('layout_page').handler(
        { pageId: 1591, sections: [{ kind: 'main', elementIds: [8157, 8165, 8171] }] },
        ctx
      )
    );

    expect(out.updated).toBe(true);
    expect(out.appendedAtEnd).toEqual([8158]);
    expect(out.note).toMatch(/appended/i);
  });

  it('schreibt das Layout mit allen Elementen — auch den nachgetragenen', async () => {
    await werkzeug('layout_page').handler(
      { pageId: 1591, sections: [{ kind: 'main', elementIds: [8157] }] },
      ctx
    );

    const insert = query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO app.application_page_layout')
    );
    const layout = JSON.parse(String(insert?.[1]?.[2]));
    expect(layout.items.map((i: { elementId: number }) => i.elementId).sort()).toEqual([
      8157, 8158, 8165, 8171,
    ]);
  });

  it('sagt nichts vom Nachtragen, wenn nichts nachzutragen war', async () => {
    const out = JSON.parse(
      await werkzeug('layout_page').handler(
        { pageId: 1591, sections: [{ kind: 'main', elementIds: [8157, 8158, 8165, 8171] }] },
        ctx
      )
    );
    expect(out).not.toHaveProperty('appendedAtEnd');
    expect(out).not.toHaveProperty('note');
  });

  it('weist erfundene Kennungen weiter zurück', async () => {
    // Run 25 sent `[4, 5]` — guessed numbers. Tolerance here would be wrong: there is no
    // intent to which a 4 could be mapped unambiguously.
    await expect(
      werkzeug('layout_page').handler(
        { pageId: 1591, sections: [{ kind: 'main', elementIds: [4, 5] }] },
        ctx
      )
    ).rejects.toThrow(/Unknown element id 4/);
  });

  it('weist doppelt platzierte Elemente weiter zurück', async () => {
    await expect(
      werkzeug('layout_page').handler(
        {
          pageId: 1591,
          sections: [
            { kind: 'main', elementIds: [8157] },
            { kind: 'side', elementIds: [8157] },
          ],
        },
        ctx
      )
    ).rejects.toThrow(/placed more than once/);
  });
});

describe('Der Weg in einen Container wird erklärt — Befund B19', () => {
  it('add_element nennt config.children als den Weg in einen Dialog', () => {
    // `children` existed so far only as a **check** that rejects (ADR 0124), and in not a
    // single tool description. The agent had a rule against it but no instructions —
    // and reached three times for `layout_page`, the only tool that sounds like “place”.
    const d = werkzeug('add_element').definition.description;
    expect(d).toMatch(/config\.children/);
    expect(d).toMatch(/update_element/);
    expect(d).toMatch(/NOT a layout_page section/i);
  });
});

/**
 * ADR 0129 — test bench runs 30/31. “Did you mean: filters?” named the right **name**,
 * and the next turn wrote `filters: [...]` instead of `{…}`: two steps for the same thing, with
 * a budget of fourteen. A suggestion that withholds the shape costs as much budget as
 * it saves.
 */
describe('Der Feldnamen-Vorschlag nennt auch die Gestalt', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ typ: 'detail-card' }], rowCount: 1 });
  });

  it('sagt bei einem Tippfehler, welche Gestalt das gemeinte Feld hat', async () => {
    // `filter` itself is meanwhile resolved (see below) — what is checked here is the suggestion.
    await expect(
      werkzeug('add_element').handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          config: {},
          dataSource: { type: 'api', endpoint: '/x', queryParam: { q: '1' } },
        },
        ctx
      )
    ).rejects.toThrow(/Did you mean:.*queryParams \(object\)/);
  });

  it('nennt die Gestalt auch bei einer Liste', async () => {
    await expect(
      werkzeug('add_element').handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          config: {},
          dataSource: { type: 'record', collection: 'filme', wher: [] },
        },
        ctx
      )
    ).rejects.toThrow(/where \(array\)/);
  });

  it('lässt einen Namen ohne erkennbare Gestalt schlicht stehen', () => {
    // The helper must never throw just because a field has an unfamiliar Zod shape — it sits in
    // an error path, and an error in the error would be the end of the diagnosis.
    expect(() => werkzeug('add_element').definition.description).not.toThrow();
  });
});

/**
 * ADR 0129 — test bench runs 31–34. The task says “filtered on `record_key = …`”, and the
 * agent writes `filter`. The field is called `filters`. Four times the same lost step with a
 * budget of fourteen — the message named the right name, the turn was lost anyway.
 *
 * The same boundary as always: a `filter` that is an **object** can only mean `filters`. A
 * **list** would be `where` — that is guessed and stays rejected.
 */
describe('filter statt filters — die Verwechslung aus dem Auftragstext', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      if (String(sql).includes('INSERT'))
        return Promise.resolve({ rows: [{ id: 9001 }], rowCount: 1 });
      return Promise.resolve({ rows: [{ typ: 'detail-card', id: 1 }], rowCount: 1 });
    });
  });

  it('nimmt ein Objekt als filters an und speichert es so', async () => {
    await werkzeug('add_element').handler(
      {
        pageId: 1,
        elementType: 'detail-card',
        config: {},
        dataSource: { type: 'record', collection: 'filme', filter: { record_key: '${params.film}' } },
      },
      ctx
    );
    const insert = query.mock.calls.find(([sql]) => String(sql).includes('INSERT'));
    const gespeichert = JSON.parse(String(insert?.[1]?.[5]));
    expect(gespeichert).toEqual({
      type: 'record',
      collection: 'filme',
      filters: { record_key: '${params.film}' },
    });
    expect(gespeichert).not.toHaveProperty('filter');
  });

  it('weist eine Liste ab und nennt where', async () => {
    await expect(
      werkzeug('add_element').handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          config: {},
          dataSource: { type: 'record', collection: 'filme', filter: [{ a: 1 }] },
        },
        ctx
      )
    ).rejects.toThrow(/A LIST of conditions is `where`/);
  });

  it('löst nicht auf, wenn beide Felder dastehen — dann greift die Prüfung', async () => {
    // Whoever sends `filters` AND `filter` has no typo, but an unclear plan.
    // Silently choosing one would mean guessing; that is the boundary from ADR 0124.
    await expect(
      werkzeug('add_element').handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          config: {},
          dataSource: {
            type: 'record',
            collection: 'filme',
            filters: { a: '1' },
            filter: { b: '2' },
          },
        },
        ctx
      )
    ).rejects.toThrow(/unknown field\(s\): filter/);
    expect(query.mock.calls.filter(([sql]) => String(sql).includes('INSERT'))).toHaveLength(0);
  });
});
