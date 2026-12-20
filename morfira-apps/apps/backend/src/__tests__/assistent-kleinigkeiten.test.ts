import { describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
  queryReadOnly: vi.fn(),
}));

const { actionStepTypeProblem, platformTableHint, AGENT_TOOLS } =
  await import('../services/ai/tools.js');
const { aenderungsHinweis, gespeichert } = await import('../services/ai/agent.js');
const { findBuildIssues, repairInstruction, zusammenfassen } =
  await import('../services/ai/builder-validate.js');
const { reqAppId } = await import('../services/ai/tools-helfer.js');

const bundle = (pages: AppBundle['pages']): AppBundle =>
  ({ morfiraExport: 1, application: { slug: 'dach', name: 'Dach' }, pages }) as AppBundle;

describe('D18 — unbekannter Schritt-Typ', () => {
  it('nennt den richtigen Namen und die gültigen Typen', () => {
    const msg = actionStepTypeProblem([
      { type: 'start' },
      { type: 'sql', query: 'SELECT 1' },
      { type: 'notify' },
    ]);
    expect(msg).toMatch(/^Unknown step type "sql" \(use "query"\)\./);
    expect(msg).toContain('query, write, upsert_record');
  });

  it('schweigt bei gültigen Typen', () => {
    expect(actionStepTypeProblem([{ type: 'start' }, { type: 'query' }])).toBeNull();
  });

  it('greift in create_action, bevor Zod mit invalid_union_discriminator antwortet', async () => {
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;
    await expect(
      ca.handler(
        { name: 'x', steps: [{ type: 'sql', query: 'SELECT 1' }] },
        { appId: 1, username: 'a' }
      )
    ).rejects.toThrow(/use "query"/);
  });
});

describe('D4 — Plattform-Tabellen in query_database', () => {
  const fehlt = Object.assign(new Error('relation does not exist'), { code: '42P01' });
  const verboten = Object.assign(new Error('permission denied'), { code: '42501' });

  it('zeigt auf das Werkzeug, das die Tabelle liest', () => {
    expect(
      platformTableHint('SELECT config FROM application_page_element LIMIT 3', fehlt)
    ).toContain('list_pages / list_page_elements');
    expect(platformTableHint('select * from app.application_report', verboten)).toContain(
      'list_reports / get_report'
    );
    expect(
      platformTableHint("SELECT * FROM config_schema WHERE scope='element.table'", fehlt)
    ).toContain('get_config_help');
  });

  it('lässt fremde Fehler und Daten-Tabellen in Ruhe', () => {
    expect(platformTableHint('SELECT * FROM kunden', fehlt)).toBeNull();
    const syntax = Object.assign(new Error('syntax error'), { code: '42601' });
    expect(platformTableHint('SELECT * FROM application_page', syntax)).toBeNull();
  });
});

describe('D20 / D9 — Bau-Prüfung', () => {
  it('meldet Markdown in einem Text-Element ohne Markdown-Modus', () => {
    const issues = findBuildIssues(
      bundle([
        {
          slug: 'cockpit',
          elements: [
            { element_type: 'text', ref_name: 'kopf', config: { content: '# Wochenabschluss' } },
            {
              element_type: 'text',
              ref_name: 'ok',
              config: { content: '# Gut', renderMode: 'markdown' },
            },
            { element_type: 'text', ref_name: 'schlicht', config: { content: 'Preis #1 von 3' } },
          ],
        },
      ])
    ).filter((i) => i.kind === 'raw_markdown');
    expect(issues.map((i) => i.message)).toEqual([
      'Page "cockpit": the text element "kopf" contains Markdown (# or **) but is shown as plain text — set renderMode: "markdown" or remove the characters.',
    ]);
  });

  it('meldet unbekannte Icons mit Vorschlag, nicht bekannte oder Tokens', () => {
    const issues = findBuildIssues(
      bundle([
        {
          slug: 'kunden',
          elements: [
            {
              element_type: 'table',
              ref_name: 'liste',
              config: {
                options: {
                  rowActions: [
                    { type: 'navigate', icon: 'edit', iconOnly: true },
                    { type: 'run_action', icon: 'boxicons:bx-trash' },
                    { type: 'run_action', icon: '${row.symbol}' },
                  ],
                },
              },
            },
          ],
        },
      ])
    ).filter((i) => i.kind === 'unknown_icon');
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('"edit"');
    expect(issues[0]!.message).toContain('boxicons:bx-edit');
  });
});

describe('D17 — Antwort und Protokoll', () => {
  const lauf = [
    { name: 'list_pages', input: {}, ok: true },
    { name: 'layout_page', input: {}, ok: true },
    { name: 'layout_page', input: {}, ok: true },
    { name: 'update_element', input: {}, ok: false },
    { name: 'update_element', input: {}, ok: true },
  ];

  it('zählt nur erfolgreiche, verändernde Aufrufe', () => {
    expect(gespeichert(lauf)).toEqual(['layout_page', 'layout_page', 'update_element']);
    expect(zusammenfassen(gespeichert(lauf))).toBe('layout_page ×2, update_element');
  });

  it('stellt „nichts geändert" richtig, wenn gespeichert wurde', () => {
    const satz = 'Ich habe in diesem Zug nichts geändert und keine Werkzeuge aufgerufen.';
    expect(aenderungsHinweis(satz, lauf, 'de')).toContain(
      'Dieser Lauf hat 3 Änderungen gespeichert (layout_page ×2, update_element)'
    );
    expect(aenderungsHinweis('Nothing was changed.', lauf, 'de')).toContain('Hinweis des Servers');
  });

  it('speaks the language of the person (AP9)', () => {
    expect(aenderungsHinweis('Nothing was changed.', lauf, 'en')).toContain(
      'Note from the server —\nThis run saved 3 changes (layout_page ×2, update_element)'
    );
  });

  it('schweigt, wenn die Antwort stimmt oder nichts gespeichert wurde', () => {
    expect(aenderungsHinweis('Ich habe die Liste nach links gesetzt.', lauf, 'de')).toBe('');
    expect(aenderungsHinweis('Ich habe nichts geändert.', [lauf[0]!], 'de')).toBe('');
  });

  it('nennt im Reparatur-Auftrag, was der Lauf schon gespeichert hat', () => {
    const text = repairInstruction(
      [{ kind: 'design', page: 'x', message: 'm', messageKey: 'k' }],
      ['layout_page', 'layout_page']
    );
    expect(text).toContain('Already saved in this run: layout_page ×2.');
    expect(repairInstruction([{ kind: 'design', message: 'm', messageKey: 'k' }])).not.toContain(
      'Already saved'
    );
  });

  it('wertet appId 0 als „nicht genannt" — auch in einem gebundenen Lauf', () => {
    expect(reqAppId({ appId: 0 }, { appId: 7, username: 'a', lockedAppId: 7 })).toBe(7);
    expect(reqAppId({ appId: 0 }, { appId: 7, username: 'a' })).toBe(7);
    expect(() => reqAppId({ appId: 3 }, { appId: 7, username: 'a', lockedAppId: 7 })).toThrow(
      /locked to app 7/
    );
  });
});

describe('D1 — create_app', () => {
  const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_app')!;

  it('gibt es nicht in einem gebundenen Lauf', async () => {
    await expect(
      ca.handler({ name: 'X', slug: 'x' }, { appId: 7, username: 'a', lockedAppId: 7 })
    ).rejects.toThrow(/cannot create another app/);
  });

  it('prüft Kürzel und Icon vor dem Anlegen', async () => {
    await expect(
      ca.handler({ name: 'X', slug: 'Mit Leer' }, { appId: null, username: 'a' })
    ).rejects.toThrow(/invalid app: slug/);
    await expect(
      ca.handler({ name: 'X', slug: 'x', icon: 'dach' }, { appId: null, username: 'a' })
    ).rejects.toThrow(/unknown icon "dach"/);
  });
});
