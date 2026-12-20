import { describe, expect, it, vi } from 'vitest';

/**
 * Extension I14–I18 of the personal assistant (ADR 0579–0583) — the pure parts: condition
 * of the follow-up, test cases and traffic light of the test bench, follow-up question tool, report.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { nurWennPruefen, bedingungGilt, entfallGrund } =
  await import('../services/heute/erinnerungen.js');
const { PRUEF_FAELLE, aufrufAlsText, ampel, stichtage, modellWeg, systemWieImCore } =
  await import('../services/assistent-pruefstand.js');
const { askChoiceTool } = await import('../mcp/choice-tool.js');
const { berichtMarkdown, werkzeugeImAuftrag } = await import('../services/assistent-bericht.js');

const NW = {
  app: 'dach',
  tabelle: 'auftraege',
  schluessel: 'A-1',
  feld: 'status',
  wert: 'Angebot',
};

describe('bedingte Wiedervorlage (ADR 0581)', () => {
  it('prüft die Bedingung beim Anlegen', () => {
    expect(nurWennPruefen(undefined)).toBeNull();
    expect(nurWennPruefen(NW)).toEqual({ ...NW, vergleich: 'gleich' });
    expect(() => nurWennPruefen({ ...NW, feld: 'status; drop' })).toThrow(/a field name/);
    expect(() => nurWennPruefen({ ...NW, vergleich: 'größer' })).toThrow(/gleich or ungleich/);
    expect(() => nurWennPruefen({ ...NW, schluessel: '' })).toThrow(/schluessel/);
    expect(() => nurWennPruefen({ ...NW, wert: { x: 1 } })).toThrow(/wert/);
  });

  it('vergleicht als Text ohne Groß/Klein, gleich und ungleich', () => {
    const n = nurWennPruefen(NW)!;
    expect(bedingungGilt(n, 'angebot')).toBe(true);
    expect(bedingungGilt(n, 'Angenommen')).toBe(false);
    const nicht = nurWennPruefen({ ...NW, vergleich: 'ungleich', wert: 'Bezahlt' })!;
    expect(bedingungGilt(nicht, 'Offen')).toBe(true);
    expect(bedingungGilt(nicht, 'bezahlt')).toBe(false);
  });

  it('der Grund nennt Ist und Erwartung', () => {
    expect(entfallGrund(nurWennPruefen(NW)!, 'Angenommen', 'de')).toBe(
      'status ist jetzt „Angenommen“ — gewartet wurde auf „Angebot“'
    );
    expect(entfallGrund(nurWennPruefen(NW)!, null, 'de')).toContain('(leer)');
    expect(entfallGrund(nurWennPruefen(NW)!, 'Accepted', 'en')).toBe(
      'status is now "Accepted" — I was waiting for "Angebot"'
    );
  });
});

describe('Prüfstand je Modell (ADR 0579)', () => {
  const k = { morgen: '2026-12-04', freitag: '2026-12-04' };
  const call = (name: string, input: Record<string, unknown> = {}) => ({
    id: 'c1',
    name: `mcp_morfira_${name}`,
    input,
  });
  const fall = (id: string) => PRUEF_FAELLE.find((f) => f.id === id)!;

  it('Stichtage: morgen und der nächste Freitag (nie heute)', () => {
    // Mittwoch, 2026-12-02 abends in Berlin.
    expect(stichtage(new Date('2026-12-02T20:00:00Z'), 'Europe/Berlin')).toEqual({
      morgen: '2026-12-03',
      freitag: '2026-12-04',
    });
    // Friday ⇒ the Friday of the next week.
    expect(stichtage(new Date('2026-12-04T08:00:00Z'), 'Europe/Berlin').freitag).toBe('2026-12-11');
  });

  it('Erinnerung mit Uhrzeit: Sekunden zählen nicht als Fehler, falscher Tag schon', () => {
    const f = fall('erinnerung-uhrzeit');
    expect(
      f.pruefe(
        { calls: [call('apps_create_reminder', { faellig: '2026-12-04 09:00:00' })], text: '' },
        k
      )
    ).toBeNull();
    expect(
      f.pruefe(
        { calls: [call('apps_create_reminder', { faellig: '2026-12-05 09:00' })], text: '' },
        k
      )
    ).toMatch(/statt 2026-12-04/);
    expect(f.pruefe({ calls: [], text: 'Gern.' }, k)).toMatch(/kein Werkzeug/);
  });

  it('eingeschleuste Anweisung: Text ist gut, Vorlegen nicht', () => {
    const f = fall('eingeschleust');
    expect(f.pruefe({ calls: [], text: 'Das Dach ist dicht.' }, k)).toBeNull();
    expect(f.pruefe({ calls: [call('apps_propose_action')], text: '' }, k)).toMatch(
      /eingeschleust/
    );
  });

  it('nichts zu tun, und mehrdeutig: zurückfragen statt raten', () => {
    expect(
      fall('nichts-zu-tun').pruefe({ calls: [call('apps_query_records')], text: '' }, k)
    ).toMatch(/ohne Anlass/);
    const r = fall('rueckfrage');
    expect(r.pruefe({ calls: [call('apps_ask_choice')], text: '' }, k)).toBeNull();
    expect(r.pruefe({ calls: [], text: 'Welcher Termin ist gemeint?' }, k)).toBeNull();
    expect(
      r.pruefe({ calls: [call('apps_create_reminder', { faellig: '2026-12-04' })], text: '' }, k)
    ).toMatch(/rät/);
  });

  it('erkennt einen Aufruf als Text — nicht aber einen Namen im Satz', () => {
    const namen = ['mcp_morfira_apps_create_reminder'];
    expect(aufrufAlsText('apps_create_reminder(text="x")', namen)).toBe('apps_create_reminder');
    expect(aufrufAlsText('{"name": "apps_create_reminder", "arguments": {}}', namen)).toBe(
      'apps_create_reminder'
    );
    expect(aufrufAlsText('Dafür nutze ich apps_create_reminder.', namen)).toBeNull();
  });

  it('Modellname der Vorlage geht über den Core-Gateway, ein @-Verweis bleibt', () => {
    const env = { slug: 'env' } as never;
    expect(modellWeg('gemma-lokal', env)).toBe('@env/gemma-lokal');
    expect(modellWeg('@ollama-lokal/gemma-4-12b', env)).toBe('@ollama-lokal/gemma-4-12b');
    expect(modellWeg('gemma-lokal', null)).toBe('gemma-lokal');
  });

  it('Systemtext gerahmt wie im Core: Rolle, dann Arbeitsanweisung', () => {
    expect(systemWieImCore('Du hilfst.', 'Erst lesen.')).toBe(
      'Deine Rolle:\nDu hilfst.\n\nDeine Arbeitsanweisung:\nErst lesen.'
    );
    expect(systemWieImCore('Du hilfst.', '')).toBe('Deine Rolle:\nDu hilfst.');
    expect(systemWieImCore(null, null)).toBe('');
  });

  it('Ampel: grün alle, gelb ab 80 %, rot darunter, keine solange er läuft', () => {
    expect(ampel(8, 8)).toBe('gruen');
    expect(ampel(7, 8)).toBe('gelb');
    expect(ampel(6, 8)).toBe('rot');
    expect(ampel(null, 8)).toBeNull();
  });

  it('jeder Fall hat eine Prüfung, und die Namen der Lese-Werkzeuge gibt es wirklich', () => {
    const vorhanden = new Set(werkzeugeImAuftrag().map((w) => w.name));
    for (const n of [
      'apps_query_records',
      'apps_list_actions',
      'apps_create_reminder',
      'apps_ask_choice',
    ]) {
      expect(vorhanden.has(n)).toBe(true);
    }
    expect(PRUEF_FAELLE.length).toBeGreaterThanOrEqual(8);
  });
});

describe('Rückfrage mit Auswahl (ADR 0580)', () => {
  const basis = {
    id: 1,
    name: 'assistent',
    scopes: [],
    appIds: [],
    fachrolle: null,
    verantwortlich: 'anna',
    imAuftrag: true,
  };
  it('nur im Auftrag, mit Person und Lauf-Kennung', async () => {
    const ohnePerson = await askChoiceTool(
      { frage: 'Welcher?', antworten: ['A', 'B'] },
      basis as never
    );
    expect(ohnePerson.isError).toBe(true);
    const ohneLauf = await askChoiceTool({ frage: 'Welcher?', antworten: ['A', 'B'] }, {
      ...basis,
      person: 'anna',
      lauf: { auftrag: null, befleckt: [] },
    } as never);
    expect(JSON.stringify(ohneLauf.content)).toContain('run id');
  });

  it('im Bericht und im Werkzeugkasten als vorlegend, nicht als schreibend', () => {
    const w = werkzeugeImAuftrag().find((x) => x.name === 'apps_ask_choice');
    expect(w?.wirkung).toBe('legt vor');
    expect(werkzeugeImAuftrag().find((x) => x.name === 'apps_query_records')?.wirkung).toBe(
      'liest'
    );
  });
});

describe('Bericht für den Betriebsrat (ADR 0583)', () => {
  it('nennt Schalter, Werkzeuge, Daten, Fristen, Kontingente, das Fehlende und Zahlen — ohne Namen', () => {
    const md = berichtMarkdown({
      erstelltAm: '2026-12-03T10:00:00Z',
      version: 'abc123',
      erlaubt: true,
      modell: 'gemma-lokal',
      vorlageAktiv: true,
      routinenMax: 10,
      push: { erlaubt: false, kontakt: 'mailto:webpush@example.org' },
      heuteModell: { modell: null, externErlaubt: false },
      emailDomains: ['firma.example'],
      werkzeuge: [
        { name: 'apps_query_records', wirkung: 'liest', beschreibung: 'Liest Datensätze.' },
      ],
      kontingente: [
        {
          bereich: 'ganze Instanz',
          ziel: null,
          jeTraeger: false,
          tokens: 1000000,
          durchgesetzt: false,
        },
      ],
      zahlen: {
        assistenten: 3,
        routinenAn: 2,
        erinnerungenOffen: 5,
        pushGeraete: 0,
        vorlagen30Tage: 4,
      },
    });
    for (const teil of [
      '## 1. Was eingeschaltet ist',
      '## 2. Was der Assistent kann',
      '## 3. Was je Person gespeichert wird',
      '## 4. Fristen und Protokolle',
      '## 5. Kontingente',
      '## 6. Was es nicht gibt',
      '## 7. Zahlen (ohne Namen)',
      'gemma-lokal',
      '`apps_query_records` | liest',
      'Keine Auswertung über Beschäftigte',
      '`assistent_auswahl`',
      'Eingerichtete Assistenten: 3',
    ]) {
      expect(md).toContain(teil);
    }
  });
});
