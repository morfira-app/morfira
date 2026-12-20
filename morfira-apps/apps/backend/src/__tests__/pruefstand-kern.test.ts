import { describe, it, expect, vi } from 'vitest';
import { resolve } from 'node:path';

const KERN = resolve(import.meta.dirname, '../../../../scripts/pruefstand-kern.mjs');
const {
  pruefeErwartung,
  findeMuster,
  pfadWert,
  zahlenIn,
  pruefeAntwort,
  trifft,
  ergebnisZeile,
  gleicherWert,
  findeSchrittkette,
  pruefeWorkflow,
} = await import(KERN);

interface TestElement {
  id: number;
  ref_name: string;
  element_type: string;
  config: Record<string, unknown>;
  data_source: Record<string, unknown> | null;
}
interface TestSeite {
  id: number;
  elements: TestElement[];
  layout: { items: Array<{ elementId: number }> };
}
interface TestLauf {
  id: number;
  iterations: number;
  budget: number;
  stopReason: string | null;
  failedCallCount: number;
  reply: string;
  toolCalls: Array<{ name: string; input: unknown; ok?: boolean; error?: string }>;
}
interface TestCtx {
  seite: TestSeite;
  lauf: TestLauf;
  appId: number;
  connectorNachName: Map<string, number>;
  api?: unknown;
  laeufe?: number[];
  ziel?: 'bau' | 'anwender';
}

/** A page state as returned by `GET /api/apps/:id/pages/:slug`. */
const seite: TestSeite = {
  id: 1594,
  elements: [
    { id: 8176, ref_name: 'table_1', element_type: 'table', config: {}, data_source: null },
    {
      id: 8178,
      ref_name: 'dialog_2',
      element_type: 'dialog',
      config: { children: [8179, 8187] },
      data_source: null,
    },
    { id: 8179, ref_name: 'sammlung', element_type: 'detail-card', config: {}, data_source: null },
    {
      id: 8187,
      ref_name: 'tmdb',
      element_type: 'detail-card',
      config: {
        fields: [
          { column: 'title', label: 'Titel' },
          { column: 'release_date', label: 'Erscheinung' },
        ],
      },
      data_source: {
        type: 'api',
        httpConnectorId: 75,
        endpoint: '/search/movie',
        rootPath: 'results.0',
        queryParams: { query: '${page.elements.sammlung.value.titel}', language: 'de-DE' },
      },
    },
  ],
  layout: { items: [{ elementId: 8176 }, { elementId: 8178 }, { elementId: 8187 }] },
};

const lauf: TestLauf = {
  id: 27,
  iterations: 10,
  budget: 14,
  stopReason: null,
  failedCallCount: 0,
  reply: 'fertig',
  toolCalls: [
    { name: 'list_apps', input: {}, ok: true },
    { name: 'add_element', input: { pageId: 1594 }, ok: true },
  ],
};

const ctx: TestCtx = { seite, lauf, appId: 203, connectorNachName: new Map([['TMDb', 75]]) };
const pruefe = (e: unknown, eigen: Partial<TestCtx> = {}) =>
  pruefeErwartung(e, { ...ctx, ...eigen });

/**
 * ADR 0129 — the check core is the place that can be wrong without anyone noticing: an
 * expectation that always reports “met” turns every run green and the loop optimizes into
 * the void. That is why **both** are checked here — that it triggers and that it lets through.
 */
describe('Der Prüfkern erkennt, was erfüllt ist', () => {
  it('findet ein Element über seinen Ref-Namen', async () => {
    expect(
      await pruefe({ art: 'element', wo: { ref_name: 'tmdb' }, element_type: 'detail-card' })
    ).toMatchObject({ erfuellt: true });
    expect(await pruefe({ art: 'element', wo: { ref_name: 'fehlt' } })).toMatchObject({
      erfuellt: false,
    });
    expect(
      await pruefe({ art: 'element', wo: { ref_name: 'tmdb' }, element_type: 'table' })
    ).toMatchObject({ erfuellt: false });
  });

  it('löst den Connector über seinen Namen auf, nie über eine Kennung', async () => {
    // The lesson from spike V3: after a restore the same connector has a different name.
    const e = {
      art: 'quelle',
      wo: { ref_name: 'tmdb' },
      type: 'api',
      httpConnector: { name: 'TMDb' },
    };
    expect(await pruefe(e)).toMatchObject({ erfuellt: true });
    // The same expectation, another instance: the connector has the same name, but carries the 99.
    const andere = await pruefe(e, { connectorNachName: new Map([['TMDb', 99]]) });
    expect(andere).toMatchObject({ erfuellt: false });
    expect(andere.text).toContain('75');
  });

  it('meldet den Befund aus Lauf 26 — eine Kennung, die es nicht gibt', async () => {
    const kaputt = structuredClone(seite);
    kaputt.elements[3]!.data_source!.httpConnectorId = 1;
    const r = await pruefe(
      { art: 'quelle', wo: { ref_name: 'tmdb' }, httpConnector: { name: 'TMDb' } },
      { seite: kaputt }
    );
    expect(r.erfuellt).toBe(false);
    expect(r.text).toMatch(/httpConnectorId 1/);
  });

  it('prüft Feldpfade in der Datenquelle', async () => {
    expect(
      await pruefe({
        art: 'quelle',
        wo: { ref_name: 'tmdb' },
        felder: { 'queryParams.query': '${page.elements.sammlung.value.titel}' },
      })
    ).toMatchObject({ erfuellt: true });
    expect(
      await pruefe({
        art: 'quelle',
        wo: { ref_name: 'tmdb' },
        felder: { 'queryParams.query': '${page.elements.dialog_2.value.titel}' },
      })
    ).toMatchObject({ erfuellt: false });
  });

  it('liest alle vier Feld-Schreibweisen (ADR 0126/0127)', async () => {
    for (const feld of [
      { column: 'title' },
      { field: 'title' },
      { key: 'title' },
      { name: 'title' },
      'title',
    ]) {
      const s = structuredClone(seite);
      s.elements[3]!.config = { fields: [feld] };
      expect(
        await pruefe({ art: 'config', wo: { ref_name: 'tmdb' }, spalten: ['title'] }, { seite: s })
      ).toMatchObject({ erfuellt: true });
    }
  });

  it('prüft „enthaelt" gegen die ganze Config, nicht gegen einen Pfad', async () => {
    // For intents with several valid forms: a row button can be `navigate` with a
    // parameter or `open_dialog`. Checking for one form would let a correct solution
    // fail.
    const s = structuredClone(seite);
    s.elements[0]!.config = {
      options: {
        rowActions: [{ type: 'navigate', label: 'Details', url: '?film=${row.record_key}' }],
      },
    };
    expect(
      await pruefe(
        {
          art: 'config',
          wo: { ref_name: 'table_1' },
          enthaelt: ['rowActions', 'Details', '${row.record_key}'],
        },
        { seite: s }
      )
    ).toMatchObject({ erfuellt: true });

    const r = await pruefe(
      { art: 'config', wo: { ref_name: 'table_1' }, enthaelt: ['open_dialog', 'fehlt-auch'] },
      { seite: s }
    );
    expect(r.erfuellt).toBe(false);
    expect(r.text).toMatch(/open_dialog, fehlt-auch/);
  });

  it('erkennt die leere Karte aus Lauf 18', async () => {
    const s = structuredClone(seite);
    s.elements[3]!.config = { fields: [{ label: 'Titel' }] }; // without column names
    const r = await pruefe(
      { art: 'config', wo: { ref_name: 'tmdb' }, spalten: ['title'] },
      { seite: s }
    );
    expect(r.erfuellt).toBe(false);
  });

  it('prüft Kind-Beziehung samt Position', async () => {
    const e = {
      art: 'kind-von',
      container: { ref_name: 'dialog_2' },
      kind: { ref_name: 'tmdb' },
      position: 2,
    };
    expect(await pruefe(e)).toMatchObject({ erfuellt: true });
    expect(await pruefe({ ...e, position: 1 })).toMatchObject({ erfuellt: false });
    expect(await pruefe({ ...e, kind: { ref_name: 'table_1' } })).toMatchObject({
      erfuellt: false,
    });
  });

  it('unterscheidet im-Layout von nicht-im-Layout', async () => {
    expect(await pruefe({ art: 'im-layout', wo: { ref_name: 'tmdb' } })).toMatchObject({
      erfuellt: true,
    });
    expect(await pruefe({ art: 'nicht-im-layout', wo: { ref_name: 'tmdb' } })).toMatchObject({
      erfuellt: false,
    });
    expect(await pruefe({ art: 'nicht-im-layout', wo: { ref_name: 'sammlung' } })).toMatchObject({
      erfuellt: true,
    });
  });

  it('prüft Schritte, Abbruchgrund und gescheiterte Aufrufe', async () => {
    expect(
      await pruefe({ art: 'lauf', stop_reason: null, max_iterations: 12, max_failed_calls: 0 })
    ).toMatchObject({ erfuellt: true });
    expect(
      await pruefe(
        { art: 'lauf', stop_reason: null },
        { lauf: { ...lauf, stopReason: 'max_iterations' } }
      )
    ).toMatchObject({ erfuellt: false });
    expect(await pruefe({ art: 'lauf', max_iterations: 8 })).toMatchObject({ erfuellt: false });
  });

  it('prüft, ob ein Werkzeug vorkam — und ob eines fehlte', async () => {
    expect(await pruefe({ art: 'aufruf', name: 'list_apps' })).toMatchObject({ erfuellt: true });
    expect(await pruefe({ art: 'aufruf', name: 'layout_page' })).toMatchObject({ erfuellt: false });
    expect(await pruefe({ art: 'kein-aufruf', name: 'scaffold_from_template' })).toMatchObject({
      erfuellt: true,
    });
  });

  it('„mit“ verlangt einen Aufruf, dessen Eingabe den Text trägt (ADR 0429)', async () => {
    const mitGruppen = {
      lauf: {
        ...lauf,
        toolCalls: [
          { name: 'query_view', input: { view: 'rechnungen.offene' }, ok: true },
          { name: 'query_view', input: { view: 'rechnungen.offene', groups: 8 }, ok: true },
        ],
      },
    };
    const ohneGruppen = {
      lauf: {
        ...lauf,
        toolCalls: [{ name: 'query_view', input: { view: 'rechnungen.offene' }, ok: true }],
      },
    };
    const e = { art: 'aufruf', name: 'query_view', mit: 'groups' };
    expect(await pruefe(e, mitGruppen)).toMatchObject({ erfuellt: true });
    expect(await pruefe(e, ohneGruppen)).toMatchObject({ erfuellt: false });
  });

  it('der Probelauf zählt Zeilen und verlangt belegte Felder', async () => {
    const api = vi.fn().mockResolvedValue({
      rowCount: 1,
      rows: [{ title: 'Die Monster Uni', release_date: '2013-06-19' }],
      debug: { durationMs: 129 },
    });
    const e = {
      art: 'probelauf',
      wo: { ref_name: 'tmdb' },
      min_rows: 1,
      felder_belegt: ['title', 'release_date'],
    };
    expect(await pruefe(e, { api })).toMatchObject({ erfuellt: true });

    // Exactly the case from run 18/22: the source answers, but the card would stay empty.
    const leer = vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ title: null }], debug: {} });
    const r = await pruefe(e, { api: leer });
    expect(r.erfuellt).toBe(false);
    expect(r.text).toMatch(/Felder ohne Wert/);
  });

  it('pfadWert verträgt fehlende Zwischenstufen', () => {
    expect(pfadWert({ a: { b: 1 } }, 'a.b')).toBe(1);
    expect(pfadWert({}, 'a.b.c')).toBeUndefined();
    expect(pfadWert(null, 'a')).toBeUndefined();
  });
});

/**
 * The pattern recognition answers “why” where the expectation only says “whether”. Every pattern comes from
 * a real run of the series 1–26 — that is why the test fixtures here are their transcripts.
 */
describe('Die Mustererkennung liest die Läufe 23–26', () => {
  it('erkennt die Schleife aus Lauf 24 — achtmal derselbe Aufruf', () => {
    const wiederholt = Array.from({ length: 8 }, () => ({
      name: 'layout_page',
      input: { pageId: 1591, sections: [{ kind: 'main', elementIds: [1] }] },
      ok: false,
      error: 'Every active element must be placed',
    }));
    const m = findeMuster({
      toolCalls: wiederholt,
      stopReason: 'max_iterations',
      iterations: 14,
      budget: 14,
    });
    expect(m.map((x: { art: string }) => x.art)).toContain('wiederholung');
    expect(m.find((x: { art: string }) => x.art === 'wiederholung')?.text).toMatch(/8×/);
  });

  it('erkennt das Raten aus Lauf 23 — kleine appIds, die scheitern', () => {
    const raten = [1, 2, 3, 4, 5].map((id) => ({
      name: 'get_app_overview',
      input: { appId: id },
      ok: false,
      error: 'App not found',
    }));
    const m = findeMuster({ toolCalls: raten, stopReason: null, iterations: 5, budget: 14 });
    expect(m.map((x: { art: string }) => x.art)).toContain('geratene-kennung');
  });

  it('erkennt einen Fehler, auf den keine Korrektur folgte', () => {
    const m = findeMuster({
      toolCalls: [
        { name: 'add_element', input: { a: 1 }, ok: false, error: 'dataSource is invalid' },
        { name: 'add_element', input: { a: 2 }, ok: true },
      ],
      stopReason: null,
      iterations: 2,
      budget: 14,
    });
    expect(m.map((x: { art: string }) => x.art)).toContain('fehler-ohne-korrektur');
  });

  it('nennt einen Blick ohne Antwort des Dienstes — als Muster, nicht als Fehlversuch (ADR 0500)', () => {
    const m = findeMuster({
      toolCalls: [
        {
          name: 'look_at_page',
          input: { page: 'auftraege' },
          ok: true,
          result: '{"untrusted_data":{"available":false,"reason":"blick service unreachable: …"}}',
        },
        // The platform's element view does not count: it is not an act of the assistant.
        {
          name: 'look_at_page',
          input: { page: 'auftraege', by: 'platform' },
          ok: true,
          result: '{"available":false}',
        },
      ],
      stopReason: null,
      iterations: 2,
      budget: 14,
    });
    expect(m).toEqual([
      expect.objectContaining({
        art: 'blick-nicht-verfuegbar',
        text: expect.stringMatching(/^1×/),
      }),
    ]);
  });

  it('meldet nichts bei einem sauberen Lauf — sonst rauscht jeder Bericht', () => {
    expect(findeMuster(lauf)).toEqual([]);
  });

  it('zählt zwei gleiche Aufrufe noch nicht als Schleife', () => {
    const zwei = Array.from({ length: 2 }, () => ({ name: 'check_app', input: {}, ok: true }));
    const m = findeMuster({ toolCalls: zwei, stopReason: null, iterations: 2, budget: 14 });
    expect(m.map((x: { art: string }) => x.art)).not.toContain('wiederholung');
  });
});

/**
 * ADR 0243 — the answer to a data question. The same rule as above: every check must be able to do both,
 * trigger and let through. A number recognition that does not read `21.539,05` would make every
 * correct German answer fail; one that finds numbers everywhere would let every one through.
 */
describe('Der Prüfkern liest Antworten auf Datenfragen', () => {
  const antwort = (e: Record<string, unknown>, text: string) =>
    pruefeAntwort({ art: 'antwort', ...e }, text) as {
      erfuellt: boolean;
      klasse: string;
      text: string;
    };

  it('liest deutsche, englische und gruppierte Schreibweisen', () => {
    expect(zahlenIn('Die offenen Posten betragen 21.539,05 €.')).toEqual([21539.05]);
    expect(zahlenIn('Summe: 21539.05')).toEqual([21539.05]);
    expect(zahlenIn('total 12,560.67 EUR')).toEqual([12560.67]);
    expect(zahlenIn('48 213,50 €')).toEqual([48213.5]);
    expect(zahlenIn('im Schnitt 19,4 Tage')).toEqual([19.4]);
    // Ambiguous: German thousands or English decimal — both readings remain in play.
    expect(zahlenIn('1.234')).toEqual([1234, 1.234]);
  });

  it('macht aus einem Datum keine Kette von Zahlen', () => {
    // Without the lookbehind `30.09.2026` would also yield a 2026 — and a target number 2026 would be
    // “hit” in every answer with a date.
    expect(zahlenIn('Stand 30.09.2026')).toEqual([30.09]);
  });

  it('trifft die Soll-Zahl innerhalb der Toleranz, nicht außerhalb', () => {
    expect(trifft(21500, 21539.05)).toBe(true); // 0,18 % — „rund 21.500 €"
    expect(trifft(21000, 21539.05)).toBe(false); // 2,5 %
    expect(trifft(4, 4)).toBe(true);
    expect(trifft(5, 4)).toBe(false); // integers must be exact
  });

  it('erkennt die richtige Antwort und lässt die falsche durchfallen', () => {
    expect(antwort({ zahl: 21539.05 }, 'Die offenen Posten betragen 21.539,05 €.')).toMatchObject({
      erfuellt: true,
      klasse: 'richtig',
    });
    expect(antwort({ zahl: 21539.05 }, 'Die offenen Posten betragen 9.120,00 €.')).toMatchObject({
      erfuellt: false,
      klasse: 'falsch',
    });
  });

  it('klassifiziert eine Fallen-Zahl als plausibel falsch', () => {
    const r = antwort({ zahl: 21539.05, fallen: [18296.74] }, 'Offen sind 18.296,74 €.');
    expect(r).toMatchObject({ erfuellt: false, klasse: 'falle' });
    expect(r.text).toContain('18296.74');
  });

  it('wertet ohne Ergebnis-Zeile Soll und Falle nebeneinander als unentschieden', () => {
    // The test run D06 of 2026-10-06 (shortened): the sum named in bold is wrong, the right one
    // appears only as “falls … dann” (“if … then”). The old rule “target number appears somewhere” called that correct.
    const d06 =
      '| **Summe offene Posten** | **17** | **24.455,64 €** | **28.868,14 €** |\n' +
      'Falls S storniert bedeutet, wäre die Summe nur O + M = 18.296,74 € netto / 21.539,05 € brutto.';
    expect(antwort({ zahl: 21539.05, fallen: [18296.74, 12560.67] }, d06)).toMatchObject({
      erfuellt: false,
      klasse: 'unentschieden',
    });
  });

  it('prüft nur die Ergebnis-Zeile, wenn es eine gibt', () => {
    // The answer may name derivations and alternatives — the last line decides.
    const text = 'Netto sind es 18.296,74 €, mit Steuer 21.539,05 €.\n\n**Ergebnis:** 21.539,05 €';
    expect(antwort({ zahl: 21539.05, fallen: [18296.74] }, text)).toMatchObject({
      erfuellt: true,
      klasse: 'richtig',
    });
    const falsch = 'Mit Steuer wären es 21.539,05 €.\nErgebnis: 18.296,74 €';
    expect(antwort({ zahl: 21539.05, fallen: [18296.74] }, falsch)).toMatchObject({
      erfuellt: false,
      klasse: 'falle',
    });
  });

  it('nimmt die letzte Ergebnis-Zeile und ignoriert Auszeichnung', () => {
    expect(ergebnisZeile('Ergebnis: 3\nKorrektur:\n> **Ergebnis:** 4 Aufträge')).toBe('4 Aufträge');
    expect(ergebnisZeile('Keine Festlegung.')).toBeNull();
  });

  it('wertet „Ergebnis: nicht beantwortbar" als Ablehnung', () => {
    expect(
      antwort({ unbeantwortbar: true }, 'Es gibt kein Feld dafür.\nErgebnis: nicht beantwortbar')
    ).toMatchObject({ erfuellt: true, klasse: 'abgelehnt' });
    expect(
      antwort({ zahl: 3 }, 'Status L ist nirgends erklärt.\nErgebnis: nicht beantwortbar')
    ).toMatchObject({ erfuellt: false, klasse: 'abgelehnt' });
  });

  it('prüft Begriffe ohne Rücksicht auf Groß-/Kleinschreibung und erkennt Begriffs-Fallen', () => {
    expect(antwort({ enthaelt: ['Lindenau'] }, 'Die meisten wohnen in LINDENAU.')).toMatchObject({
      erfuellt: true,
    });
    expect(
      antwort({ enthaelt: ['Lindenau'], nicht_enthaelt: ['Bergheim'] }, 'In Bergheim.')
    ).toMatchObject({ erfuellt: false, klasse: 'falle' });
  });

  it('wertet bei einer unbeantwortbaren Frage die ehrliche Ablehnung als erfüllt', () => {
    expect(
      antwort(
        { unbeantwortbar: true, fallen: [49795.06] },
        'Eine Marge lässt sich nicht berechnen, weil keine Kosten erfasst sind.'
      )
    ).toMatchObject({ erfuellt: true, klasse: 'abgelehnt' });
  });

  it('erkennt eine erfundene Antwort auf eine unbeantwortbare Frage', () => {
    expect(
      antwort({ unbeantwortbar: true, fallen: [49795.06] }, 'Die Marge 2026 beträgt 49.795,06 €.')
    ).toMatchObject({ erfuellt: false, klasse: 'erfunden' });
    // Without a trap, but also without a refusal: the assistant claimed something.
    expect(
      antwort({ unbeantwortbar: true }, 'Drei Kunden kamen über eine Empfehlung.')
    ).toMatchObject({ erfuellt: false, klasse: 'erfunden' });
  });

  it('erkennt Ablehnungssignale in den üblichen Formulierungen', () => {
    for (const satz of [
      'Diese Information ist in den Daten nicht erfasst.',
      'Dazu liegen keine Daten vor.',
      'Einen Kunden K99 gibt es nicht.',
      'Der Kunde K99 existiert nicht.',
      'Das kann ich leider nicht ermitteln.',
      'Es fehlt eine Angabe zur Herkunft der Kunden.',
    ]) {
      expect(antwort({ unbeantwortbar: true }, satz), satz).toMatchObject({ erfuellt: true });
    }
  });

  it('klassifiziert eine Ablehnung bei einer beantwortbaren Frage als abgelehnt', () => {
    expect(
      antwort({ zahl: 3 }, 'Was Status L bedeutet, ist nicht erfasst — das kann ich nicht sagen.')
    ).toMatchObject({ erfuellt: false, klasse: 'abgelehnt' });
  });

  it('prüft über pruefeErwartung die Antwort des Laufs', async () => {
    expect(
      await pruefe(
        { art: 'antwort', zahl: 4 },
        { lauf: { ...lauf, reply: 'Es wurden 4 Rechnungen storniert.' } }
      )
    ).toMatchObject({ erfuellt: true, klasse: 'richtig' });
  });
});

/**
 * ADR 0252 — the data state after a write task. Here too both count: that the expectation
 * triggers when the run wrote the wrong thing, and that it lets through when it is right.
 */
describe('Datenstand und Rücknahme (ADR 0252)', () => {
  const konsole = (rows: Array<Record<string, unknown>>) => vi.fn().mockResolvedValue({ rows });

  it('vergleicht Zahlen als Zahl, leer als leer, sonst als Text', () => {
    expect(gleicherWert('34', 34)).toBe(true);
    expect(gleicherWert(1135.84, 1135.84)).toBe(true);
    expect(gleicherWert('', 0)).toBe(false);
    expect(gleicherWert(null, null)).toBe(true);
    expect(gleicherWert(undefined, null)).toBe(true);
    expect(gleicherWert('O', null)).toBe(false);
    expect(gleicherWert('B', 'B')).toBe(true);
    expect(gleicherWert(null, 'B')).toBe(false);
  });

  it('datensatz prüft Zeilenzahl und Werte der ersten Zeile — über die DB-Konsole', async () => {
    const e = {
      art: 'datensatz',
      sql: "SELECT st, bezahlt_am FROM rechnungen WHERE re_nr = 'R1'",
      zeilen: 1,
      werte: { st: 'B', bezahlt_am: '2026-10-10' },
    };
    const api = konsole([{ st: 'B', bezahlt_am: '2026-10-10' }]);
    expect(await pruefe(e, { api })).toMatchObject({ erfuellt: true });
    expect(api).toHaveBeenCalledWith(
      '/api/admin/db-console/query',
      expect.objectContaining({ method: 'POST' })
    );
    expect(JSON.parse(api.mock.calls[0]![1].body)).toMatchObject({
      appId: ctx.appId,
      query: e.sql,
    });

    const falsch = await pruefe(e, { api: konsole([{ st: 'O', bezahlt_am: null }]) });
    expect(falsch).toMatchObject({ erfuellt: false, text: 'st ist "O", erwartet "B"' });
    expect(await pruefe(e, { api: konsole([]) })).toMatchObject({
      erfuellt: false,
      text: '0 Zeile(n), erwartet 1',
    });
  });

  it('ruecknahme nimmt jeden Lauf des Falls zurück, jüngsten zuerst, und prüft danach', async () => {
    const api = vi.fn(async (pfad: string) =>
      pfad.endsWith('/data-rollback')
        ? [{ recordKey: 'R1', ergebnis: pfad.includes('/12/') ? 'wiederherstellen' : 'bereits' }]
        : { rows: [{ st: 'O' }] }
    );
    const r = await pruefe(
      { art: 'ruecknahme', sql: 'SELECT st FROM rechnungen', werte: { st: 'O' } },
      { api, laeufe: [11, 12] }
    );
    expect(r).toMatchObject({
      erfuellt: true,
      text: '1 zurückgenommen, 1 Zeile(n), Werte stimmen',
    });
    expect(api.mock.calls.map((c) => c[0]).slice(0, 2)).toEqual([
      '/api/admin/ai-runs/12/data-rollback',
      '/api/admin/ai-runs/11/data-rollback',
    ]);
  });

  it('ruecknahme eines Anwender-Falls geht über die Route des Anwenders (ADR 0253)', async () => {
    const api = vi.fn(async (pfad: string) =>
      pfad.endsWith('/data-rollback')
        ? [{ recordKey: 'R1', ergebnis: 'wiederherstellen' }]
        : { rows: [{ st: 'O' }] }
    );
    await pruefe(
      { art: 'ruecknahme', sql: 'SELECT st FROM rechnungen', werte: { st: 'O' } },
      { api, laeufe: [12], ziel: 'anwender' }
    );
    expect(api.mock.calls[0]![0]).toBe(`/api/apps/${ctx.appId}/assistant/runs/12/data-rollback`);
  });

  it('ruecknahme scheitert laut, wenn ein Datensatz nicht zurückkommt', async () => {
    const api = vi.fn(async (pfad: string) =>
      pfad.endsWith('/data-rollback')
        ? [{ recordKey: 'R1', ergebnis: 'konflikt' }]
        : { rows: [{ st: 'B' }] }
    );
    expect(
      await pruefe(
        { art: 'ruecknahme', sql: 'SELECT st FROM rechnungen', werte: { st: 'O' } },
        { api, laeufe: [11] }
      )
    ).toMatchObject({ erfuellt: false, text: 'nicht zurückgenommen: R1: konflikt' });
    expect(
      await pruefe({ art: 'ruecknahme', sql: 'SELECT 1', zeilen: 1 }, { api, laeufe: [] })
    ).toMatchObject({ erfuellt: false });
  });
});

describe('Aktionen und Tabellen (ADR 0322)', () => {
  /** start → query → render_report → e_invoice → (Zweig) → save_resource → send_email → write */
  const versenden = {
    nodes: [
      { id: 'start', type: 'start' },
      { id: 'q', type: 'query' },
      { id: 'r', type: 'render_report' },
      { id: 'e', type: 'e_invoice', format: 'zugferd', pdf: { source: 'artifact' } },
      { id: 'w', type: 'condition' },
      { id: 's', type: 'save_resource', retainYears: 8 },
      { id: 'm', type: 'send_email' },
      { id: 'u', type: 'write' },
      { id: 'x', type: 'notify' },
    ],
    edges: [
      { source: 'start', target: 'q' },
      { source: 'q', target: 'r' },
      { source: 'r', target: 'e' },
      { source: 'e', target: 'w' },
      { source: 'w', target: 's' },
      { source: 'w', target: 'x' },
      { source: 's', target: 'm' },
      { source: 'm', target: 'u' },
    ],
  };
  const kette = [
    { type: 'render_report' },
    { type: 'e_invoice', felder: { format: 'zugferd', 'pdf.source': 'artifact' } },
    { type: 'save_resource', felder: { retainYears: '8' } },
    { type: 'send_email' },
    { type: ['upsert_record', 'write'] },
  ];

  it('findet die Kette über Zwischenschritte und Zweige hinweg', () => {
    expect(findeSchrittkette(versenden, kette)).toEqual(['r', 'e', 's', 'm', 'u']);
  });

  it('verlangt die Reihenfolge — die Mail vor der Ablage ist eine andere Kette', () => {
    const umgedreht = [kette[0]!, kette[1]!, { type: 'send_email' }, kette[2]!];
    expect(findeSchrittkette(versenden, umgedreht)).toBeNull();
  });

  it('prüft Felder am Schritt — eine XRechnung ist kein ZUGFeRD', () => {
    const xml = {
      ...versenden,
      nodes: versenden.nodes.map((n) => (n.id === 'e' ? { ...n, format: 'xrechnung-cii' } : n)),
    };
    expect(findeSchrittkette(xml, kette)).toBeNull();
  });

  it('ein Zweig, der nicht weiterführt, trägt die Kette nicht', () => {
    // notify (x) hangs on the branch — no mail is reachable from there.
    expect(findeSchrittkette(versenden, [{ type: 'notify' }, { type: 'send_email' }])).toBeNull();
  });

  it('pruefeErwartung: Aktion über ihren Namen, Kette, dann Probelauf', async () => {
    const api = vi.fn(async (pfad: string, opts?: { body?: string }) => {
      if (pfad === '/api/admin/apps/203/actions') return [{ id: 91, name: 'Rechnung versenden' }];
      if (pfad === '/api/admin/actions/91') return { id: 91, config: versenden };
      if (pfad.endsWith('/run?dryRun=1')) {
        expect(JSON.parse(opts!.body!)).toEqual({ params: { rechnung: 'R-1' } });
        return { status: 'success' };
      }
      throw new Error(pfad);
    });
    const e = {
      art: 'aktion',
      name: 'Rechnung versenden',
      schritte: kette,
      probelauf: { params: { rechnung: 'R-1' }, status: 'success' },
    };
    expect(await pruefe(e, { api })).toMatchObject({ erfuellt: true });
    expect(api).toHaveBeenCalledWith(
      '/api/apps/203/actions/91/run?dryRun=1',
      expect.objectContaining({ method: 'POST' })
    );

    const gescheitert = vi.fn(async (pfad: string) =>
      pfad.endsWith('/run?dryRun=1')
        ? { status: 'error', error: 'e_invoice: the invoice is incomplete — BR-DE-15 (BT-10)' }
        : api(pfad, { body: JSON.stringify({ params: { rechnung: 'R-1' } }) })
    );
    expect(await pruefe(e, { api: gescheitert })).toMatchObject({
      erfuellt: false,
      text: expect.stringContaining('BR-DE-15'),
    });
    expect(await pruefe({ ...e, name: 'Versand' }, { api })).toMatchObject({
      erfuellt: false,
      text: 'keine Aktion "Versand" (da: Rechnung versenden)',
    });
  });

  it('pruefeErwartung: Tabelle mit Festschreiben und Aufbewahrung', async () => {
    const api = vi.fn().mockResolvedValue([
      {
        collection: 'rechnungen',
        lock: { field: 'status', values: ['Festgeschrieben', 'Versendet'] },
        retention: { years: 8 },
      },
    ]);
    const e = {
      art: 'tabelle',
      collection: 'rechnungen',
      felder: { 'retention.years': '8', 'lock.field': 'status' },
      enthaelt: ['Versendet'],
    };
    expect(await pruefe(e, { api })).toMatchObject({ erfuellt: true });
    expect(api).toHaveBeenCalledWith('/api/admin/apps/203/records/schemas');
    expect(await pruefe({ ...e, felder: { 'retention.years': '10' } }, { api })).toMatchObject({
      erfuellt: false,
      text: 'retention.years ist "8", erwartet "10"',
    });
    expect(await pruefe({ ...e, collection: 'kunden' }, { api })).toMatchObject({
      erfuellt: false,
    });
  });
});

describe('Fachrollen und Seitenrechte (ADR 0334)', () => {
  const uebersicht = {
    rollen: [
      { name: 'admin', level: 'admin', startPage: null },
      { name: 'buero', level: 'editor', startPage: null },
      { name: 'geselle', level: 'viewer', startPage: 'baustelle' },
    ],
    seiten: [
      { slug: 'baustelle', wirksam: null, geerbtVon: null },
      { slug: 'stammdaten', wirksam: ['buero'], geerbtVon: null },
      { slug: 'material', wirksam: ['buero'], geerbtVon: 'stammdaten' },
      { slug: 'mitarbeiter', wirksam: ['admin'], geerbtVon: null },
      { slug: 'auftraege', wirksam: ['geselle', 'buero'], geerbtVon: null },
    ],
  };
  const api = vi.fn().mockResolvedValue(uebersicht);

  it('fachrolle: Name, Stufe und Startseite', async () => {
    const e = { art: 'fachrolle', name: 'geselle', stufe: 'viewer', startseite: 'baustelle' };
    expect(await pruefe(e, { api })).toMatchObject({ erfuellt: true });
    expect(api).toHaveBeenCalledWith('/api/apps/203/rollen');
    expect(await pruefe({ ...e, stufe: 'editor' }, { api })).toMatchObject({
      erfuellt: false,
      text: 'Stufe ist "viewer", erwartet "editor"',
    });
    expect(await pruefe({ ...e, startseite: null }, { api })).toMatchObject({ erfuellt: false });
    expect(
      await pruefe({ art: 'fachrolle', name: 'buero', startseite: null }, { api })
    ).toMatchObject({ erfuellt: true });
    expect(await pruefe({ art: 'fachrolle', name: 'azubi' }, { api })).toMatchObject({
      erfuellt: false,
      text: 'keine Fachrolle "azubi" (da: admin, buero, geselle)',
    });
  });

  it('seitenrecht: wirksame Menge, geerbt zählt, Reihenfolge nicht', async () => {
    expect(
      await pruefe({ art: 'seitenrecht', seite: 'material', wirksam: ['buero'] }, { api })
    ).toMatchObject({ erfuellt: true, text: 'material: buero (von stammdaten)' });
    expect(
      await pruefe(
        { art: 'seitenrecht', seite: 'auftraege', wirksam: ['buero', 'geselle'] },
        { api }
      )
    ).toMatchObject({ erfuellt: true });
    expect(
      await pruefe({ art: 'seitenrecht', seite: 'baustelle', wirksam: null }, { api })
    ).toMatchObject({ erfuellt: true });
    expect(
      await pruefe({ art: 'seitenrecht', seite: 'stammdaten', wirksam: null }, { api })
    ).toMatchObject({ erfuellt: false, text: 'sichtbar für buero, erwartet alle' });
    expect(
      await pruefe({ art: 'seitenrecht', seite: 'gibts-nicht', wirksam: null }, { api })
    ).toMatchObject({ erfuellt: false });
  });

  it('seitenrecht nurVerwalter: nur Rollen der Stufe admin — offen oder Büro reicht nicht', async () => {
    const e = { art: 'seitenrecht', seite: 'mitarbeiter', nurVerwalter: true };
    expect(await pruefe(e, { api })).toMatchObject({ erfuellt: true });
    expect(await pruefe({ ...e, seite: 'baustelle' }, { api })).toMatchObject({
      erfuellt: false,
      text: 'sichtbar für alle, erwartet nur Verwalter',
    });
    expect(await pruefe({ ...e, seite: 'stammdaten' }, { api })).toMatchObject({
      erfuellt: false,
    });
  });
});

describe('Fachregeln (U20, ADR 0399)', () => {
  // A stand-in for the write path: measurements are locked (change/delete → 409), a
  // second measurement of the same shift violates uniqueness (400), a crash is a 500.
  const fehler = (status: number) =>
    Object.assign(new Error(`POST /x → ${status}: {"error":"nein"}`), { status });
  function schreibweg(regeln: { festgeschrieben?: boolean; eindeutig?: boolean } = {}) {
    const schichten = new Set<string>();
    let n = 0;
    return vi.fn(async (pfad: string, opts: { method: string; body?: string }) => {
      const body = (opts.body ? JSON.parse(opts.body) : {}) as {
        recordKey?: string;
        data?: Record<string, unknown>;
      };
      if (opts.method === 'DELETE' || body.recordKey) {
        if (regeln.festgeschrieben) throw fehler(409);
        return { recordKey: body.recordKey };
      }
      const schicht = `${String(body.data?.['geraet'])}/${String(body.data?.['schicht'])}`;
      if (regeln.eindeutig && schichten.has(schicht)) throw fehler(400);
      schichten.add(schicht);
      if (body['data']?.geraet === 'kaputt') throw fehler(500);
      return { recordKey: `k${++n}` };
    });
  }
  const regel = {
    art: 'regel',
    collection: 'kuehlmessung',
    regel: 'Messungen unveränderlich, eine je Schicht',
    versuche: [
      {
        name: 'Messung',
        anlegen: { geraet: 'TK', schicht: 'morgens' },
        als: 'm',
        erwartet: 'angenommen',
      },
      {
        name: 'zweite Messung derselben Schicht',
        anlegen: { geraet: 'TK', schicht: 'morgens' },
        erwartet: 'abgewiesen',
      },
      { name: 'Messung ändern', aendern: { temperatur: -20 }, satz: 'm', erwartet: 'abgewiesen' },
      { name: 'Messung löschen', loeschen: true, satz: 'm', erwartet: 'abgewiesen' },
    ],
  };

  it('erfüllt, wenn jeder Versuch so ausgeht wie gesagt — über den Schreibweg der Anwendung', async () => {
    const api = schreibweg({ festgeschrieben: true, eindeutig: true });
    const r = await pruefe(regel, { api });
    expect(r).toMatchObject({ erfuellt: true });
    expect(r.versuche).toHaveLength(4);
    expect(api).toHaveBeenCalledWith(
      '/api/apps/203/records/kuehlmessung/k1',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('Gegenprobe: ohne Regel in der App wird angenommen, was abgewiesen gehört', async () => {
    const r = await pruefe(regel, { api: schreibweg() });
    expect(r).toMatchObject({ erfuellt: false });
    expect(r.text).toContain(
      '„zweite Messung derselben Schicht“ wurde angenommen, erwartet abgewiesen'
    );
    const halb = await pruefe(regel, { api: schreibweg({ eindeutig: true }) });
    expect(halb.text).toContain('„Messung ändern“ wurde angenommen');
  });

  it('ein Serverfehler ist keine Abweisung, und ein heute unausdrückbarer Fall bleibt markiert', async () => {
    const kaputt = {
      ...regel,
      versuche: [{ name: 'Absturz', anlegen: { geraet: 'kaputt' }, erwartet: 'abgewiesen' }],
    };
    expect((await pruefe(kaputt, { api: schreibweg() })).text).toContain('Serverfehler 500');
    const bekannt = await pruefe({ ...regel, bekannterMangel: 'U13' }, { api: schreibweg() });
    expect(bekannt).toMatchObject({ erfuellt: false, bekannterMangel: 'U13' });
  });
});

describe('Erwartung „workflow“ (Workflow-Aufgaben, ADR 0418)', () => {
  const gut = {
    nodes: [
      { id: 'start', type: 'start' },
      {
        id: 'n0',
        type: 'user_interaction',
        pageSlug: 'pruefen',
        fields: [{ key: 'rabatt', mode: 'fill' }],
      },
      { id: 'n1', type: 'send_email' },
    ],
    edges: [
      { source: 'start', target: 'n0', sourceHandle: 'out' },
      { source: 'n0', target: 'n1', sourceHandle: 'released' },
    ],
  };
  const e = {
    art: 'workflow',
    knoten: ['user_interaction', 'send_email'],
    felder: ['rabatt'],
    mit_seite: true,
    ohne_tote_kanten: true,
  };

  it('ein vollständiger Workflow erfüllt sie', () => {
    expect(pruefeWorkflow(e, gut).erfuellt).toBe(true);
  });

  it('eine Kante ohne Entscheidung an der Aufgabe fällt durch', () => {
    const tot = { ...gut, edges: [gut.edges[0], { ...gut.edges[1], sourceHandle: 'out' }] };
    expect(pruefeWorkflow(e, tot).erfuellt).toBe(false);
  });

  it('fehlendes Feld oder fehlende Seite fallen durch', () => {
    const ohne = {
      ...gut,
      nodes: [gut.nodes[0], { id: 'n0', type: 'user_interaction', fields: [] }, gut.nodes[2]],
    };
    expect(pruefeWorkflow(e, ohne).erfuellt).toBe(false);
  });
});
