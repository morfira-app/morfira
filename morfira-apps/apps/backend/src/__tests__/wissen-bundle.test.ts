import { readFileSync } from 'node:fs';
import { localizeDeep } from '@morfira/token-resolver';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { appBundleSchema } from '@morfira/zod-schemas';
import { planGridRows, type FillLayoutItem } from '@morfira/builder-shared';
import { buendelMitInternemHost } from '../services/werk-abgleich.js';

// GUARD for the Knowledge pages in the shipped bundle.
//
// They have moved twice: on 2026-08-11 into the Core console (the standalone app was archived),
// and on 2026-09-13 back into an **own** app `bundles/wissen/wissen.json` (ADR 0157) — this time for
// a different reason than back then: the console is the administration for administrators, and
// whoever wants to give employees their knowledge should not have to open the administration to
// them. The test reads where the pages are shipped today; a guard over a file that nobody ships
// any more would be green and worthless.
//
// The bundle is maintained by hand and is plain JSON — there is no compiler that notices a typo in
// the layout reference or a forgotten fallback value. If something like that only shows up in the
// browser, the app is imported and the error is in the database.
//
// What is checked is therefore what breaks silently without a guard:
//   (1) the bundle stays importable (appBundleSchema),
//   (2) every layout entry points to an element that exists — and vice versa,
//   (3) the search gets an EMPTY value without a search term, not a literal token,
//   (4) result lists jump to the note ID that the editor also reads,
//   (5) the view filters via `?property=feld=wert` — both halves with an empty fallback value,
//   (6) every `_actionName`/`_httpConnectorName` names something that the bundle brings along,
//   (7) the daily note is fetched via POST (the endpoint creates it idempotently),
//   (8) the menu has its sections (set by `menue-struktur.mjs`), every page a phone
//       layout, and jump targets carry the app's slug instead of a hard-coded one.

// The texts are `$i18n` nodes (Mehrsprachigkeit AP5c); these checks read the German one —
// `buendel-zweisprachig.test.ts` checks that the English is there.
const bundle = localizeDeep(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../../../bundles/wissen/wissen.json', import.meta.url)),
      'utf8'
    )
  ),
  'de'
) as {
  actions: { name: string }[];
  httpConnectors: { name: string }[];
  fragments?: { name: string; config?: { actions?: { name: string }[] } }[];
  pages: {
    slug: string;
    parentSlug?: string | null;
    sortOrder?: number;
    meta?: { title?: string; collapseMode?: string; showInMenu?: boolean };
    elements: {
      element_type: string;
      ref_name?: string;
      data_source?: { endpoint?: string; method?: string };
    }[];
    layouts?: Record<string, { items?: { elementId: number; w?: number }[] }>;
  }[];
};

/** All pages of the app — since ADR 0157 these are exclusively Knowledge pages. */
const wissenSeiten = bundle.pages;

/**
 * Elements that another element contains (dialog, tab, container) — they are deliberately **not**
 * in the layout, otherwise they would appear twice.
 */
function kinder(p: (typeof bundle.pages)[number]): Set<number> {
  const ids = new Set<number>();
  for (const e of p.elements as Array<{ config?: Record<string, unknown> }>) {
    const cfg = e.config ?? {};
    const listen = [
      cfg['children'],
      ...((cfg['tabs'] as { children?: unknown }[] | undefined) ?? []).map((t) => t.children),
    ];
    for (const liste of listen)
      if (Array.isArray(liste)) for (const id of liste) ids.add(Number(id));
  }
  return ids;
}

function page(slug: string) {
  const found = bundle.pages.find((p) => p.slug === slug);
  if (!found) throw new Error(`Seite "${slug}" fehlt im Bundle`);
  return found;
}

/**
 * Since ADR 0385, "Notizen" (notes) is **one** `notebook` element;
 * what the 26 building blocks of the old page wired up is done by the facade
 * `services/knowledge/notebook.ts`. The promises below therefore check the element and the facade
 * instead of buttons and actions.
 */
function notizbuch(): { config: Record<string, unknown> } {
  const el = (
    page('notizen').elements as Array<{ element_type: string; config?: Record<string, unknown> }>
  ).find((e) => e.element_type === 'notebook');
  expect(el, 'die Notizen-Seite trägt das Notizbuch').toBeTruthy();
  return { config: el?.config ?? {} };
}
const FASSADE = readFileSync(
  fileURLToPath(new URL('../services/knowledge/notebook.ts', import.meta.url)),
  'utf8'
);

describe('Wissens-Bündel: auslieferbar', () => {
  it('ist ein gültiges, importierbares App-Bundle', () => {
    const parsed = appBundleSchema.safeParse(bundle);
    expect(
      parsed.success,
      parsed.success ? '' : JSON.stringify(parsed.error?.issues?.slice(0, 4))
    ).toBe(true);
  });

  it('hat für jedes Element genau einen Layout-Platz', () => {
    // An element without a slot is invisible, a slot without an element a gap — you cannot tell
    // either from the JSON, because the link runs via the index.
    //
    // Applies to the Knowledge pages, not to the whole bundle: the console pages **deliberately**
    // keep `record-form` elements without a layout slot — they are opened in the drawer, not
    // placed in the page. Applied across all 31 pages the rule reported exactly that as an error.
    for (const p of wissenSeiten) {
      const positions = (p.layouts?.default?.items ?? [])
        .map((i) => i.elementId)
        .sort((a, b) => a - b);
      const enthalten = kinder(p);
      const expected = p.elements.map((_, index) => index).filter((i) => !enthalten.has(i));
      expect(positions, `Seite "${p.slug}"`).toEqual(expected);
    }
  });

  it('sucht ohne Suchbegriff nach nichts statt nach einem Token', () => {
    // Without the empty fallback value (`|`) `${params.q}` would stay literally and go to Core
    // like that — on first call the page would show a meaningless result list or an error.
    const table = page('suche').elements.find((e) => e.ref_name === 'suchtreffer');
    expect(table?.data_source?.endpoint).toContain('${params.q|}');
  });

  it('zeigt ohne Angabe den ganzen Bestand statt eines Token-Filters', () => {
    // The filter consists of two tokens (`feld` and `wert`). If one lacks the empty fallback value,
    // the page on first call would pass `property=${params.feld}=…` to Core — Core would see a
    // property named "${params.feld}" and the view would be permanently empty.
    const table = page('sichten').elements.find((e) => e.ref_name === 'sicht_treffer');
    expect(table?.data_source?.endpoint).toContain('property=${params.feld|}=${params.wert|}');
  });

  it('holt die Tagesnotiz per POST, weil der Endpunkt sie idempotent anlegt', () => {
    // A GET on `/notes/daily` answered 405 and the page would stay empty. The POST is deliberately
    // not a create call: it returns the day's note and creates it only if it is missing.
    const editor = page('tag').elements.find((e) => e.ref_name === 'tagesnotiz');
    expect(editor?.data_source?.method).toBe('POST');
    expect(editor?.data_source?.endpoint).toBe('/api/v1/notes/daily');
  });

  it('benennt in jeder Aktions- und Konnektor-Referenz etwas, das es im Bundle gibt', () => {
    // The import resolves `_actionName`/`_httpConnectorName` against the freshly created IDs and
    // **discards** a reference it does not find — no error, no message: the button is then simply
    // mute. A typo would therefore only be noticed in the browser.
    const text = JSON.stringify(wissenSeiten);
    const names = (key: string) =>
      [...text.matchAll(new RegExp(`"${key}":"([^"]+)"`, 'g'))].map((m) => m[1]);

    // Fragment-owned actions count too: a fragment brings its own `actions`, and a reference in it
    // (`crud_resource` → "delete") points to those, not to the app's. Without them the check
    // would report a break where the fragment is complete.
    const actions = new Set([
      ...bundle.actions.map((a) => a.name),
      ...(bundle.fragments ?? []).flatMap((f) => (f.config?.actions ?? []).map((a) => a.name)),
    ]);
    for (const key of ['_actionName', '_saveActionName', '_submitActionName']) {
      for (const name of names(key)) {
        expect(actions, `${key}: "${name}"`).toContain(name);
      }
    }
    const connectors = new Set(bundle.httpConnectors.map((c) => c.name));
    for (const name of names('_httpConnectorName')) {
      expect(connectors, `_httpConnectorName: "${name}"`).toContain(name);
    }
  });

  it('öffnet Treffer und Verweise über dieselbe Kennung, die das Notizbuch liest', () => {
    // The notebook keeps the open page under `note_id` in the address — the same ID with which
    // search, views, knowledge graph and "Wissen am Arbeitsort" (Knowledge at the workplace) open a note.
    expect(notizbuch().config['noteParam']).toBe('note_id');
    // The target carries the slug of the app in which the page runs (`${app.APP_SLUG}`), not a
    // hard-coded one: imported under another short name, `/wissen/…` jumped to nowhere.
    const linksToNote = JSON.stringify(bundle).match(
      /\/\$\{app\.APP_SLUG\}\/notizen\?note_id=\$\{row\.id\}/g
    );
    // Suchtreffer, Sicht, Wissensnetz …
    expect(linksToNote?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('keine Navigation springt in eine fremde App', () => {
    // The pages come from the console; their navigation URLs carried its slug. An overlooked
    // reference sends the employee into the administration app when searching — and they may not
    // even see it. You cannot see that in the JSON, in the browser only on click.
    const fremd = JSON.stringify(bundle).match(/\/(core-console|admin)\//g) ?? [];
    expect(fremd, 'Navigationsziele außerhalb der App').toEqual([]);
  });

  it('kein Sprungziel trägt den Slug der App fest eingetragen', () => {
    // A bundle can be imported under another short name; `/wissen/…` then jumped to nowhere.
    // `${app.APP_SLUG}` is set by the server from the app in which the page runs.
    const fest = JSON.stringify(bundle).match(/"\/wissen\//g) ?? [];
    expect(fest, 'fest eingetragene Adressen').toEqual([]);
  });

  it('der Host-Rewrite des Abgleichs erwischt jede Core-Referenz', () => {
    // The bundle is reproducible against the dev Core; the reconciliation rewrites the host on creating and upgrading.
    // If a `localhost` stayed, the app would not reach Core from the container.
    // The reconciliation's production function (ADR 0451), not a replica.
    const rewritten = JSON.stringify(buendelMitInternemHost(bundle, 'http://core-backend:8000'));
    expect(rewritten).not.toContain('localhost');
  });

  it('die Schreibaktionen laufen über core-notes, ohne eigenen Schlüssel', () => {
    // Only via the connector does the identity of the logged-in user travel along (ADR 0156). A step
    // with its own key would write every note under the server — "Meine Notizen" (My notes) would
    // then be a claim without backing.
    const befunde: string[] = [];
    for (const a of bundle.actions as unknown as Array<{ name: string; config?: unknown }>) {
      const cfg = (a.config ?? {}) as Record<string, unknown>;
      const schritte = [
        ...((cfg['steps'] as Record<string, unknown>[] | undefined) ?? []),
        ...((cfg['nodes'] as Record<string, unknown>[] | undefined) ?? []),
      ].filter((st) => st['type'] === 'http_request');
      for (const st of schritte) {
        if (st['_httpConnectorName'] !== 'core-notes') befunde.push(`${a.name}: kein core-notes`);
        if (String(st['url'] ?? '').startsWith('http')) befunde.push(`${a.name}: absolute Adresse`);
        if ('X-API-Key' in ((st['headers'] ?? {}) as Record<string, unknown>))
          befunde.push(`${a.name}: eigener Schlüssel`);
      }
    }
    expect(befunde, 'Schreibaktionen am Connector vorbei').toEqual([]);
  });

  it('der Connector reicht die Identität weiter', () => {
    const conns = bundle.httpConnectors as unknown as Array<{
      name: string;
      config: Record<string, unknown>;
    }>;
    expect(conns.map((c) => c.name)).toEqual(['core-notes']);
    expect(
      conns[0]?.config['forwardEndUser'],
      'ohne forwardEndUser bliebe „Meine Notizen" leer'
    ).toBe(true);
  });

  it('trennt „meine" und „gemeinsame" Notizen über eine Auswahl im Notizbuch (P3)', () => {
    // No fixed visibility on the element: the selection "Alle/Meine privaten/Gemeinsame" (All/My
    // private/Shared) is in the notebook, and the facade passes it on as `visibility=` to Core.
    expect(notizbuch().config['visibility'] ?? '').toBe('');
    expect(FASSADE).toContain('&visibility=${visibility}');
    expect(bundle.pages.map((p) => p.slug)).not.toContain('meine');
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/knowledge/notes.py', import.meta.url)
      ),
      'utf8'
    );
    // Without that, Core answered "Alle" (All) (`visibility=`) with 400, and the list would stay empty.
    expect(kern).toMatch(/\n {4}if visibility:\n/);
  });

  it('das Notizbuch zeigt alle Reiter der Seitenleiste (P2, ADR 0191/0385)', () => {
    // Backlinks, versions, proposals (M1), related and mentioned (M6): without `panels` all five.
    expect(notizbuch().config['panels'] ?? '').toBe('');
  });

  it('die private Notiz entsteht auch privat', () => {
    // The notebook creates privately with "Meine privaten" (My private); the facade passes the visibility on.
    expect(FASSADE).toContain("visibility: input.visibility ?? 'shared'");
  });

  // --- The cycle --------------------------------------------------------------------------------
  //
  // The core has had draft, approval, confirmation, gardener, trash and versions for months —
  // and for users there was nothing of it. This guard reconciles both sides: every step
  // must appear in the bundle AND in Core's route file. If it disappears there, a test breaks here
  // instead of silently a page; if it does not appear here, the human is missing half the cycle.
  const KREISLAUF: Array<{ schritt: string; imBundle: string; imKern: string }> = [
    { schritt: 'Eingang für Entwürfe', imBundle: 'drafts=true', imKern: 'drafts: bool = False' },
    { schritt: 'Freigeben', imBundle: '/approve', imKern: '"/{document_id}/approve"' },
    { schritt: 'Bestätigen', imBundle: '/review', imKern: '"/{document_id}/review"' },
    { schritt: 'Pflegebericht', imBundle: '/notes/gardening', imKern: '"/gardening"' },
    { schritt: 'Papierkorb', imBundle: '/notes/trash', imKern: '"/trash"' },
    { schritt: 'Zurückholen', imBundle: '/restore', imKern: '"/{document_id}/restore"' },
    { schritt: 'Versionen', imBundle: '/revisions', imKern: '"/{document_id}/revisions"' },
    { schritt: 'Filter nach Herkunft', imBundle: 'origin=', imKern: 'origin: str | None' },
    { schritt: 'Filter nach Alter', imBundle: 'stale_days=', imKern: 'stale_days: int | None' },
    // Change proposals (M1, Core ADR-057): an improvement to the note instead of a second one.
    { schritt: 'Vorschläge', imBundle: '/api/v1/notes/proposals?', imKern: '"/proposals"' },
    {
      schritt: 'Vorschlag prüfen',
      imBundle: '/proposals/${params.proposal_id}',
      imKern: '"/proposals/{proposal_id}"',
    },
    { schritt: 'Übernehmen', imBundle: '/accept', imKern: '"/proposals/{proposal_id}/accept"' },
    { schritt: 'Ablehnen', imBundle: '/reject', imKern: '"/proposals/{proposal_id}/reject"' },
    // Rate an answer (M2, Core ADR-058): 👎 with a correction becomes a proposal on the source note.
    { schritt: 'Antwort bewerten', imBundle: '/answer-feedback', imKern: '"/answer-feedback"' },
    // Links with one click (M6, Core ADR-060).
    {
      schritt: 'Ähnliche Notizen',
      imBundle: '/link-suggestions',
      imKern: '"/{document_id}/link-suggestions"',
    },
    {
      schritt: 'Unverlinkte Erwähnungen',
      imBundle: '/unlinked-mentions',
      imKern: '"/{document_id}/unlinked-mentions"',
    },
    { schritt: 'Verweis setzen', imBundle: '/links', imKern: '"/{document_id}/links"' },
    // Responsibility and review deadline (M5, Core ADR-061).
    { schritt: 'Meine Prüfaufgaben', imBundle: '/notes/review-tasks', imKern: '"/review-tasks"' },
    {
      schritt: 'Vorgaben je Ordner',
      imBundle: '/notes/folder-policies',
      imKern: '"/folder-policies"',
    },
    {
      schritt: 'Zuständigkeit setzen',
      // Since ADR 0385 the notebook sets them via the facade (template literal, hence the backtick).
      imBundle: '/stewardship`',
      imKern: '"/{document_id}/stewardship"',
    },
    {
      schritt: 'Zuständig werden',
      imBundle: '/stewardship/claim',
      imKern: '"/{document_id}/stewardship/claim"',
    },
    {
      schritt: 'Übergabe',
      imBundle: '/stewardship/handover',
      imKern: '"/stewardship/handover"',
    },
  ];

  it('verdrahtet jeden Schritt des Kreislaufs', () => {
    // Bundle or notebook facade (ADR 0385) — both talk to Core through the same connector.
    const roh = JSON.stringify(bundle) + FASSADE;
    for (const { schritt, imBundle } of KREISLAUF) {
      expect(roh, `${schritt} kommt im Bündel nicht vor (${imBundle})`).toContain(imBundle);
    }
  });

  it('und jeder dieser Schritte hat im Kern noch seinen Endpunkt', () => {
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    for (const { schritt, imKern } of KREISLAUF) {
      expect(kern, `${schritt}: ${imKern} steht nicht mehr in Cores notes.py`).toContain(imKern);
    }
  });

  it('die Seite „Fragen" kann ernten und verlinkt ihre Fundstellen in diese App', () => {
    // The circle closes here: question → answer with origin → draft in the inbox (phase 4).
    type Element = { element_type: string; ref_name?: string; config?: Record<string, unknown> };
    const seite = (bundle.pages as unknown as Array<{ slug: string; elements?: Element[] }>).find(
      (p) => p.slug === 'fragen'
    );
    expect(seite, 'Seite fragen').toBeDefined();
    const frage = (seite?.elements ?? []).find((e) => e.element_type === 'knowledge');
    expect(frage, 'knowledge-Element').toBeDefined();
    // By name, not by ID: IDs apply only in the installation in which they were
    // assigned (ADR 0156).
    expect(frage?.config?.['_harvestActionName']).toBe('notiz_ernten');
    expect(frage?.config?.['harvestActionId'], 'nackte Kennung im Bündel').toBeUndefined();
    // The jump target stays in this app — otherwise an employee lands in someone else's.
    expect(String(frage?.config?.['sourceLinkPrefix'] ?? '')).toMatch(/^\/\$\{app\.APP_SLUG\}\//);
  });

  it('richtet den Anwender-Assistenten auf die eigene Wissensbasis aus', () => {
    // Without these two variables the tool `search_knowledge` does not exist (ADR 0159) — and
    // in an app without released views the assistant would not appear at all.
    type Variable = { key: string; value?: string };
    const roh = (bundle as unknown as Record<string, unknown>)['variables'];
    const vars = new Map(
      ((roh as Variable[] | undefined) ?? []).map((v) => [v.key, v.value ?? ''])
    );
    expect(vars.get('WISSEN_CONNECTOR')).toBe('core-notes');
    expect(vars.get('WISSEN_COLLECTION')).toBe('wissen');
    // The named connector must also exist in the bundle.
    const conns = (bundle.httpConnectors as Array<{ name: string }> | undefined) ?? [];
    expect(conns.map((c) => c.name)).toContain(vars.get('WISSEN_CONNECTOR'));
  });

  it('die Ernte-Aktion übergibt Sitzung und Belege — den Text holt Core selbst', () => {
    type Aktion = { name: string; config?: { nodes?: Array<Record<string, unknown>> } };
    const ernten = (bundle.actions as unknown as Aktion[]).find((a) => a.name === 'notiz_ernten');
    expect(ernten, 'Aktion notiz_ernten').toBeDefined();
    const schritt = (ernten?.config?.nodes ?? []).find((n) => n['type'] === 'http_request');
    expect(schritt?.['url']).toBe('/api/v1/notes/harvest');
    expect(schritt?.['method']).toBe('POST');
    const koerper = (schritt?.['bodyJson'] ?? {}) as Record<string, unknown>;
    expect(koerper['session_id']).toBe('${params.session_id}');
    // Action parameters are strings (`runActionInputSchema`) — a list in the call is rejected with
    // "Expected string, received array". The sources therefore travel as JSON text and are turned
    // back here via the house mechanism `$fromJson` into the list that Core expects.
    expect(koerper['sources']).toEqual({ $fromJson: '${params.sources}' });
    // What does NOT travel along: the answer text. If it came from the browser, anyone could
    // claim any "answer" — Core reads it from its own history (Core ADR-026).
    expect(Object.keys(koerper)).not.toContain('body_md');
    expect(Object.keys(koerper)).not.toContain('answer');
  });

  it('die Seite „Fragen" lässt Antworten bewerten — mit genau den Feldern, die Core liest', () => {
    // Knowledge expansion M2: a field that the action sends and Core does not know is silently
    // discarded by Pydantic — the proposal would then arise without a section or not at all.
    type Element = { element_type: string; config?: Record<string, unknown> };
    const seite = (bundle.pages as unknown as Array<{ slug: string; elements?: Element[] }>).find(
      (p) => p.slug === 'fragen'
    );
    const frage = (seite?.elements ?? []).find((e) => e.element_type === 'knowledge');
    expect(frage?.config?.['_feedbackActionName']).toBe('antwort_bewerten');
    expect(frage?.config?.['feedbackActionId'], 'nackte Kennung im Bündel').toBeUndefined();

    type Aktion = { name: string; config?: { nodes?: Array<Record<string, unknown>> } };
    const aktion = (bundle.actions as unknown as Aktion[]).find(
      (a) => a.name === 'antwort_bewerten'
    );
    const schritt = (aktion?.config?.nodes ?? []).find((n) => n['type'] === 'http_request');
    expect(schritt?.['url']).toBe('/api/v1/notes/answer-feedback');
    expect(schritt?.['_httpConnectorName'], 'Identität reist nur über den Connector').toBe(
      'core-notes'
    );
    const felder = Object.keys((schritt?.['bodyJson'] ?? {}) as Record<string, unknown>).sort();
    // The parameters that the element sends (KnowledgeElement.tsx, `bewerten`).
    expect(felder).toEqual(
      [
        'comment',
        'correction',
        'document_id',
        'heading',
        'message_no',
        'question',
        'rating',
        'session_id',
        'setup',
      ].sort()
    );
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    const modell = /class AnswerFeedbackIn\(BaseModel\):([\s\S]*?)\n\n\S/.exec(kern)?.[1] ?? '';
    const imKern = [...modell.matchAll(/^ {4}(\w+): /gm)].map((m) => m[1]).sort();
    expect(imKern, 'Cores AnswerFeedbackIn').toEqual(felder);
  });

  it('nennt die Herkunft „Rückmeldung" überall, wo Vorschläge stehen', () => {
    // Every badge that `harvest` knows must also be known to `feedback` — otherwise the bare ID
    // appears there. And only preset colors: "purple" does not exist, the badge stayed colorless.
    const presets = new Set(['red', 'green', 'yellow', 'blue', 'gray']);
    const plaketten: Array<{ labels: Record<string, string>; colors: Record<string, string> }> = [];
    const besuche = (o: unknown): void => {
      if (Array.isArray(o)) return o.forEach(besuche);
      if (!o || typeof o !== 'object') return;
      const r = o as Record<string, unknown>;
      const params = r['params'] as { labels?: Record<string, string> } | undefined;
      if (r['type'] === 'badge' && params?.labels?.['harvest']) {
        plaketten.push(params as never);
      }
      Object.values(r).forEach(besuche);
    };
    besuche(bundle.pages);
    expect(plaketten.length).toBeGreaterThanOrEqual(2);
    // The notebook sidebar names the origin through its translation.
    const de = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../frontend/src/locales/de.json', import.meta.url)),
        'utf8'
      )
    ) as { notebook: { origin: Record<string, string> } };
    expect(de.notebook.origin['feedback']).toBe('Aus einer Rückmeldung');
    for (const p of plaketten) {
      expect(p.labels['feedback']).toBe('Aus einer Rückmeldung');
      for (const farbe of Object.values(p.colors)) expect(presets.has(farbe), farbe).toBe(true);
    }
  });

  it('jede Befundart des Gärtners hat im Pflegebericht Namen, Farbe und Filter', () => {
    // Knowledge expansion M3: a new kind of finding that the UI does not know would appear there as
    // a bare ID ("asked_unanswered") — and could not be filtered out.
    const gaertner = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/knowledge/gardener.py', import.meta.url)
      ),
      'utf8'
    );
    const arten = [
      ...new Set([...gaertner.matchAll(/kind="([a-z_]+)"/g)].map((m) => m[1] ?? '')),
    ].filter(Boolean);
    expect(arten).toEqual(
      expect.arrayContaining(['stale', 'gap', 'orphan', 'duplicate', 'hot_unreviewed'])
    );
    type Element = { ref_name?: string; element_type: string; config: Record<string, unknown> };
    const pflege = (bundle.pages as unknown as Array<{ slug: string; elements: Element[] }>).find(
      (p) => p.slug === 'pflege'
    )!;
    const befunde = pflege.elements.find((e) => e.ref_name === 'befunde')!;
    const plakette = (befunde.config['columns'] as Array<Record<string, unknown>>)[0]![
      'formatter'
    ] as { params: { labels: Record<string, string>; colors: Record<string, string> } };
    const filter = pflege.elements.find(
      (e) => e.element_type === 'dropdown' && e.config['label'] === 'Befund'
    )!;
    const werte = (filter.config['staticData'] as Array<{ value: string }>).map((o) => o.value);
    for (const art of arten) {
      expect(plakette.params.labels[art], `Name für ${art}`).toBeTruthy();
      expect(plakette.params.colors[art], `Farbe für ${art}`).toBeTruthy();
      expect(werte, `Filter für ${art}`).toContain(art);
    }
  });

  it('die Notiz zeigt, wie oft sie Beleg war — mit dem Feld, das Core liefert', () => {
    expect(FASSADE).toContain("row['citation_label']");
    const signale = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/knowledge/signals.py', import.meta.url)
      ),
      'utf8'
    );
    expect(signale).toContain('"citation_label"');
  });

  it('beide Editoren bieten die KI-Hilfe an, und „Verweis setzen" schickt, was Core liest', () => {
    type Element = { ref_name?: string; config: Record<string, unknown> };
    const seiten = bundle.pages as unknown as Array<{ slug: string; elements: Element[] }>;
    const editor = (slug: string, ref: string) =>
      seiten.find((p) => p.slug === slug)!.elements.find((e) => e.ref_name === ref)!;
    expect(notizbuch().config['aiAssist']).toBe(true);
    expect(editor('tag', 'tagesnotiz').config['aiAssist']).toBe(true);
    // "Verweis setzen" (Set link) sends the facade with `{ title, mode }`.
    expect(FASSADE).toMatch(/path: `\/api\/v1\/notes\/\$\{noteId\}\/links`, body: input/);
    expect(FASSADE).toContain("input: { title: string; mode: 'mention' | 'see_also' }");
    const felder = ['mode', 'title'];
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    const modell = /class LinkIn\(BaseModel\):([\s\S]*?)\n\n\S/.exec(kern)?.[1] ?? '';
    const imKern = [...modell.matchAll(/^ {4}(\w+): /gm)].map((m) => m[1] ?? '').sort();
    expect(imKern, 'Cores LinkIn').toEqual(felder);
    // Core knows both kinds that the tabs use.
    const linking = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/knowledge/linking.py', import.meta.url)
      ),
      'utf8'
    );
    expect(linking).toContain('("mention", "see_also")');
  });

  it('der Prüflauf auf Widersprüche ist verdrahtet — und jeder neue Befund hat Namen, Farbe, Filter', () => {
    // Wissen-Ausbau M7 (Apps ADR 0347, Core ADR-062).
    type Node = Record<string, unknown>;
    const aktion = (
      bundle.actions as unknown as Array<{ name: string; config: { nodes: Node[] } }>
    ).find((a) => a.name === 'wissen_pruefen')!;
    const pruefen = aktion.config.nodes.find((n) => n['type'] === 'knowledge_check')!;
    expect(pruefen['_httpConnectorName']).toBe('core-notes');
    expect(pruefen['collection']).toBe('${app.COLLECTION}');
    // An empty model must not arrive as a literal token at the model choice.
    expect(pruefen['model']).toBe('${app.PRUEF_MODELL|}');
    const variablen = (bundle as unknown as { variables: Array<{ key: string }> }).variables;
    expect(variablen.map((v) => v.key)).toContain('PRUEF_MODELL');

    type Element = { ref_name?: string; element_type: string; config: Record<string, unknown> };
    const pflege = (bundle.pages as unknown as Array<{ slug: string; elements: Element[] }>).find(
      (p) => p.slug === 'pflege'
    )!;
    const knopf = pflege.elements.find((e) => e.ref_name === 'widersprueche_pruefen')!;
    expect((knopf.config['action'] as Node)['_actionName']).toBe('wissen_pruefen');
    expect(knopf.config['confirm']).toBeTruthy(); // costs money — never without a follow-up question
    const befunde = pflege.elements.find((e) => e.ref_name === 'befunde')!;
    const plakette = (befunde.config['columns'] as Array<Record<string, unknown>>)[0]![
      'formatter'
    ] as { params: { labels: Record<string, string>; colors: Record<string, string> } };
    const filter = pflege.elements.find(
      (e) => e.element_type === 'dropdown' && e.config['label'] === 'Befund'
    )!;
    const werte = (filter.config['staticData'] as Array<{ value: string }>).map((o) => o.value);
    const zahlen = pflege.elements.find((e) => e.ref_name === 'befund_zahlen')!;
    const spalten = (zahlen.config['metrics'] as Array<{ column: string }>).map((m) => m.column);
    for (const art of ['contradiction', 'outdated', 'expired']) {
      expect(plakette.params.labels[art], `Name für ${art}`).toBeTruthy();
      expect(plakette.params.colors[art], `Farbe für ${art}`).toBeTruthy();
      expect(werte, `Filter für ${art}`).toContain(art);
      expect(spalten, `Zahl für ${art}`).toContain(art);
    }
    expect(spalten).toContain('contradiction_open');

    // And Core still knows these kinds, counters and paths.
    const lesen = (pfad: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../../../../morfira-core/backend/${pfad}`, import.meta.url)),
        'utf8'
      );
    const gaertner = lesen('app/knowledge/gardener.py');
    for (const wort of [
      '"contradiction"',
      '"outdated"',
      'kind="expired"',
      '"contradiction_open"',
    ]) {
      expect(gaertner, `${wort} fehlt im Gärtner`).toContain(wort);
    }
    const routen = lesen('app/api/routes/notes.py');
    const dienst = readFileSync(
      fileURLToPath(new URL('../services/ai/knowledge-check.ts', import.meta.url)),
      'utf8'
    );
    for (const weg of ['/contradiction-candidates', '/contradiction-checks']) {
      expect(dienst, `der Prüflauf ruft ${weg}`).toContain(`/api/v1/notes${weg}`);
      expect(routen, `${weg} steht nicht mehr in Cores notes.py`).toContain(`"${weg}"`);
    }
    // The counterpart row action reads the field that Core delivers **flat**: row tokens do not
    // resolve nested fields — `${row.detail.other_id}` arrived literally in the walkthrough.
    expect(gaertner).toContain('"other_id": str(f.detail.get("other_id") or "")');
    const zeilen = (befunde.config['options'] as { rowActions: Array<Record<string, unknown>> })
      .rowActions;
    const sprung = String(zeilen.find((a) => a['label'] === 'Gegenstück öffnen')!['url']);
    expect(sprung).toContain('${row.other_id}');
    expect(sprung).not.toMatch(/\$\{row\.[a-z_]+\./);
  });

  it('Zuständigkeit, Vorgabe und Übergabe schicken nur Felder, die Core liest', () => {
    // Pydantic silently ignores unknown fields: a mistyped name in the body would mean the
    // responsibility is never set — and the answer would still be 200.
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    const felder = (klasse: string): string[] => {
      const kopf = new RegExp(`class ${klasse}\\((\\w+)\\):([\\s\\S]*?)\\n\\n\\S`).exec(kern);
      const eigene = [...(kopf?.[2] ?? '').matchAll(/^ {4}(\w+): /gm)].map((m) => m[1] ?? '');
      const eltern = kopf?.[1];
      return eltern && eltern !== 'BaseModel' && eltern !== '_BlankIsNone'
        ? [...felder(eltern), ...eigene]
        : eigene;
    };
    type Aktion = { name: string; config?: { nodes?: Array<Record<string, unknown>> } };
    const koerper = (name: string) => {
      const aktion = (bundle.actions as unknown as Aktion[]).find((a) => a.name === name);
      const schritt = (aktion?.config?.nodes ?? []).find((n) => n['type'] === 'http_request');
      return Object.keys((schritt?.['bodyJson'] ?? {}) as Record<string, unknown>).sort();
    };
    // The notebook sets the responsibility on the note via the facade (ADR 0385).
    const fassadeFelder = ['review_interval_days', 'steward_group', 'steward_user'];
    for (const f of fassadeFelder) expect(FASSADE).toContain(`${f}:`);
    expect(fassadeFelder).toEqual(felder('StewardshipIn').sort());
    expect(koerper('ordner_vorgabe')).toEqual(felder('FolderPolicyIn').sort());
    const uebergabe = felder('HandoverIn');
    expect(uebergabe.length).toBeGreaterThan(0);
    for (const feld of koerper('uebergabe')) expect(uebergabe, 'HandoverIn').toContain(feld);
    // The preview on the page is the same query without `apply`.
    const liste = page('zustaendigkeit').elements.find((e) => e.ref_name === 'uebergabe_liste') as
      | { data_source?: { endpoint?: string; method?: string; body?: Record<string, unknown> } }
      | undefined;
    expect(liste?.data_source?.endpoint).toBe('/api/v1/notes/stewardship/handover');
    expect(liste?.data_source?.method).toBe('POST');
    expect(Object.keys(liste?.data_source?.body ?? {})).not.toContain('apply');
    // An empty field must arrive empty, not as `${page.elements.an.value}` — otherwise the
    // handover went to a "group" of that name (found in the walkthrough).
    const knopf = page('zustaendigkeit').elements.find((e) => e.ref_name === 'uebergeben') as
      | { config?: { action?: { params?: Record<string, string> } } }
      | undefined;
    const eingaben = [
      ...Object.values(liste?.data_source?.body ?? {}),
      ...Object.values(knopf?.config?.action?.params ?? {}),
    ].filter((v): v is string => typeof v === 'string' && v.includes('page.elements'));
    expect(eingaben.length).toBe(4);
    for (const wert of eingaben) expect(wert, wert).toMatch(/\|\}$/);
    // The note shows who takes care of it — with the field that Core delivers.
    expect(FASSADE).toContain("row['stewardship_label']");
    const regeln = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/knowledge/stewardship.py', import.meta.url)
      ),
      'utf8'
    );
    expect(regeln).toContain('"stewardship_label"');
  });

  it('„Vervollständigen" reicht einen Vorschlag ein — mit genau den Feldern, die Core liest', () => {
    // M8b (ADR 0351): Pydantic silently ignores unknown fields. If `reason` were named differently,
    // the proposal would arrive without a justification. Since ADR 0385 the notebook facade submits it.
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    const proposalIn = /class ProposalIn\(BaseModel\):([\s\S]*?)\n\n\S/.exec(kern)?.[1] ?? '';
    const felder = [...proposalIn.matchAll(/^ {4}(\w+): /gm)].map((m) => m[1]);
    expect(kern).toContain('@router.post("/{document_id}/proposals"');
    expect(FASSADE).toContain('path: `/api/v1/notes/${noteId}/proposals`');
    for (const feld of ['body_md', 'reason', 'base_version']) {
      expect(FASSADE).toContain(`${feld}:`);
      expect(felder, 'ProposalIn').toContain(feld);
    }
    expect(notizbuch().config['aiAssist']).toBe(true);
  });

  it('und Cores Ernte-Endpunkt heißt noch so', () => {
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    expect(kern).toContain('"/harvest"');
    // And it still accepts session and sources.
    expect(kern).toContain('session_id');
    expect(kern).toContain('sources');
  });

  it('reicht beim Speichern die Version weiter, damit gleichzeitiges Bearbeiten auffällt', () => {
    // The notebook saves with a base version; the facade passes it as `base_version` to Core
    // (ADR 0380), and Core still accepts it.
    expect(FASSADE).toContain('base_version: input.baseVersion');
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    expect(kern).toContain('base_version: int | None');
  });

  it('reicht „mit KI-Hilfe“ auf beiden Speicherwegen weiter, und Core nimmt es noch an (ADR 0619)', () => {
    // Notebook: through the facade. Note editor: through the save action of the bundle — an
    // empty parameter falls away there (`$fromJson`), so a save without the mark stays as it was.
    expect(FASSADE).toContain('ai_assisted: true');
    const aktion = (
      bundle.actions as unknown as {
        name: string;
        config: { nodes: { type: string; bodyJson?: Record<string, unknown> }[] };
      }[]
    ).find((a) => a.name === 'notiz_speichern');
    const knoten = aktion?.config.nodes.find((n) => n.type === 'http_request');
    expect(knoten?.bodyJson?.['ai_assisted']).toEqual({ $fromJson: '${params.ai_assisted}' });
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    const updateIn = /class NoteUpdateIn\(BaseModel\):([\s\S]*?)\n\n\S/.exec(kern)?.[1] ?? '';
    expect(updateIn).toContain('ai_assisted: bool | None');
  });

  // --- Menu and devices -------------------------------------------------------------------------

  it('ordnet die Seiten in vier klappbare Rubriken', () => {
    // Until 2026-10 all pages hung flat under a header that was named like the app. The structure
    // is set by `menue-struktur.mjs`; this test catches a page that came in by hand or via export
    // without the script.
    const oben = bundle.pages.filter((p) => !p.parentSlug).map((p) => p.slug);
    expect(oben).toEqual(['tag', 'notizen', 'suche', 'pflege']);
    const slugs = new Set(bundle.pages.map((p) => p.slug));
    const verwaist = bundle.pages.filter((p) => p.parentSlug && !slugs.has(p.parentSlug));
    expect(
      verwaist.map((p) => p.slug),
      'parentSlug ohne Seite'
    ).toEqual([]);
  });

  it('jede Rubrik mit sichtbaren Unterseiten ist klappbar und startet zu', () => {
    const sichtbar = bundle.pages.filter((p) => p.meta?.showInMenu !== false);
    const koepfe = new Set(sichtbar.map((p) => p.parentSlug).filter(Boolean));
    const offen = bundle.pages
      .filter((p) => koepfe.has(p.slug) && p.meta?.collapseMode !== 'collapsed')
      .map((p) => p.slug);
    expect(offen).toEqual([]);
    // And vice versa: an arrow on "Heute" (Today) unfolded nothing — its only subpage
    // is hidden.
    const ohneKinder = bundle.pages
      .filter((p) => p.meta?.collapseMode && !koepfe.has(p.slug))
      .map((p) => p.slug);
    expect(ohneKinder).toEqual([]);
  });

  it('vergibt jede Menü-Position nur einmal und benennt jede Seite', () => {
    // Two pages with the same `sortOrder` appear in the order that the database delivers.
    const positionen = bundle.pages.map((p) => p.sortOrder);
    expect(new Set(positionen).size).toBe(positionen.length);
    expect(bundle.pages.filter((p) => !p.meta?.title).map((p) => p.slug)).toEqual([]);
  });

  it('öffnet mit „Heute" — einer Seite, die es gibt (ADR 0190)', () => {
    const meta = (bundle as unknown as { application: { meta?: { startPage?: string } } })
      .application.meta;
    expect(meta?.startPage).toBe('tag');
    expect(bundle.pages.map((p) => p.slug)).toContain(meta?.startPage);
  });

  it('zeigt am „Eingang" im Menü, wie viele Entwürfe warten (ADR 0192)', () => {
    // A draft is invisible to search and AI until someone approves it — without a counter
    // nobody saw that one is waiting.
    const eingang = page('eingang') as unknown as {
      meta?: { navCount?: { element?: string } };
      elements: { ref_name?: string; data_source?: { endpoint?: string } }[];
    };
    const ref = eingang.meta?.navCount?.element;
    const liste = eingang.elements.find((e) => e.ref_name === ref);
    expect(liste?.data_source?.endpoint).toContain('drafts=true');
  });

  it('meldet sich als Teilen-Ziel, statt im Manifest fest zu stehen (ADR 0193)', () => {
    // Opened via the menu, "Geteiltes" (Shared) showed an empty field. The page is reachable via
    // `/teilen`: the manifest points there, the platform forwards to the page that reports itself as
    // the target — under the short name the app really has.
    const teilen = page('teilen') as unknown as {
      meta?: { showInMenu?: boolean; shareTarget?: boolean };
    };
    expect(teilen.meta?.showInMenu).toBe(false);
    expect(teilen.meta?.shareTarget).toBe(true);
    const manifest = readFileSync(
      fileURLToPath(new URL('../../../frontend/public/manifest.webmanifest', import.meta.url)),
      'utf8'
    );
    expect(manifest).toContain('"action": "/teilen"');
    expect(manifest, 'kein App-Kürzel im Manifest').not.toContain('/wissen/');
  });

  it('gibt jeder Seite ein Telefon-Layout mit jedem Element in voller Breite', () => {
    // Without `mobile` the renderer takes the desktop grid: the daily note appeared on the phone as
    // two narrow strips side by side (8 + 4 columns) — of all pages the one for on the go.
    const befunde: string[] = [];
    for (const p of bundle.pages) {
      const mobil = p.layouts?.['mobile']?.items ?? [];
      const ids = mobil.map((i) => i.elementId).sort((a, b) => a - b);
      const enthalten = kinder(p);
      const erwartet = p.elements.map((_, i) => i).filter((i) => !enthalten.has(i));
      if (JSON.stringify(ids) !== JSON.stringify(erwartet))
        befunde.push(`${p.slug}: Elemente fehlen oder doppelt`);
      // A dialog occupies only one anchor slot (1×1) — it opens as a window, not in the page.
      const dialoge = new Set(
        p.elements.map((e, i) => (e.element_type === 'dialog' ? i : -1)).filter((i) => i >= 0)
      );
      if (mobil.some((i) => i.w !== 12 && !dialoge.has(i.elementId)))
        befunde.push(`${p.slug}: nicht volle Breite`);
    }
    expect(befunde).toEqual([]);
  });

  it('das Notizbuch füllt die Seite über das Raster, nicht über eine eigene Rechnung (ADR 0536)', () => {
    // Until ADR 0536 the notebook set its height itself (`100dvh - 8.5rem`) and was 4 px above the
    // space that header, margin and page title leave — the page got a scrollbar. Now it
    // fills the row in which it ends (ADR 0187); `h` is the minimum height, `rowHeight` gives it a
    // measure (without it `grid-auto-rows` would be invalid and every track sized by content).
    const seite = bundle.pages.find((p) => p.slug === 'notizen');
    const befunde: string[] = [];
    for (const [art, layout] of Object.entries(seite?.layouts ?? {})) {
      const l = layout as unknown as {
        rowHeight?: number;
        gap?: number;
        items?: (FillLayoutItem & { elementId: number })[];
      };
      const nb = seite!.elements.findIndex((e) => e.element_type === 'notebook');
      const platz = l.items?.find((i) => i.elementId === nb);
      if (typeof l.rowHeight !== 'number') befunde.push(`${art}: ohne rowHeight`);
      if (platz?.fillY !== true) befunde.push(`${art}: Notizbuch füllt nicht`);
      const plan = planGridRows({
        rowHeight: l.rowHeight ?? 0,
        gap: l.gap ?? 8,
        items: l.items ?? [],
      });
      if (plan.fills !== true || plan.fit !== 'scroll')
        befunde.push(`${art}: keine füllende Hülle`);
    }
    expect(Object.keys(seite?.layouts ?? {}).sort()).toEqual(['default', 'mobile']);
    expect(befunde).toEqual([]);
  });

  it('legt Vorlagen in dem Ordner an, in dem Core sie sucht', () => {
    type Aktion = { name: string; config?: { nodes?: Array<Record<string, unknown>> } };
    const anlegen = (bundle.actions as unknown as Aktion[]).find(
      (a) => a.name === 'vorlage_anlegen'
    );
    const schritt = (anlegen?.config?.nodes ?? []).find((n) => n['type'] === 'http_request');
    expect((schritt?.['bodyJson'] as Record<string, unknown>)?.['folder']).toBe(
      '${app.VORLAGEN_ORDNER}'
    );
    const vars = (bundle as unknown as { variables: { key: string; value: string }[] }).variables;
    // Core's default for `notes_template_folder` (knowledge/templates.py).
    expect(vars.find((v) => v.key === 'VORLAGEN_ORDNER')?.value).toBe('Vorlagen');
  });

  // --- Umbenennen, Verschieben, Teilen (Core ADR-041) --------------------------------------------

  it('benennt um und verschiebt, ohne den Text mitzuschicken', () => {
    // Whoever had to send the text along would overwrite what someone else has saved in the
    // meantime. The facade sends only what comes along — `body_md` only when saving the text.
    expect(FASSADE).toContain('...(input.bodyMd !== undefined ? { body_md: input.bodyMd } : {})');
    expect(FASSADE).toContain(
      '...(input.title !== undefined ? { title: input.title.trim() } : {})'
    );
  });

  it('und Core nimmt Text optional und Sichtbarkeit beim Ändern an', () => {
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/api/routes/notes.py', import.meta.url)
      ),
      'utf8'
    );
    const update = kern.slice(kern.indexOf('class NoteUpdateIn'));
    expect(update).toContain('body_md: str | None = None');
    expect(update).toContain('visibility: str | None = None');
  });

  it('gibt nur der Freigabe eine Rückfrage, nicht dem Bestätigen', () => {
    // Confirming changes nothing and happens often — a follow-up question for it would train
    // people to click it away. Approving and permanent deletion are decisions; those ask.
    // A follow-up question is `true` (default text) or an object with its own title and text.
    type Zeilenaktion = { _actionName?: string; confirm?: boolean | { title?: string } };
    const aktionen: Zeilenaktion[] = [];
    for (const seite of bundle.pages as unknown as Array<{ elements?: unknown[] }>) {
      for (const el of (seite.elements ?? []) as Array<{
        config?: { options?: { rowActions?: Zeilenaktion[] } };
      }>) {
        aktionen.push(...(el.config?.options?.rowActions ?? []));
      }
    }
    const confirmFuer = (name: string): boolean[] =>
      aktionen
        .filter((a) => a._actionName === name)
        .map((a) => a.confirm === true || (typeof a.confirm === 'object' && a.confirm !== null));

    expect(confirmFuer('notiz_bestaetigen').every((c) => c === false)).toBe(true);
    expect(confirmFuer('notiz_freigeben').every((c) => c === true)).toBe(true);
    expect(confirmFuer('notiz_endgueltig_loeschen').every((c) => c === true)).toBe(true);
  });

  // --- Visual inspection 2026-10-02 -------------------------------------------------------------

  type El = {
    element_type: string;
    ref_name?: string;
    config?: Record<string, unknown>;
    data_source?: { endpoint?: string; rootPath?: string } | null;
  };
  const els = (slug: string) => page(slug).elements as unknown as El[];
  const elem = (slug: string, ref: string) => els(slug).find((e) => e.ref_name === ref);

  it('löst jede Eingabe mit Enter aus und leert sie nach dem Erfolg', () => {
    // Enter did nothing in search and quick capture, and the text stayed after "Anhängen" (Append).
    const paare: [string, string, string][] = [
      ['tag', 'erfassung', 'erfassen_button'],
      ['suche', 'suchfeld', 'suchen_button'],
      ['vorlagen', 'vorlage_titel', 'vorlage_button'],
      ['vorlagen', 'neue_vorlage', 'vorlage_neu_button'],
    ];
    for (const [slug, feld, knopf] of paare) {
      expect(elem(slug, feld)?.config?.['submitRef'], `${slug}/${feld}`).toBe(knopf);
    }
    expect(elem('tag', 'erfassen_button')?.config?.['clearRefs']).toEqual(['erfassung']);
  });

  it('öffnet eine eben angelegte Notiz — die Aktion legt ihr Ergebnis unter `notiz` ab', () => {
    type Aktion = { name: string; config?: { nodes?: Array<Record<string, unknown>> } };
    const ergebnis = (name: string) =>
      (
        (bundle.actions as unknown as Aktion[]).find((a) => a.name === name)?.config?.nodes ?? []
      ).find((n) => n['type'] === 'http_request')?.['resultKey'];
    for (const [slug, knopf, aktion] of [
      ['vorlagen', 'vorlage_button', 'notiz_aus_vorlage'],
    ] as const) {
      expect(elem(slug, knopf)?.config?.['successUrl'], knopf).toContain('${result.notiz.body.id}');
      expect(ergebnis(aktion), aktion).toBe('notiz');
    }
  });

  it('zeigt Zeitstempel formatiert, nie als ISO-Text', () => {
    // The trash showed "2026-09-13T11:12:50.912282+00:00".
    const roh: string[] = [];
    for (const p of bundle.pages) {
      for (const e of p.elements as unknown as El[]) {
        // `columns` is a number (grid) for the key-figures group, not a column list.
        const roheSpalten = e.config?.['columns'];
        const spalten = Array.isArray(roheSpalten)
          ? (roheSpalten as { field: string; formatter?: unknown }[])
          : [];
        for (const c of spalten) {
          if (/_at$/.test(c.field) && !c.formatter) roh.push(`${p.slug}/${e.ref_name}: ${c.field}`);
        }
      }
    }
    expect(roh).toEqual([]);
  });

  it('nennt beim Löschen, Verwerfen und Freigeben den Titel', () => {
    // "Soll die Aktion für diesen Eintrag ausgeführt werden?" (Should the action be run for this entry?) does not say which note is meant.
    for (const [slug, ref, name] of [
      ['papierkorb', 'papierkorb_liste', 'notiz_endgueltig_loeschen'],
      ['eingang', 'eingang_liste', 'notiz_freigeben'],
      ['eingang', 'eingang_liste', 'notiz_loeschen'],
    ] as const) {
      const a = (
        (elem(slug, ref)?.config?.['options'] as { rowActions: Record<string, unknown>[] })
          .rowActions ?? []
      ).find((x) => x['_actionName'] === name);
      expect((a?.['confirm'] as { title?: string })?.title, name).toContain('${row.title}');
    }
  });

  it('erklärt Befunde in Sätzen und bietet je Art die passende Tat', () => {
    const befunde = elem('pflege', 'befunde')!;
    const spalten = (befunde.config?.['columns'] as { field: string }[]).map((c) => c.field);
    expect(spalten).toContain('explanation');
    expect(spalten).not.toContain('detail');
    const aktionen = (
      befunde.config?.['options'] as {
        rowActions: { label: string; visibleIf?: { value: string }[] }[];
      }
    ).rowActions;
    const fuer = (label: string) => aktionen.find((a) => a.label === label)?.visibleIf?.[0]?.value;
    // Confirming also settles "often used, unconfirmed" and "reported as wrong" (M3).
    expect(fuer('Bestätigen')).toBe('stale,hot_unreviewed,disputed');
    expect(fuer('Notiz anlegen')).toBe('asked_unanswered');
    expect(fuer('Braucht keine Notiz')).toBe('asked_unanswered');
    expect(fuer('Keine Dublette')).toBe('duplicate');
    expect(fuer('Darf allein stehen')).toBe('orphan');
    expect(fuer('Lücke ist gewollt')).toBe('gap');
    // Without a default in the token the address stayed unresolved until the first selection.
    expect(befunde.data_source?.endpoint).toContain(
      'stale_days=${page.elements.bericht_alter.value|90}'
    );
    expect(elem('pflege', 'befund_zahlen')?.data_source?.rootPath).toBe('counts');
  });

  it('zeigt in der Suche Wörter statt Signalwerte und markiert den Begriff', () => {
    const spalten = elem('suche', 'suchtreffer')?.config?.['columns'] as {
      field: string;
      formatter?: { type: string };
    }[];
    expect(spalten.find((c) => c.field === 'matched_by')?.formatter?.type).toBe('badge');
    expect(spalten.find((c) => c.field === 'snippet')?.formatter?.type).toBe('highlight');
    expect(spalten.map((c) => c.field)).not.toContain('signals');
  });

  it('bietet in Sichten die vorhandenen Eigenschaften an, statt den Namen vorauszusetzen', () => {
    expect(elem('sichten', 'feld')?.element_type).toBe('dropdown');
    expect(elem('sichten', 'feld')?.data_source?.endpoint).toContain('/api/v1/notes/properties');
    expect(elem('sichten', 'wert')?.data_source?.endpoint).toContain(
      'key=${page.elements.feld.value|}'
    );
  });

  it('startet „Heute" mit dem, woran zuletzt gearbeitet wurde, und einem Wegweiser', () => {
    expect(elem('tag', 'zuletzt')?.data_source?.endpoint).toContain('sort=updated');
    // A query for "what is waiting for me": drafts and care findings from the gardener report.
    expect(elem('tag', 'auf_einen_blick')?.data_source?.rootPath).toBe('counts');
    expect(String(elem('tag', 'wegweiser')?.config?.['content'])).toContain(
      '/${app.APP_SLUG}/fragen'
    );
  });

  it('springt aus dem Wissensnetz in die Notiz', () => {
    expect(elem('graph', 'wissensgraph')?.config?.['itemUrl']).toBe(
      '/${app.APP_SLUG}/notizen?note_id=${row.id}'
    );
  });

  // --- Change proposals (Knowledge expansion M1, Core ADR-057) ----------------------------------

  it('zählt im Menü die offenen Vorschläge — eine eigene Seite neben dem Eingang', () => {
    const seite = page('vorschlaege') as unknown as { meta?: { navCount?: { element?: string } } };
    expect(
      elem('vorschlaege', seite.meta?.navCount?.element ?? '')?.data_source?.endpoint
    ).toContain('/api/v1/notes/proposals?collection=${app.COLLECTION}');
    expect(page('vorschlag').meta?.showInMenu).toBe(false);
  });

  it('vergleicht den heutigen Text mit dem, was Übernehmen schreibt — Felder, die Core liefert', () => {
    const vergleich = elem('vorschlag', 'vorschlag_vergleich')!;
    expect(vergleich.element_type).toBe('diff');
    const kern = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/knowledge/proposals.py', import.meta.url)
      ),
      'utf8'
    );
    for (const feld of [
      vergleich.config?.['beforeField'],
      vergleich.config?.['afterField'],
      elem('vorschlag', 'vorschlag_editor')?.config?.['valueField'],
      elem('vorschlag', 'vorschlag_damals')?.config?.['beforeField'],
      elem('vorschlag', 'vorschlag_damals')?.config?.['afterField'],
      'may_decide',
      'conflict',
      'stale',
      'document_id',
    ]) {
      expect(kern, `Core liefert ${String(feld)} nicht mehr`).toContain(`"${String(feld)}"`);
    }
  });

  it('lädt Vergleich und Karte nach, wenn der Bearbeiten-Dialog schließt', () => {
    // The editor cannot reload anything after saving; the sources do follow their parameters
    // (ADR 0135). Without `${params.bearbeiten…}` the comparison showed the old text after editing.
    expect(elem('vorschlag', 'bearbeiten_dialog')?.config?.['openIfParam']).toBe('bearbeiten');
    for (const ref of ['vorschlag_vergleich', 'vorschlag_karte'])
      expect(elem('vorschlag', ref)?.data_source?.endpoint, ref).toContain('${params.bearbeiten|}');
    expect(elem('vorschlag', 'vorschlag_editor')?.config?.['_saveActionName']).toBe(
      'vorschlag_bearbeiten'
    );
    // "Fertig" (Done) must clear the parameter — an address made only of parameters keeps the
    // others (ADR 0132), with `?proposal_id=…` alone the dialog stayed open.
    expect(
      (elem('vorschlag', 'bearbeiten_fertig')?.config?.['action'] as { url: string }).url
    ).toContain('&bearbeiten=');
  });

  it('bietet Entscheiden nur an, wo der Vorschlag offen ist und der Mensch entscheiden darf', () => {
    for (const ref of ['uebernehmen_knopf', 'bearbeiten_knopf', 'ablehnen_knopf']) {
      const regeln = elem('vorschlag', ref)?.config?.['visibility'] as {
        sourceRef: string;
        value: unknown;
      }[];
      expect(regeln, ref).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceRef: 'vorschlag_karte.status', value: 'open' }),
          expect.objectContaining({ sourceRef: 'vorschlag_karte.may_decide', value: true }),
        ])
      );
    }
    expect(
      (elem('vorschlag', 'uebernehmen_knopf')?.config?.['confirm'] as { title: string }).title
    ).toContain('${page.elements.vorschlag_karte.value.note_title}');
  });

  it('zeigt an der offenen Notiz, wer eine Änderung vorschlägt', () => {
    // The "Vorschläge" (Proposals) tab of the notebook asks Core for the proposals of exactly this note.
    expect(FASSADE).toContain(
      '/api/v1/notes/proposals?collection={collection}&document_id=${noteId}'
    );
  });

  it('legt die Antwort der Ernte ab, damit das Element Entwurf und Vorschlag unterscheidet', () => {
    type Aktion = { name: string; config: { nodes: Record<string, unknown>[] } };
    const ernte = (bundle.actions as unknown as Aktion[]).find((a) => a.name === 'notiz_ernten');
    expect(ernte?.config.nodes.find((n) => n['type'] === 'http_request')?.['resultKey']).toBe(
      'ernte'
    );
  });
});

describe('Pflegebericht: Dublette zusammenführen (ADR 0505, Core ADR-079)', () => {
  type Knoten = Record<string, unknown>;
  type Zeilenaktion = Record<string, unknown> & { label?: string; visibleIf?: unknown };

  function befunde(): Zeilenaktion[] {
    const suche = (o: unknown): Record<string, unknown> | undefined => {
      if (Array.isArray(o)) {
        for (const v of o) {
          const r = suche(v);
          if (r) return r;
        }
      } else if (o && typeof o === 'object') {
        const r = o as Record<string, unknown>;
        if (r['ref_name'] === 'befunde') return r;
        for (const v of Object.values(r)) {
          const t = suche(v);
          if (t) return t;
        }
      }
      return undefined;
    };
    const tabelle = suche(bundle.pages) as { config: { options: { rowActions: Zeilenaktion[] } } };
    return tabelle.config.options.rowActions;
  }

  it('die andere Notiz geht in dieser auf — Ziel und Quelle nicht vertauscht, nur bei Dubletten', () => {
    const zeile = befunde().find((a) => a['_actionName'] === 'befund_zusammenfuehren');
    expect(zeile?.['params']).toEqual({ target: '${row.note_id}', source: '${row.other_key}' });
    expect(zeile?.visibleIf).toEqual([{ field: 'kind', op: '==', value: 'duplicate' }]);
    // A rebuild with trash asks first — with its own text, not the general one.

    const frage = zeile?.['confirm'] as { title?: string; text?: string } | undefined;
    expect(frage?.title).toBeTruthy();
    expect(frage?.text).toContain('Papierkorb');

    const aktion = (
      bundle.actions as unknown as Array<{ name: string; config?: { nodes?: Knoten[] } }>
    ).find((a) => a.name === 'befund_zusammenfuehren');
    const schritt = (aktion?.config?.nodes ?? []).find((n) => n['type'] === 'http_request');
    expect(schritt?.['method']).toBe('POST');
    expect(schritt?.['url']).toBe('/api/v1/notes/${params.target}/merge');
    expect(schritt?.['bodyJson']).toEqual({ source_id: '${params.source}' });
    expect(schritt?.['_httpConnectorName'], 'Identität reist nur über den Connector').toBe(
      'core-notes'
    );
  });
});
