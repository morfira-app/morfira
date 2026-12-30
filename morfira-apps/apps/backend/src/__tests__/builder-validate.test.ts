import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppBundle } from '@morfira/zod-schemas';
import { collectOberflaechenHinweise } from '@morfira/builder-shared';
import { findBuildIssues, repairInstruction } from '../services/ai/builder-validate.js';

function bundle(pages: AppBundle['pages']): AppBundle {
  return { morfiraExport: 1, application: { slug: 'app', name: 'App' }, pages } as AppBundle;
}

describe('findBuildIssues', () => {
  it('passes a clean app (page with an element, resolvable refs)', () => {
    const b = bundle([
      {
        slug: 'home',
        elements: [
          { element_type: 'input', ref_name: 'q', config: {} },
          { element_type: 'text', ref_name: 't', config: { value: '${page.elements.q.value}' } },
        ],
      },
    ]);
    expect(findBuildIssues(b)).toEqual([]);
  });

  it('meldet einen Kalender ohne Wirkung als Reparatur-Auftrag mit dem Weg (ADR 0308)', () => {
    const plan = {
      element_type: 'calendar',
      ref_name: 'plan',
      config: {
        view: 'resources',
        editable: true,
        onDayClick: { type: 'emit_event', eventName: 'neu' },
      },
      data_source: { type: 'sql', query: 'SELECT termin_start AS datum FROM auftraege' },
    };
    const issues = findBuildIssues(bundle([{ slug: 'plan', elements: [plan] }]));
    const texte = issues.filter((i) => i.kind === 'calendar').map((i) => i.message);
    expect(texte).toHaveLength(4);
    expect(texte.join('\n')).toContain('resourceColumn');
    expect(texte.join('\n')).toContain('targetCollection');
    expect(texte.join('\n')).toContain('record_key');
    expect(texte.join('\n')).toContain('openEvent "neu"');
    expect(texte.join('\n')).toContain('${page.elements.plan.value.record_key}');
    // The person reads the panel's wording through its key.
    expect(issues.filter((i) => i.kind === 'calendar').map((i) => i.messageKey)).toContain(
      'problems.calendarClickWithoutReceiver'
    );

    // A UI rule of the page receives the event — then no task for it.
    const mitRegel = findBuildIssues(
      bundle([
        {
          slug: 'plan',
          elements: [plan],
          uiRules: [{ trigger: { type: 'custom', name: 'neu' }, actions: [] }],
        } as never,
      ])
    );
    expect(mitRegel.filter((i) => i.message.includes('openEvent'))).toEqual([]);
  });

  it('meldet, was nie speichern kann, als Reparatur-Auftrag mit dem Weg (ADR 0641)', () => {
    const seite = {
      slug: 'rechnungen',
      elements: [
        {
          element_type: 'table',
          ref_name: 'liste',
          config: {
            columns: [
              { field: 'kunde_label', title: 'Kunde', edit: { editable: true } },
              { field: 'betrag', edit: { editable: true, inputType: 'number' } },
            ],
            options: { editing: { addRow: { builtin: 'record_create' } } },
          },
          data_source: { type: 'record', collection: 'rechnungen' },
        },
        {
          element_type: 'record-form',
          ref_name: 'formular',
          // A required field is missing (`kunde`) — the form asks for it by itself, that is no order.
          config: { collection: 'rechnungen', fields: ['betrag', 'notiz'] },
        },
      ],
    };
    const recordSchemas = [
      {
        collection: 'rechnungen',
        fields: [
          {
            name: 'kunde',
            type: 'reference',
            required: true,
            reference: { collection: 'kunden', display: 'name' },
          },
          { name: 'betrag', type: 'number' },
        ],
      },
    ];
    const issues = findBuildIssues({
      ...bundle([seite] as unknown as AppBundle['pages']),
      recordSchemas,
    } as AppBundle).filter((i) => i.kind === 'create');
    expect(issues.map((i) => i.messageKey)).toEqual([
      'problems.editFieldUnknown',
      'problems.formFieldUnknown',
    ]);
    expect(issues[0]!.message).toContain('edit.inputType to "reference"');
    expect(issues[1]!.message).toContain('"notiz"');
    // Without a data model nobody knows what the server will reject.
    expect(
      findBuildIssues(bundle([seite] as unknown as AppBundle['pages'])).filter(
        (i) => i.kind === 'create'
      )
    ).toEqual([]);
  });

  it('flags an empty page', () => {
    const issues = findBuildIssues(bundle([{ slug: 'home', elements: [] }]));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.kind).toBe('empty_page');
    expect(issues[0]?.page).toBe('home');
  });

  it('flags a dangling ${page.elements.<ref>} reference', () => {
    const b = bundle([
      {
        slug: 'home',
        elements: [
          {
            element_type: 'text',
            ref_name: 't',
            config: { value: '${page.elements.missing.value}' },
          },
        ],
      },
    ]);
    const issues = findBuildIssues(b);
    expect(issues.some((i) => i.kind === 'dangling_ref')).toBe(true);
    expect(issues.find((i) => i.kind === 'dangling_ref')?.message).toContain('missing');
  });

  it('flags a jump target outside the app when it names a page of this app (D7)', () => {
    const b = bundle([
      {
        slug: 'kunden',
        elements: [
          {
            element_type: 'table',
            ref_name: 'liste',
            config: {
              options: {
                rowActions: [{ type: 'navigate', url: '/kunden?record_key=${row.record_key}' }],
              },
            },
          },
        ],
        uiRules: [{ rule: { actions: [{ type: 'navigate', params: { url: '/kunden' } }] } }],
      },
    ]);
    const issues = findBuildIssues(b).filter((i) => i.kind === 'app_path');
    expect(issues.map((i) => i.message)).toEqual([
      'Page "kunden": the link target "/kunden?record_key=${row.record_key}" lies outside the app — app pages live under "/${app.APP_SLUG}/kunden?record_key=${row.record_key}" (this app\'s short name: "app").',
      'Page "kunden": the link target "/kunden" lies outside the app — app pages live under "/${app.APP_SLUG}/kunden" (this app\'s short name: "app").',
    ]);
    // The person reads the finding through a key of the language files (ADR 0591).
    expect(issues[1]).toMatchObject({
      messageKey: 'ai.build.issue.appPath',
      messageParams: { url: '/kunden', slug: 'app' },
    });
  });

  it('accepts app paths, the slug token, same-page params and foreign targets (D7)', () => {
    const urls = [
      '/app/kunden?x=1',
      '/${app.APP_SLUG}/kunden',
      '?record_key=1',
      '/andere-app/kunden',
      '/admin/apps',
      'https://example.org/kunden',
    ];
    const b = bundle([
      {
        slug: 'kunden',
        elements: urls.map((url, i) => ({
          element_type: 'link',
          ref_name: `l${i}`,
          config: { url },
        })),
      },
    ]);
    expect(findBuildIssues(b).filter((i) => i.kind === 'app_path')).toEqual([]);
  });

  it('ignores non-element tokens (params/app/sys)', () => {
    const b = bundle([
      {
        slug: 'home',
        elements: [
          { element_type: 'text', ref_name: 't', config: { value: '${params.id} ${app.NAME}' } },
        ],
      },
    ]);
    expect(findBuildIssues(b)).toEqual([]);
  });

  it('flags design problems from the bundle layouts (Stufe A, ADR 0089 — items reference element INDEX)', () => {
    const b = bundle([
      {
        slug: 'home',
        elements: [{ element_type: 'table', ref_name: 'liste', config: {} }],
        layouts: { default: { items: [{ elementId: 0, x: 0, y: 0, w: 6, h: 6 }] } },
      },
    ]);
    const issues = findBuildIssues(b);
    expect(issues.some((i) => i.kind === 'design' && /only 6 columns/.test(i.message))).toBe(true);
    expect(issues[0]?.page).toBe('home');
  });

  it('stays silent on a well-formed page (full-width table under a header)', () => {
    const b = bundle([
      {
        slug: 'home',
        elements: [
          { element_type: 'text', ref_name: 'kopf', config: {} },
          { element_type: 'table', ref_name: 'liste', config: {} },
        ],
        layouts: {
          default: {
            items: [
              { elementId: 0, x: 0, y: 0, w: 12, h: 2 },
              { elementId: 1, x: 0, y: 2, w: 12, h: 6 },
            ],
          },
        },
      },
    ]);
    expect(findBuildIssues(b)).toEqual([]);
  });
});

// ADR 0486: the surface linter advises, it does not commission. Its hints (raw values, empty texts,
// tiles without a target …) have legitimate exceptions — as a repair order they drove the model to
// guessed targets and into loops. Self-repair therefore sees none of them.
describe('Oberflächen-Hinweise in der Selbstreparatur (ADR 0486)', () => {
  const kopf = {
    element_type: 'text',
    ref_name: 'kopf',
    config: { content: '# Aufträge', renderMode: 'markdown' },
  };
  /** A page on which every surface rule fires — and the design linter finds nothing. */
  const vollerBefunde = (theme?: Record<string, unknown>) =>
    ({
      morfiraExport: 1,
      application: { slug: 'app', name: 'App', ...(theme ? { meta: { theme } } : {}) },
      recordSchemas: [
        {
          collection: 'auftraege',
          fields: [
            { name: 'status', type: 'select', options: ['offen', 'in_arbeit'] },
            { name: 'betrag', type: 'number', unit: '€' },
          ],
        },
      ],
      pages: [
        {
          slug: 'auftraege',
          elements: [
            kopf,
            {
              element_type: 'table',
              ref_name: 'liste',
              config: {
                columns: Array.from({ length: 10 }, (_, i) => ({
                  field: i === 0 ? 'status' : i === 1 ? 'betrag' : `f${i}`,
                })),
                options: { rowActions: [{ type: 'run_action', builtin: 'record_delete' }] },
              },
              data_source: { type: 'record', collection: 'auftraege' },
            },
            {
              element_type: 'kpi',
              ref_name: 'k1',
              config: { label: 'A', valueColumn: 'a', thresholds: [{ value: 1, color: '#f00' }] },
            },
            {
              element_type: 'kpi',
              ref_name: 'k2',
              config: { label: 'B', valueColumn: 'b', url: '#reiter=x' },
            },
            {
              element_type: 'chart',
              ref_name: 'c',
              config: { datasetColumns: [{ field: 'x', color: '#2563eb' }] },
            },
          ],
          layouts: {
            default: {
              items: [
                { elementId: 0, x: 0, y: 0, w: 12, h: 2 },
                { elementId: 2, x: 0, y: 2, w: 6, h: 2 },
                { elementId: 3, x: 6, y: 2, w: 6, h: 2 },
                { elementId: 1, x: 0, y: 4, w: 12, h: 6 },
                { elementId: 4, x: 0, y: 10, w: 12, h: 4 },
              ],
            },
            mobile: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 2 }] },
          },
        },
      ],
    }) as unknown as AppBundle;

  it('keine Oberflächen-Regel landet in findBuildIssues — auch nicht in Generation 2', () => {
    // Counterpart: the linter itself finds plenty on this page.
    const seite = vollerBefunde().pages[0]!;
    const hinweise = collectOberflaechenHinweise(
      seite.elements.map((el, i) => ({
        id: i,
        type: el.element_type,
        ref: el.ref_name ?? null,
        config: el.config,
        dataSource: el.data_source,
      })),
      seite.layouts as never,
      {
        generation: 2,
        felder: new Map([['auftraege', vollerBefunde().recordSchemas![0]!.fields as never]]),
      }
    );
    expect(new Set(hinweise.map((h) => h.messageKey)).size).toBeGreaterThanOrEqual(7);
    expect(findBuildIssues(vollerBefunde())).toEqual([]);
    expect(findBuildIssues(vollerBefunde({ generation: 2 }))).toEqual([]);
  });

  it('builder-validate ruft den Oberflächen-Linter nicht auf (Quelle)', () => {
    const quelle = readFileSync(
      join(import.meta.dirname, '..', 'services', 'ai', 'builder-validate.ts'),
      'utf8'
    );
    expect(quelle).not.toMatch(/collectOberflaechenHinweise|oberflaechen-hinweis/);
  });

  it('Generation 2: eine Seite ohne Kopf hat den Plattform-Titel — kein Auftrag „kopflos“', () => {
    const kopflos = (theme?: Record<string, unknown>) =>
      ({
        morfiraExport: 1,
        application: { slug: 'app', name: 'App', ...(theme ? { meta: { theme } } : {}) },
        pages: [
          {
            slug: 'liste',
            meta: { title: 'Liste' },
            elements: ['table', 'chart', 'table'].map((t, i) => ({
              element_type: t,
              ref_name: `e${i}`,
              config: {},
            })),
            layouts: {
              default: {
                items: [0, 1, 2].map((i) => ({ elementId: i, x: 0, y: i * 4, w: 12, h: 4 })),
              },
              mobile: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 4 }] },
            },
          },
        ],
      }) as unknown as AppBundle;
    expect(findBuildIssues(kopflos()).map((i) => i.kind)).toEqual(['design']);
    expect(findBuildIssues(kopflos({ generation: 2 }))).toEqual([]);
  });
});

describe('repairInstruction', () => {
  it('lists the issue messages and instructs a clean stop', () => {
    const out = repairInstruction([
      {
        kind: 'empty_page',
        page: 'home',
        message: 'Page "home" has no elements.',
        messageKey: 'ai.build.issue.emptyPage',
      },
    ]);
    expect(out).toContain('Page "home" has no elements.');
    expect(out).toMatch(/without further tool calls/);
  });
});

describe('the person reads a finding in their language (ADR 0591, AP9)', () => {
  const quelle = readFileSync(
    join(import.meta.dirname, '../services/ai/builder-validate.ts'),
    'utf8'
  );
  const sprache = (l: string) =>
    JSON.parse(
      readFileSync(join(import.meta.dirname, `../../../frontend/src/locales/${l}.json`), 'utf8')
    ) as { ai: { build: { issue: Record<string, string>; issueOnPage: string } } };
  const platzhalter = (s: string) => [...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort();

  it('every key the check names is in de.json and en.json, with the same placeholders', () => {
    const keys = [...quelle.matchAll(/'ai\.build\.issue\.(\w+)'/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThanOrEqual(6);
    const de = sprache('de').ai.build;
    const en = sprache('en').ai.build;
    for (const k of keys) {
      expect(de.issue[k], k).toBeTypeOf('string');
      expect(en.issue[k], k).toBeTypeOf('string');
      expect(platzhalter(de.issue[k]!), k).toEqual(platzhalter(en.issue[k]!));
    }
    expect(platzhalter(de.issueOnPage)).toEqual(['page', 'text']);
    expect(platzhalter(en.issueOnPage)).toEqual(['page', 'text']);
  });

  it('the model keeps the English text', () => {
    const issues = findBuildIssues(bundle([{ slug: 'home', elements: [] }]));
    expect(issues[0]).toMatchObject({
      message: 'Page "home" has no elements.',
      messageKey: 'ai.build.issue.emptyPage',
    });
  });
});
