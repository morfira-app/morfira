import { readFileSync } from 'node:fs';
import { localizeDeep } from '@morfira/token-resolver';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { BESTANDTEIL_SEITEN_ORTE, ENTFALLENE_SEITEN, appBundleSchema } from '@morfira/zod-schemas';
import { expandFragments, type FragmentDef, type PageElement } from '../services/fragments.js';
import { buendelMitInternemHost } from '../services/werk-abgleich.js';

// GUARD for the deliverability of the Core console bundle (reconciliation at startup, ADR 0451).
//
// The bundle is round-trip reproducible against the DEV Core (`http://localhost:8000`). The reconciliation
// rewrites the Core host to the Compose-internal DNS name when creating and lifting (default
// `http://core-backend:8000`). This test secures the two assumptions of this rewrite whose breaking
// would mean that the shipped app does NOT reach Core:
//   (1) The bundle is a valid, importable app bundle (appBundleSchema).
//   (2) The rewrite catches EVERY Core reference — after it, no `localhost` is left.
// If someone introduces a Core URL in a deviating format (`https://…`, another port/host) or writes the
// prod host directly into the dev bundle, this test trips before the delivery does.

// The texts are `$i18n` nodes (Mehrsprachigkeit AP5c); these checks read the German one —
// `buendel-zweisprachig.test.ts` checks that the English is there.
const bundle = localizeDeep(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../../../bundles/core-console/core-console.json', import.meta.url)),
      'utf8'
    )
  ),
  'de'
) as Record<string, unknown>;

// The rewrite is the production function of the reconciliation (ADR 0451) — until then it was Python in the
// seed and a copy here; two copies could have drifted apart at the next new field.
const DEV = 'http://localhost:8000';
const rewriteHost = (x: unknown, coreUrl: string): unknown => buendelMitInternemHost(x, coreUrl);

describe('Core-Console-Bundle: auslieferbar', () => {
  it('ist ein gültiges, importierbares App-Bundle (appBundleSchema)', () => {
    const parsed = appBundleSchema.safeParse(bundle);
    expect(
      parsed.success,
      parsed.success ? '' : JSON.stringify(parsed.error?.issues?.slice(0, 4))
    ).toBe(true);
  });

  it('ist host-neutral als Dev-Bundle: enthält localhost:8000, aber nie den Prod-Host', () => {
    const raw = JSON.stringify(bundle);
    // Sanity: it IS the dev bundle (otherwise the rewrite would hit nothing).
    expect(raw).toContain(DEV);
    // The internal Compose host must NOT be checked in — otherwise the source diverges from the result of the reconciliation.
    expect(raw).not.toContain('core-backend');
  });

  it('der Host-Rewrite des Abgleichs erwischt jede Core-Referenz — kein localhost bleibt übrig', () => {
    const CORE_URL = 'http://core-backend:8000';
    const rewritten = rewriteHost(bundle, CORE_URL);
    expect(JSON.stringify(rewritten)).not.toContain('localhost');
  });

  /**
   * A dialog that a button opens (`openEvent`) but without content: the user clicks “Neues
   * Modell” (new model), and an empty window appears. Exactly that was in the shipped bundle —
   * `models_new_dlg` had `children: []`, while the matching `models_new_form` lay next to it
   * orphaned on the page; budgets/API keys/templates were wired correctly.
   *
   * The K1 browser coverage found it (2026-08-03), after it ran for real for the first time.
   * The schema check above cannot see that: `children: []` is structurally valid, just
   * pointless in substance. Hence here — an empty openable dialog is always a build error.
   */
  it('kein öffenbarer Dialog ist leer (Knopf ohne Formular)', () => {
    type El = { element_type?: string; ref_name?: string; config?: Record<string, unknown> };
    type Page = { slug?: string; elements?: El[] };
    const empty: string[] = [];
    for (const page of (bundle['pages'] as Page[] | undefined) ?? []) {
      for (const el of page.elements ?? []) {
        if (el.element_type !== 'dialog') continue;
        const cfg = el.config ?? {};
        const openable = typeof cfg['openEvent'] === 'string' || 'openIfParam' in cfg;
        const children = Array.isArray(cfg['children']) ? cfg['children'] : [];
        if (openable && children.length === 0) empty.push(`${page.slug}/${el.ref_name}`);
      }
    }
    expect(empty, 'öffenbare Dialoge ohne Inhalt').toEqual([]);
  });

  it('nach Rewrite zeigt der core-admin-Connector auf den internen Host (URL + SSRF-Allowlist)', () => {
    const CORE_URL = 'http://core-backend:8000';
    const rewritten = rewriteHost(bundle, CORE_URL) as {
      httpConnectors?: Array<{
        name: string;
        config: { baseUrl?: string; allowPrivateHosts?: string[] };
      }>;
    };
    const conn = (rewritten.httpConnectors ?? []).find((c) => c.name === 'core-admin');
    expect(conn, 'core-admin-Connector fehlt im Bundle').toBeTruthy();
    expect(conn?.config.baseUrl).toBe(CORE_URL);
    expect(conn?.config.allowPrivateHosts).toEqual(['core-backend']);
  });

  it('jeder Connector zeigt nach dem Rewrite nach innen — nicht nur der erste', () => {
    // Until 2026-08-11 only `core-admin` was checked here. The second connector (`core-notes`, the
    // Knowledge pages) pointed for months at a host unreachable from the container: the pages
    // reported “no entries” instead of an error, and nobody noticed. A check that
    // picks one of two accesses never finds exactly this case.
    const CORE_URL = 'http://core-backend:8000';
    const rewritten = rewriteHost(bundle, CORE_URL) as {
      httpConnectors?: Array<{
        name: string;
        config: { baseUrl?: string; allowPrivateHosts?: string[] };
      }>;
    };
    for (const c of rewritten.httpConnectors ?? []) {
      expect(c.config.baseUrl, `Connector "${c.name}"`).toBe(CORE_URL);
      expect(c.config.allowPrivateHosts, `Connector "${c.name}"`).toEqual(['core-backend']);
    }
    // Two connectors, one per **login** — not one per host: `core-admin` carries the
    // `X-Admin-Key` for the administration, `core-gateway` the bearer token for `/v1/…`. Core's
    // `_bootstrap_provider` lets the admin key win when both headers travel along; the
    // “Anbindung” (connection) page, however, asks for the permissions of the API key (#254). A third name
    // here is a bug, not growth: the Knowledge pages have lived in their own app since ADR 0157.
    expect((rewritten.httpConnectors ?? []).map((c) => c.name).sort()).toEqual([
      'core-admin',
      'core-gateway',
    ]);
  });

  it('jede Seite trägt einen Titel', () => {
    // Without a title the navigation shows the slug (`AppNav.tsx`: `meta.title ?? slug`). That went unnoticed in
    // the five-page Knowledge app; in a console with 31 entries “notizen”
    // stood in lowercase next to “Notizen” — two entries that seemed to be the same.
    type Seite = { slug: string; meta?: { title?: string } };
    const ohneTitel = ((bundle['pages'] as Seite[] | undefined) ?? [])
      .filter((p) => !p.meta?.title)
      .map((p) => p.slug);
    expect(ohneTitel, 'Seiten ohne meta.title').toEqual([]);
  });

  it('kein App-Menü mehr: keine Gruppe, kein Klappmodus (ADR 0452)', () => {
    // The pages are tabs of the entries in the “KI & Wissen” section; the app's menu, which read
    // `parentSlug` and `meta.collapseMode`, is no longer shown by the shell for the Core administration
    // (`/core-console/<page>` redirects). A leftover would look like an
    // outline that applies — `menue-struktur.mjs` removes both, this test pins it down.
    type Seite = { slug: string; parentSlug?: string | null; meta?: { collapseMode?: string } };
    const seiten = (bundle['pages'] as Seite[] | undefined) ?? [];
    expect(seiten.filter((p) => p.parentSlug).map((p) => p.slug)).toEqual([]);
    expect(seiten.filter((p) => p.meta?.collapseMode).map((p) => p.slug)).toEqual([]);
  });

  it('die Gliederung in beide Richtungen: jede Seite an genau einem Ort, jeder Ort eine Seite (ADR 0452, 0461)', () => {
    type Seite = { slug: string; sortOrder?: number };
    const seiten = (bundle['pages'] as Seite[] | undefined) ?? [];
    // The one outline: page → (entry, tab) — pure entries of the Core administration and
    // tabs in mixed entries (“Betrieb” (operations) …) together.
    const orte = BESTANDTEIL_SEITEN_ORTE.filter((o) => o.bestandteil === 'core-verwaltung');
    const reiter = orte.map((o) => o.seite);
    const slugs = seiten.map((p) => p.slug);
    // Every page of the bundle has exactly one place …
    for (const slug of slugs) {
      expect(
        reiter.filter((r) => r === slug),
        `Seite ${slug}`
      ).toHaveLength(1);
    }
    // … every place names a page that exists in the bundle …
    expect(reiter.filter((r) => !slugs.includes(r))).toEqual([]);
    // … and no tab appears twice in an entry.
    const adressen = orte.map((o) => `${o.eintrag}?tab=${o.reiter}`);
    expect(adressen.filter((a, i) => adressen.indexOf(a) !== i)).toEqual([]);
    // The order of the pages follows the outline (quick search sorts by it).
    const nachReihe = [...seiten].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    expect(nachReihe.map((p) => p.slug)).toEqual(reiter);
  });

  it('die Namen nach E6 — kein Reiter heißt wie ein Eintrag der Verwaltung, der etwas anderes meint (ADR 0452)', () => {
    type Seite = { slug: string; meta?: { title?: string } };
    const titel = new Map(
      ((bundle['pages'] as Seite[] | undefined) ?? []).map((p) => [p.slug, p.meta?.title])
    );
    expect(titel.get('monitoring')).toBe('Agenten-Läufe');
    expect(titel.get('skills')).toBe('Agenten-Skills');
    expect(titel.get('plugins')).toBe('Plugins');
    expect(titel.get('betrieb')).toBe('Zustand');
    // “Vorlagen” (templates) was also the name of the app templates under “Bausteine” (building blocks; E8 step 1, ADR 0459).
    expect(titel.get('prompts')).toBe('Prompt-Vorlagen');
    // “KI-Modelle” (AI models, ADR 0462): a setup is not a model (L1) — and next to the apps' connections
    // models and budgets say that they are Core's.
    expect(titel.get('setups')).toBe('Assistenten');
    expect(titel.get('models')).toBe('Modelle im Core');
    expect(titel.get('budgets')).toBe('Budgets im Core');
    // “Core Console” is dropped from the interface — also as the name of the app in “Apps verwalten” (manage apps).
    expect((bundle['application'] as { name: string }).name).toBe('KI-Verwaltung');
    for (const verboten of [
      'Monitoring',
      'Skills',
      'Bausteine',
      'Betrieb',
      'Vorlagen',
      'Core Console',
      'Setups',
    ]) {
      expect([...titel.values()], verboten).not.toContain(verboten);
    }
  });

  it('keine feste Adresse auf die eigene App — Zeilen-Aktionen sind Parameter-Adressen (ADR 0132, 0452)', () => {
    // The 13 row actions pointed to `/core-console/<page>?…` — the page's own. Under
    // `/admin-global/<entry>?tab=<page>` that would be a jump through the redirect that loses
    // the tab. A pure parameter address stays on the page and keeps `tab`.
    const text = JSON.stringify(bundle);
    expect(text).not.toMatch(/\/core-console\b/);
    const urls = [...text.matchAll(/"url":"(\?[^"]*)"/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThanOrEqual(13);
  });

  it('die Collections-Dialoge leeren die Schlüssel des anderen Dialogs (ADR 0452)', () => {
    // A parameter address keeps existing parameters. Without clearing, “Migrieren” (migrate) after
    // “Bearbeiten” (edit) opened both dialogs (`edit_id` would still be there), and `prefillFromParams` filled the
    // form with values of the previous row.
    type Seite = { slug: string; elements?: unknown[] };
    const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find(
      (p) => p.slug === 'collections'
    );
    const urls = [...JSON.stringify(seite).matchAll(/"url":"(\?[^"]*)"/g)].map(
      (m) => new URLSearchParams((m[1] ?? '').slice(1))
    );
    const bearbeiten = urls.find((u) => u.has('edit_id') && u.get('edit_id') !== '');
    const migrieren = urls.find((u) => u.has('migrate_id') && u.get('migrate_id') !== '');
    expect(bearbeiten?.get('migrate_id')).toBe('');
    expect(bearbeiten?.get('dry_run')).toBe('');
    expect(migrieren?.get('edit_id')).toBe('');
    expect(migrieren?.get('chunk_size')).toBe('');
    expect(migrieren?.get('chunk_overlap')).toBe('');
  });

  it('der Systemzustand kennt jeden Wert, den Core melden kann', () => {
    // The mapping was called `error`, but Core reports `down` (database not reachable) — an
    // outage appeared as a gray “Unbekannt” (unknown). The values are read from **Core's source**,
    // not copied: if a state is added there, it shows up here, not with the user.
    const service = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/db/monitoring_service.py', import.meta.url)
      ),
      'utf8'
    );
    const health = service.slice(service.indexOf('async def health('));
    const koerper = health.slice(0, health.indexOf('\nasync def', 1));
    const zustaende = [...koerper.matchAll(/status = "(\w+)"/g)].map((m) => m[1]!);
    expect(zustaende.length, 'Zustände in Cores health()').toBeGreaterThan(1);

    type Element = { ref_name?: string; config?: { mappings?: { value?: string }[] } };
    type Seite = { slug: string; elements?: Element[] };
    const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find(
      (p) => p.slug === 'dashboard'
    );
    const status = (seite?.elements ?? []).find((e) => e.ref_name === 'health_status');
    const gemappt = (status?.config?.mappings ?? []).map((m) => m.value);
    expect([...new Set(zustaende)].filter((z) => !gemappt.includes(z))).toEqual([]);
  });

  it('nennt in seinen Beispielen nur Schlüssel, die Core kennt', () => {
    // An example in the label gets copied — a wrong one leads further
    // astray than none, because it looks right. `Prompts — z. B. [{"role":"system",…}]`
    // used the OpenAI word; Core requires `type` (PromptIn) and otherwise answers
    // `422 body.prompts.0.type: Field required`. Found only when actually creating one.
    const modelle = (datei: string): Map<string, string[]> => {
      const quelle = readFileSync(
        fileURLToPath(
          new URL(`../../../../../morfira-core/backend/app/api/routes/${datei}.py`, import.meta.url)
        ),
        'utf8'
      );
      const out = new Map<string, string[]>();
      for (const m of quelle.matchAll(/class (\w+)\(BaseModel\):\n((?: {4}.*\n|\n)*)/g)) {
        out.set(
          m[1]!,
          [...m[2]!.matchAll(/^ {4}(\w+):/gm)].map((f) => f[1]!)
        );
      }
      return out;
    };
    const bekannt = new Map([...modelle('admin_setups'), ...modelle('admin_agents')]);
    // Which model stands behind which form field.
    const ZUORDNUNG: Record<string, string> = {
      prompts: 'PromptIn',
      collections: 'SetupCollectionIn',
      tools: 'SetupToolIn',
    };

    type Feld = { name?: string; label?: string };
    type Element = { ref_name?: string; config?: { fields?: Feld[] } };
    const falsch: string[] = [];
    for (const seite of (bundle['pages'] as { elements?: Element[] }[] | undefined) ?? []) {
      for (const e of seite.elements ?? []) {
        for (const f of e.config?.fields ?? []) {
          const modell = ZUORDNUNG[f.name ?? ''];
          const felder = modell ? bekannt.get(modell) : undefined;
          if (!felder || !f.label) continue;
          // Pull the first JSON object out of the label and check its keys.
          const beispiel = f.label.match(/\{[^{}]*\}/)?.[0];
          if (!beispiel) continue;
          let geparst: Record<string, unknown>;
          try {
            geparst = JSON.parse(beispiel) as Record<string, unknown>;
          } catch {
            falsch.push(`${e.ref_name}.${f.name}: Beispiel ist kein gültiges JSON`);
            continue;
          }
          for (const schluessel of Object.keys(geparst)) {
            if (!felder.includes(schluessel)) {
              falsch.push(`${e.ref_name}.${f.name}: „${schluessel}" kennt ${modell} nicht`);
            }
          }
        }
      }
    }
    expect(falsch, 'Beispiele, die Core so nicht annimmt').toEqual([]);
  });

  it('bietet beim Anlegen jedes Feld an, das Core entgegennimmt', () => {
    // A setup without a knowledge base is not a RAG setup, an agent without tools not an agent.
    // Until 2026-09-21 the form knew five of fifteen fields — the rest could not be set
    // through the console at all. The expectation comes from **Core's models**: whoever adds
    // a field there gets a red test here instead of a form that omits it.
    const modellFelder = (datei: string, klasse: string): string[] => {
      const quelle = readFileSync(
        fileURLToPath(
          new URL(`../../../../../morfira-core/backend/app/api/routes/${datei}.py`, import.meta.url)
        ),
        'utf8'
      );
      const ab = quelle.indexOf(`class ${klasse}(BaseModel):`);
      expect(ab, `${klasse} in ${datei}.py`).toBeGreaterThan(-1);
      const rest = quelle.slice(ab);
      const koerper = rest.slice(0, rest.indexOf('\nclass ', 1));
      return [...koerper.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]!);
    };

    type Feld = { name?: string };
    type Element = { ref_name?: string; config?: { fields?: Feld[] } };
    type Seite = { slug: string; elements?: Element[] };
    const formular = (slug: string, ref: string) => {
      const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find((p) => p.slug === slug);
      const el = (seite?.elements ?? []).find((e) => e.ref_name === ref);
      return (el?.config?.fields ?? []).map((f) => f.name);
    };

    // `active` has its own path (checkbox in the table, L1) and does not belong in the form.
    const ohneSchalter = (felder: string[]) => felder.filter((f) => f !== 'active');

    for (const [datei, klasse, slug, ref] of [
      ['admin_setups', 'SetupIn', 'setups', 'setups_form'],
      ['admin_agents', 'AgentIn', 'agents', 'agents_form'],
    ] as const) {
      const erwartet = ohneSchalter(modellFelder(datei, klasse));
      const angeboten = formular(slug, ref);
      expect(erwartet.length, `${klasse} hat Felder`).toBeGreaterThan(5);
      expect(
        erwartet.filter((f) => !angeboten.includes(f)),
        `${ref}: fehlende Felder`
      ).toEqual([]);
    }
  });

  /** Every `http_request` step of the bundle — from actions and from fragment actions. */
  const httpSchritte = (): { action: string; step: Record<string, unknown> }[] => {
    type Aktion = { name: string; config?: { nodes?: unknown[]; steps?: unknown[] } };
    const aus = (name: string, a: Aktion) =>
      ((a.config?.nodes ?? a.config?.steps ?? []) as Record<string, unknown>[])
        .filter((s) => s?.['type'] === 'http_request')
        .map((step) => ({ action: name, step }));
    const aktionen = (bundle['actions'] as Aktion[] | undefined) ?? [];
    const fragmente =
      (bundle['fragments'] as { name: string; config?: { actions?: Aktion[] } }[] | undefined) ??
      [];
    return [
      ...aktionen.flatMap((a) => aus(a.name, a)),
      ...fragmente.flatMap((f) => (f.config?.actions ?? []).flatMap((a) => aus(a.name, a))),
    ];
  };

  it('spricht Core ausschließlich über einen Connector an', () => {
    // A fixed address in the step bypasses three things that the connector brings along: the login
    // (it stood as `X-Admin-Key` in **88** steps), the per-connector SSRF list — without it
    // the instance needs the **global** `APPS_HTTP_STEP_ALLOW_PRIVATE` — and the passing on of the
    // call ID. Without the latter, the thread from Core ADR-021 breaks off at **every** change from
    // the console: Core's log has the request, but nothing connects it to the click.
    const fest: string[] = [];
    for (const { action, step } of httpSchritte()) {
      const url = String((step as { url?: unknown })['url'] ?? '');
      const conn = (step as { _httpConnectorName?: unknown })['_httpConnectorName'];
      if (/^https?:\/\//i.test(url) && !conn) fest.push(`${action}: ${url}`);
    }
    expect(fest, 'Schritte mit fester Adresse statt Connector').toEqual([]);
  });

  it('nimmt für das Gateway den Connector, der dessen Anmeldung trägt', () => {
    // Core's `_bootstrap_provider` checks the **admin** key first: if both headers travel along,
    // it wins. The “Anbindung” (connection) page, however, asks for the permissions of the **API** key — routed through
    // `core-admin` it would have reported the permissions of the wrong one (same finding as #254).
    // Hence two connectors: one per login, not one per host.
    const gateway = new Set(['pg_chat', 'Anbindung prüfen']);
    const falsch: string[] = [];
    for (const { action, step } of httpSchritte()) {
      const conn = String((step as { _httpConnectorName?: unknown })['_httpConnectorName'] ?? '');
      const url = String((step as { url?: unknown })['url'] ?? '');
      if (gateway.has(action) && conn !== 'core-gateway') {
        falsch.push(`${action} nutzt ${conn || '(keinen)'}, braucht core-gateway`);
      }
      if (!gateway.has(action) && url.startsWith('/v1/') && conn === 'core-admin') {
        falsch.push(`${action} spricht das Gateway über den Admin-Connector`);
      }
    }
    expect(falsch, 'Connector passt nicht zur Anmeldung der Gegenstelle').toEqual([]);
  });

  it('liest nur Felder, die Cores Antwort auch trägt', () => {
    // The counterpart to the test above: that one checks what the console **sends**, this one what it
    // **reads**. In FastAPI `response_model` is a filter — whatever is missing there it throws out of the
    // response, even if the service has long been delivering it. That is exactly how `default_value` and
    // `unit` vanished between a correct migration, a correct seed and a correct
    // interface: three green tests, three times the wrong side of the boundary.
    //
    // What is checked are the `…Field` references of the elements — they literally name a column of the
    // response. A typo in them is otherwise a silently empty column.
    const modellFelder = (datei: string, klasse: string): string[] => {
      const quelle = readFileSync(
        fileURLToPath(
          new URL(`../../../../../morfira-core/backend/app/api/routes/${datei}.py`, import.meta.url)
        ),
        'utf8'
      );
      const ab = quelle.indexOf(`class ${klasse}(BaseModel):`);
      expect(ab, `${klasse} in ${datei}.py`).toBeGreaterThan(-1);
      const rest = quelle.slice(ab);
      const koerper = rest.slice(0, rest.indexOf('\nclass ', 1));
      return [...koerper.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]!);
    };

    type Element = { ref_name?: string; config?: Record<string, unknown> };
    type Seite = { slug: string; elements?: Element[] };
    const element = (slug: string, ref: string) => {
      const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find((p) => p.slug === slug);
      return (seite?.elements ?? []).find((e) => e.ref_name === ref);
    };

    for (const [slug, ref, datei, klasse] of [
      ['settings', 'settings_grid', 'admin_settings', 'SettingOut'],
    ] as const) {
      const el = element(slug, ref);
      expect(el, `${slug}/${ref} im Bündel`).toBeTruthy();
      const traegt = modellFelder(datei, klasse);
      expect(traegt.length, `${klasse} hat Felder`).toBeGreaterThan(3);
      // Every value of a `…Field` key must name a column of the response.
      const gelesen = Object.entries(el!.config ?? {})
        .filter(([k, v]) => /Field$/.test(k) && typeof v === 'string' && v !== '')
        .map(([k, v]) => [k, v as string] as const);
      expect(gelesen.length, `${ref} verweist auf Spalten`).toBeGreaterThan(3);
      const fehlend = gelesen.filter(([, v]) => !traegt.includes(v));
      expect(fehlend, `${ref}: liest Spalten, die ${klasse} nicht ausliefert`).toEqual([]);
    }
  });

  it('spricht jeden Core-Router unter dem Präfix an, das er wirklich führt', () => {
    // Core's routers are NOT all mounted under `/api/v1`: the gateway carries `prefix="/v1"`, the
    // setup execution `prefix="/api/v1/x"`. A call with the wrong prefix ends in a 404 —
    // and only at runtime: the bundle looks right, the page renders, only the
    // response is missing. That is how the connection page showed “konnten nicht geladen” (could not be loaded).
    //
    // The prefixes come from Core's source. If a router moves there, it shows up here.
    const routerDatei = (name: string) =>
      readFileSync(
        fileURLToPath(
          new URL(`../../../../../morfira-core/backend/app/api/routes/${name}.py`, import.meta.url)
        ),
        'utf8'
      );
    const praefixVon = (name: string) => {
      const treffer = routerDatei(name).match(/APIRouter\(\s*\n?\s*prefix="([^"]+)"/);
      expect(treffer?.[1], `prefix in ${name}.py`).toBeTruthy();
      return treffer![1]!;
    };

    // Characteristic path pieces per router — they occur in the bundle and may only stand
    // under the real prefix.
    const faelle: [string, string][] = [
      ['openai_gateway', 'morfira/setup-status'],
      ['openai_gateway', 'chat/completions'],
      ['dynamic', ''], // the prefix itself carries the characteristic `/x`
    ];
    const text = JSON.stringify(bundle);
    const falsch: string[] = [];
    for (const [datei, pfad] of faelle) {
      const praefix = praefixVon(datei);
      const voll = pfad ? `${praefix}/${pfad}` : praefix;
      // Every place in the bundle that names this path must name it with the real prefix.
      const kennung = pfad || '/x/';
      for (const m of text.matchAll(
        new RegExp(`(/[a-z0-9/]*)${kennung.replace(/\//g, '\\/')}`, 'g')
      )) {
        if (!m[0].startsWith(voll) && !voll.startsWith(m[0])) falsch.push(`${m[0]} statt ${voll}`);
      }
    }
    expect([...new Set(falsch)], 'Core-Pfade mit falschem Präfix').toEqual([]);
  });

  it('die Eval-Auswahl kennt jeden Bewerter, den Core registriert', () => {
    // Core knows four evaluators but delivers them through **no** endpoint
    // (`evaluator_names()` exists and is called nowhere). The console therefore has to
    // keep the names — and a kept list goes stale silently. It therefore comes from Core's
    // source: whoever adds `register_evaluator` there gets a red test here instead of
    // a select field in which the new evaluator is missing.
    const evaluators = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/eval/evaluators.py', import.meta.url)
      ),
      'utf8'
    );
    const namen = [...evaluators.matchAll(/register_evaluator\("(\w+)"/g)].map((m) => m[1]!);
    expect(namen.length, 'in Core registrierte Bewerter').toBeGreaterThan(1);

    type Feld = { name?: string; options?: unknown };
    type Element = { ref_name?: string; config?: { fields?: Feld[] } };
    type Seite = { slug: string; elements?: Element[] };
    const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find(
      (p) => p.slug === 'eval-runs'
    );
    for (const ref of ['run_form', 'opt_form']) {
      const formular = (seite?.elements ?? []).find((e) => e.ref_name === ref);
      const feld = (formular?.config?.fields ?? []).find((f) => f.name === 'evaluator');
      const angeboten = Array.isArray(feld?.options) ? (feld!.options as string[]) : [];
      expect(
        namen.filter((n) => !angeboten.includes(n)),
        `${ref}: fehlende Bewerter`
      ).toEqual([]);
    }
  });

  it('die Budget-Ampel kennt jeden Zustand, den Core vergeben kann', () => {
    // The same trap as with the system health: a copied list goes stale silently, and an
    // exhausted budget would appear gray instead of red. The states therefore come from **Core's
    // source**. `list_budgets` enriches every row with `state` (app/autonomy/budgets.py) —
    // until 2026-09-21 the console showed none of that, only the limits.
    const budgets = readFileSync(
      fileURLToPath(
        new URL('../../../../../morfira-core/backend/app/autonomy/budgets.py', import.meta.url)
      ),
      'utf8'
    );
    const zustaende = [...budgets.matchAll(/^\s+state = "(\w+)"/gm)].map((m) => m[1]!);
    expect(zustaende.length, 'Zustände in Cores Budget-Bewertung').toBeGreaterThan(1);

    type Spalte = { field?: string; formatter?: { params?: { colors?: Record<string, string> } } };
    type Element = { ref_name?: string; config?: { columns?: Spalte[] } };
    type Seite = { slug: string; elements?: Element[] };
    const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find(
      (p) => p.slug === 'budgets'
    );
    const tabelle = (seite?.elements ?? []).find((e) => e.ref_name === 'budgets_table');
    const ampel = (tabelle?.config?.columns ?? []).find((c) => c.field === 'state');
    const gefaerbt = Object.keys(ampel?.formatter?.params?.colors ?? {});
    expect([...new Set(zustaende)].filter((z) => !gefaerbt.includes(z))).toEqual([]);
  });

  it('die Budget-Tabelle zeigt die Auslastung, nicht nur die Grenze', () => {
    // A limit without a gauge is no information: Core delivers used_cost/used_tokens/ratio/state in
    // the same response (admin_budgets.list_budgets), the console showed only limit_*.
    type Element = { ref_name?: string; config?: { columns?: { field?: string }[] } };
    type Seite = { slug: string; elements?: Element[] };
    const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find(
      (p) => p.slug === 'budgets'
    );
    const tabelle = (seite?.elements ?? []).find((e) => e.ref_name === 'budgets_table');
    const felder = (tabelle?.config?.columns ?? []).map((c) => c.field);
    for (const pflicht of ['used_cost', 'used_tokens', 'ratio', 'state']) {
      expect(felder, `Budget-Spalte ${pflicht}`).toContain(pflicht);
    }
  });

  it('die Gedächtnis-Tabelle zeigt den Urheber und kann gezielt vergessen', () => {
    // Since Core ADR-024 a memory entry belongs to a human. Without the column the
    // administration would see one pot where there is one per person — and in doubt delete the wrong one. The
    // column hangs on the `owner` field of the Core response: if it disappears there, it stays empty.
    type Spalte = { field?: string };
    type Zeilenaktion = { _actionName?: string; params?: Record<string, string> };
    type Element = {
      ref_name?: string;
      config?: { columns?: Spalte[]; options?: { rowActions?: Zeilenaktion[] } };
    };
    type Seite = { slug: string; elements?: Element[] };
    const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find((p) => p.slug === 'agents');
    const tabelle = (seite?.elements ?? []).find((e) => e.ref_name === 'ag_mem');
    expect(tabelle, 'Gedächtnis-Tabelle ag_mem').toBeDefined();
    expect((tabelle?.config?.columns ?? []).map((c) => c.field)).toContain('owner');

    const vergessen = (tabelle?.config?.options?.rowActions ?? []).find(
      (a) => a._actionName === 'agent_memory_forget'
    );
    expect(vergessen, 'Zeilenaktion agent_memory_forget').toBeDefined();
    expect(vergessen?.params?.['owner']).toBe('${row.owner}');

    // And the action exists too: a row action on a name the bundle does not know
    // only shows up on clicking.
    type Aktion = { name: string };
    const namen = ((bundle['actions'] as Aktion[] | undefined) ?? []).map((a) => a.name);
    expect(namen).toContain('agent_memory_forget');
  });

  it('der E2E-Smoke prüft Überschriften, die es wirklich gibt', () => {
    // The smoke test (`validation/playwright/specs/core-console-smoke.spec.ts`) runs only **weekly**
    // — a drift there shows up late. That is exactly what happened: after the description expansion
    // it looked for “Vektor-Collections”, “Daten-Quellen”, “Notizen”, “Retrieval-Test”, “Plugins”
    // and the column “Kategorie” of a table that H7 removed — six expectations on
    // texts that no longer existed. Since then it checks `main h1` against the page title; this
    // guard pins the copied titles at the source, in the fast gate.
    const spec = readFileSync(
      fileURLToPath(
        new URL(
          '../../../../../validation/playwright/specs/core-console-smoke.spec.ts',
          import.meta.url
        )
      ),
      'utf8'
    );
    type Seite = { slug: string; meta?: { title?: string } };
    const titel = new Map(
      ((bundle['pages'] as Seite[] | undefined) ?? []).map((p) => [p.slug, p.meta?.title ?? ''])
    );

    // The pairs `['<slug>', '<title>']` from the two render checks of the smoke test …
    const paare: (readonly [string, string])[] = [
      ...spec.matchAll(/\[\s*'([a-z0-9-]+)',\s*'([^']+)'\s*\]/g),
    ].map((m) => [m[1]!, m[2]!] as const);
    expect(paare.length, 'Slug/Titel-Paare im Smoke gefunden').toBeGreaterThan(8);
    // … and from the single tests that check the active tab after `gotoConsole(page, '<slug>')`.
    // Until 2026-12 two of them looked for a word on the page (“Budgets”, “Live-Vorschau”), and the
    // weekly run was red without this guard seeing it.
    const reiter = [
      ...spec.matchAll(
        /gotoConsole\(page, '([a-z0-9-]+)'\);[\s\S]{0,1000}?aktiverReiter\(page\)\)\.toHaveText\('([^']+)'/g
      ),
    ].map((m) => [m[1]!, m[2]!] as const);
    expect(reiter.length, 'Reiter-Prüfungen der Einzeltests gefunden').toBeGreaterThanOrEqual(3);
    paare.push(...reiter);

    const falsch = paare
      .filter(([slug]) => titel.has(slug))
      .filter(([slug, erwartet]) => titel.get(slug) !== erwartet)
      .map(
        ([slug, erwartet]) =>
          `${slug}: Smoke erwartet "${erwartet}", Bündel sagt "${titel.get(slug)}"`
      );
    expect(falsch, 'Smoke-Erwartungen gegen die Seitentitel des Bündels').toEqual([]);

    // And no slug that does not exist — otherwise the smoke test checks a page into the void.
    const unbekannt = paare.map(([s]) => s).filter((s) => !titel.has(s));
    expect(unbekannt, 'Slugs im Smoke, die das Bündel nicht führt').toEqual([]);
  });

  it('der E2E-Lauf meldet sich auf Deutsch an, unabhängig von der Sprache des Rechners', () => {
    // The titles above are German. The app takes the language first from `localStorage`, and there
    // the login in `global-setup.ts` stores it — with the language of its browser. Without a fixed
    // language the run was green on a German machine and red on the GitHub runner (en-US)
    // (“AI models” instead of “KI-Modelle”, 2026-12-07). Hence: `locale` is set in the configuration,
    // and the setup takes it from there.
    const lies = (datei: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../../../../validation/playwright/${datei}`, import.meta.url)),
        'utf8'
      );
    expect(lies('playwright.config.ts')).toMatch(/^\s+locale: 'de-DE',$/m);
    const setup = lies('global-setup.ts');
    expect(setup).toMatch(/const locale = config\.projects\[0\]\?\.use\?\.locale/);
    expect(setup).toMatch(/newPage\(\{[^}]*\blocale\b[^}]*\}\)/);
  });
});

describe('Ein write-only-Geheimnis reist nur, wenn es eingetragen ist (ADR 0553)', () => {
  // A form does not send an empty `password` field (“leer lassen = unverändert”, leave empty = unchanged). If
  // the parameter stands in the request body as an ordinary leaf, the placeholder stays and travels
  // as text to the target: at the acceptance on 2026-11-29 `${params.api_key}` stood as the key of a
  // model in Core. Hence: every `password` field reaches the body only via `$ifSet`.
  type Knoten = { type?: string; bodyJson?: unknown; url?: string };
  type Aktion = { name: string; config?: { nodes?: Knoten[] } };
  type Feld = { name: string; type?: string };
  type Element = {
    ref_name?: string;
    element_type?: string;
    config?: { fields?: Feld[]; _submitActionName?: string };
  };
  const aktionen = bundle['actions'] as Aktion[];
  const seiten = bundle['pages'] as { slug: string; elements: Element[] }[];

  /** Every place in the body that names `${params.<name>}` — with the information whether it is inside `$ifSet`. */
  const fundstellen = (wert: unknown, name: string, inIfSet = false): boolean[] => {
    if (typeof wert === 'string') return wert.includes(`\${params.${name}`) ? [inIfSet] : [];
    if (Array.isArray(wert)) return wert.flatMap((w) => fundstellen(w, name, inIfSet));
    if (wert !== null && typeof wert === 'object') {
      const eintraege = Object.entries(wert);
      const sonderform = eintraege.length === 1 && eintraege[0]![0] === '$ifSet';
      return eintraege.flatMap(([, w]) => fundstellen(w, name, inIfSet || sonderform));
    }
    return [];
  };

  const formulareMitGeheimnis = seiten.flatMap((seite) =>
    seite.elements
      .filter((e) => e.element_type === 'record-form' && e.config?._submitActionName)
      .flatMap((e) =>
        (e.config?.fields ?? [])
          .filter((f) => f.type === 'password')
          .map((f) => ({
            seite: seite.slug,
            formular: e.ref_name!,
            feld: f.name,
            aktion: e.config!._submitActionName!,
          }))
      )
  );

  it('kennt die Fälle überhaupt', () => {
    expect(formulareMitGeheimnis.map((f) => `${f.formular}.${f.feld}`).sort()).toEqual([
      'models_edit_form.api_key',
      'models_new_form.api_key',
    ]);
  });

  it.each(formulareMitGeheimnis)(
    '$formular: `$feld` steht im Körper von „$aktion“ nur in der Sonderform',
    ({ feld, aktion }) => {
      const a = aktionen.find((x) => x.name === aktion);
      expect(a, `Aktion ${aktion}`).toBeDefined();
      const stellen = (a!.config?.nodes ?? []).flatMap((n) => fundstellen(n.bodyJson, feld));
      // It must be named — otherwise the value could not be set at all …
      expect(stellen.length, `${aktion} nennt params.${feld}`).toBeGreaterThan(0);
      // … and never as an ordinary leaf.
      expect(stellen.every(Boolean), `${aktion}: params.${feld} außerhalb von $ifSet`).toBe(true);
    }
  );

  it('der Schlüssel eines Modells lässt sich auch nachträglich eintragen', () => {
    // Until 2026-11-29 only “Neues Modell” (new model) had the field: a key could be neither added later
    // nor replaced without deleting the model — and with it the assignment of every agent.
    const modelle = seiten.find((s) => s.slug === 'models')!;
    const bearbeiten = modelle.elements.find((e) => e.ref_name === 'models_edit_form')!;
    expect(bearbeiten.config!.fields!.map((f) => f.name)).toContain('api_key');
  });
});

describe('Optionale Fragment-Teile schalten wirklich', () => {
  // `crud_resource` serves five pages. The test button applies only to those whose remote side has a
  // `/test` endpoint — carried by two mechanisms that a look at the configuration does NOT
  // distinguish: `when` on the element (removes it along with its layout slot, `fragments.ts:224`) and
  // `_when` in the config (filters the array entry, `fragments.ts:115`). Whoever confuses them
  // gets an empty result field on four pages or a row action that runs into a 404 —
  // both only show up in the browser. Hence the **real** expansion is run here.
  const frag = (
    (bundle['fragments'] as { name: string; config: unknown }[] | undefined) ?? []
  ).find((f) => f.name === 'crud_resource');

  const expandiere = (params: Record<string, unknown>) => {
    const seite: PageElement[] = [
      {
        id: 1,
        element_type: 'fragment',
        ref_name: 'cc',
        config: { fragmentName: 'crud_resource', params },
        data_source: null,
      },
    ];
    return expandFragments(
      seite,
      [{ elementId: 1, x: 0, y: 0, w: 12, h: 1 }],
      new Map([['crud_resource', frag!.config as FragmentDef]])
    );
  };

  const rowActionLabels = (elemente: PageElement[]) => {
    const liste = elemente.find((e) => e.ref_name === 'cc__list');
    const opts = (liste?.config as { options?: { rowActions?: { label?: string }[] } })?.options;
    return (opts?.rowActions ?? []).map((a) => a.label);
  };

  it('kennt das Fragment überhaupt', () => {
    expect(frag, 'crud_resource im Bündel').toBeDefined();
  });

  it('ohne testable: kein Ergebnisfeld, kein Layout-Platz, keine Zeilen-Aktion', () => {
    const { elements, layoutItems } = expandiere({
      resource: 'rules',
      title: 'Regeln',
      fields: [],
    });
    const ergebnis = elements.find((e) => e.ref_name === 'cc__test_result');
    expect(
      ergebnis,
      'Ergebnisfeld darf auf nicht-testbaren Seiten nicht entstehen'
    ).toBeUndefined();
    // An element that drops out must not occupy a slot either — otherwise a gap yawns.
    const ids = new Set(elements.map((e) => e.id));
    expect(
      layoutItems.filter((it) => !ids.has(it.elementId)),
      'Layout-Platz ohne Element'
    ).toEqual([]);
    expect(rowActionLabels(elements)).not.toContain('Testen');
  });

  it('mit testable: Ergebnisfeld mit Platz und Zeilen-Aktion auf dieses Feld', () => {
    const { elements, layoutItems } = expandiere({
      resource: 'channels',
      title: 'Kanäle',
      fields: [],
      testable: 'true',
    });
    const ergebnis = elements.find((e) => e.ref_name === 'cc__test_result');
    expect(ergebnis, 'Ergebnisfeld fehlt').toBeDefined();
    expect(
      layoutItems.some((it) => it.elementId === ergebnis!.id),
      'Ergebnisfeld ohne Platz'
    ).toBe(true);

    expect(rowActionLabels(elements)).toContain('Testen');
    const liste = elements.find((e) => e.ref_name === 'cc__list');
    const testen = (
      liste!.config as { options: { rowActions: Record<string, unknown>[] } }
    ).options.rowActions.find((a) => a['label'] === 'Testen')!;
    // The reference must hit the namespaced ref, otherwise the result is displayed nowhere.
    expect(testen['resultMappings']).toEqual({ resp: 'cc__test_result' });
    expect(testen['params']).toMatchObject({ resource: 'channels' });
    // `_when` is a fragment directive and must not reach the page.
    expect(testen).not.toHaveProperty('_when');
  });

  it('die Test-Aktion bricht nicht am Ergebnis ab', () => {
    // A failed test answers with **200** and `{ok:false,error}`. With `expectOk`
    // the step would fail and throw away exactly the reason the button exists for —
    // the user would see only “Aktion fehlgeschlagen” (action failed).
    const aktionen =
      (
        frag!.config as {
          actions?: { name: string; config?: { nodes?: Record<string, unknown>[] } }[];
        }
      ).actions ?? [];
    const test = aktionen.find((a) => a.name === 'test');
    expect(test, "Fragment-Aktion 'test'").toBeDefined();
    const schritt = (test!.config?.nodes ?? []).find((n) => n['type'] === 'http_request')!;
    expect(schritt['expectOk'], 'expectOk würde den Grund verwerfen').toBeUndefined();
    expect(schritt['resultKey'], 'ohne resultKey kommt nichts an').toBe('resp');
  });

  it('auch die eigene Modell-Seite wirft den Grund nicht weg', () => {
    const aktion = (
      (bundle['actions'] as { name: string; config?: { nodes?: Record<string, unknown>[] } }[]) ??
      []
    ).find((a) => a.name === 'Modell testen');
    expect(aktion, "Aktion 'Modell testen'").toBeDefined();
    const schritt = (aktion!.config?.nodes ?? []).find((n) => n['type'] === 'http_request')!;
    expect(schritt['expectOk']).toBeUndefined();
    expect(schritt['resultKey']).toBe('resp');
  });
});

describe('Die Betriebs-Seite liest, was Core wirklich liefert', () => {
  // The page reads via `columns[].field` and `fields[].column` — not via the `…Field`
  // keys that the guard above checks. A typo in them is a **silently empty column**:
  // the page renders, the row is there, the cell stays white. Nobody notices.
  //
  // The operations endpoints return `dict[str, Any]`, so there is no `response_model` to
  // compare against. The check therefore runs against the source that produces the keys: if a
  // field name that is read appears nowhere there, it is misspelled.
  const coreQuelle = (datei: string) =>
    readFileSync(
      fileURLToPath(new URL(`../../../../../morfira-core/backend/app/${datei}`, import.meta.url)),
      'utf8'
    );

  type Element = {
    ref_name?: string;
    element_type?: string;
    config?: Record<string, unknown>;
    data_source?: Record<string, unknown> | null;
  };
  type Seite = { slug: string; elements?: Element[] };
  const seite = ((bundle['pages'] as Seite[] | undefined) ?? []).find((p) => p.slug === 'betrieb');
  const el = (ref: string) => (seite?.elements ?? []).find((e) => e.ref_name === ref);

  /** Field names that an element reads from the response (table: `field`, card: `column`). */
  const gelesen = (ref: string): string[] => {
    const cfg = el(ref)?.config ?? {};
    const spalten = (cfg['columns'] as { field?: string }[] | undefined) ?? [];
    const felder = (cfg['fields'] as { column?: string }[] | undefined) ?? [];
    return [...spalten.map((c) => c.field), ...felder.map((f) => f.column)].filter(
      (v): v is string => typeof v === 'string' && v !== ''
    );
  };

  it('kennt die Seite überhaupt', () => {
    expect(seite, "Seite 'betrieb' im Bündel").toBeTruthy();
    expect(seite!.elements?.length, 'Elemente').toBeGreaterThan(5);
  });

  it.each([
    ['bet_checks', 'maintenance/ops.py'],
    ['bet_cleanup_runs', 'maintenance/cleanup.py'],
    ['bet_cleanup_coverage', 'maintenance/cleanup.py'],
  ])('%s liest nur Felder, die %s erzeugt', (ref, datei) => {
    const quelle = coreQuelle(datei);
    const felder = gelesen(ref);
    expect(felder.length, `${ref} liest Spalten`).toBeGreaterThan(1);
    const fehlend = felder.filter((f) => !quelle.includes(f));
    expect(fehlend, `${ref}: Feldnamen, die ${datei} nirgends erzeugt`).toEqual([]);
  });

  it('zeigt keine zweite Update-Prüfung — die eine ist `softwareVersion` im Betriebs-Check (ADR 0464)', () => {
    // The card read only Core's release feed: it did not know the server's message and, with a
    // version from a Git state, could never report “Update verfügbar” (update available) — two answers to one question, and the
    // weaker one was in the bundle. Core's endpoint stays (no API break), the bundle does not call it.
    const alleElemente = ((bundle['pages'] as Seite[] | undefined) ?? []).flatMap(
      (p) => p.elements ?? []
    );
    const update = alleElemente.filter((e) =>
      String((e.data_source as { endpoint?: string } | null | undefined)?.endpoint ?? '').includes(
        'update-check'
      )
    );
    expect(update.map((e) => e.ref_name)).toEqual([]);
    expect(el('bet_version')).toBeUndefined();
    expect(el('bet_checks')).toBeTruthy();
    expect(el('bet_cleanup_btn')).toBeTruthy();
  });

  it('spricht die Betriebs-Routen unter dem Präfix an, unter dem Core sie führt', () => {
    // Core's routers are not all mounted under `/api/v1` (the gateway carries `/v1`). `admin_operations`
    // is mounted under the admin prefix — a call with the wrong prefix ends in a 404, and only
    // at runtime: the bundle looks right, the page renders, the response is missing.
    const router = readFileSync(
      fileURLToPath(
        new URL(
          '../../../../../morfira-core/backend/app/api/routes/admin_operations.py',
          import.meta.url
        )
      ),
      'utf8'
    );
    const pfade = [...router.matchAll(/@router\.(get|post)\("([^"]*)"\)/g)].map(
      (m) => `/api/v1/admin/operations${m[2]}`
    );
    expect(pfade.length, 'Routen in admin_operations.py').toBeGreaterThan(3);

    const benutzt = new Set<string>();
    for (const e of seite?.elements ?? []) {
      const url = (e.data_source as { endpoint?: string } | undefined)?.endpoint;
      if (typeof url === 'string' && url.includes('/operations')) benutzt.add(url);
    }
    const aktionen =
      (bundle['actions'] as { name: string; config?: { nodes?: Record<string, unknown>[] } }[]) ??
      [];
    for (const a of aktionen) {
      for (const n of a.config?.nodes ?? []) {
        const url = String(n['url'] ?? '');
        if (url.includes('/operations')) benutzt.add(url);
      }
    }
    expect(benutzt.size, 'Betriebs-Aufrufe im Bündel').toBeGreaterThan(2);

    const unbekannt = [...benutzt].filter((u) => !pfade.includes(u));
    expect(unbekannt, 'Adressen, die admin_operations.py nicht führt').toEqual([]);
  });

  it('färbt jeden Ausgang, den eine Prüfung haben kann — und `skipped` nicht grün', () => {
    // `skipped` means “could not be checked”. Green would be a claim about something that
    // did not happen — exactly the promise that K1 was meant to abolish.
    const quelle = coreQuelle('maintenance/ops.py');
    const erlaubt = [...quelle.matchAll(/Status = Literal\[([^\]]+)\]/g)][0]?.[1] ?? '';
    const zustaende = [...erlaubt.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
    expect(zustaende.sort(), 'Status-Werte aus ops.py').toEqual(['fail', 'ok', 'skipped', 'warn']);

    const regeln =
      (
        el('bet_checks')?.config?.['options'] as {
          rowFormat?: { value?: string; style?: string }[];
        }
      )?.rowFormat ?? [];
    const gefaerbt = new Map(regeln.map((r) => [r.value, r.style]));
    for (const z of zustaende) {
      expect(gefaerbt.has(z), `kein Zeilenstil für '${z}'`).toBe(true);
    }
    expect(gefaerbt.get('skipped')).toBe('gray');
    expect(gefaerbt.get('fail')).toBe('red');
  });
});

describe('Ein Ergebnisfeld zeigt das Ergebnis wirklich an', () => {
  // Two findings from the browser, both **silent**: the field was there and stayed empty.
  //
  // 1) A `json` element shows an action result only with `valueRef` — without it, it renders
  //    its own (here empty) data source as `[]`. It does not know `title`/`emptyText` at all;
  //    both were invented instead of looked up.
  // 2) Whoever sends a result via `resultMappings` needs an element on the other side
  //    that reads exactly this ref. If the two point apart, nothing happens.
  type El = { ref_name?: string; element_type?: string; config?: Record<string, unknown> };

  const alleElemente = (): { seite: string; el: El }[] => {
    const raus: { seite: string; el: El }[] = [];
    for (const p of (bundle['pages'] as { slug: string; elements?: El[] }[] | undefined) ?? []) {
      for (const el of p.elements ?? []) raus.push({ seite: p.slug, el });
    }
    for (const f of (bundle['fragments'] as
      | { name: string; config?: { elements?: El[] } }[]
      | undefined) ?? []) {
      for (const el of f.config?.elements ?? []) raus.push({ seite: `fragment:${f.name}`, el });
    }
    return raus;
  };

  /** All `resultMappings` of the bundle as (source, target ref). */
  const mappings = (): { herkunft: string; ziel: string }[] => {
    const raus: { herkunft: string; ziel: string }[] = [];
    const lauf = (wert: unknown, herkunft: string) => {
      if (Array.isArray(wert)) return wert.forEach((v) => lauf(v, herkunft));
      if (!wert || typeof wert !== 'object') return;
      for (const [k, v] of Object.entries(wert as Record<string, unknown>)) {
        if (k === 'resultMappings' && v && typeof v === 'object') {
          for (const ziel of Object.values(v as Record<string, unknown>)) {
            if (typeof ziel === 'string') raus.push({ herkunft, ziel });
          }
        } else lauf(v, herkunft);
      }
    };
    for (const { seite, el } of alleElemente()) lauf(el.config, `${seite}/${el.ref_name}`);
    return raus;
  };

  it('jedes resultMappings trifft ein Element, das es auch liest', () => {
    const treffer = mappings();
    expect(treffer.length, 'resultMappings im Bündel').toBeGreaterThan(0);

    // An element reads a foreign value via different keys — `json` via `valueRef`,
    // `diff` via `beforeRef`/`afterRef`. Whoever knows only one takes the others for dead.
    const LESE_SCHLUESSEL = ['valueRef', 'beforeRef', 'afterRef', 'linkTitlesRef'];
    const leser = new Set<string>();
    for (const { el } of alleElemente()) {
      for (const k of LESE_SCHLUESSEL) {
        const v = el.config?.[k];
        if (typeof v === 'string' && v) leser.add(v);
      }
    }
    const tot = treffer.filter(({ ziel }) => !leser.has(ziel));
    expect(tot, 'resultMappings auf ein Element, das den Wert nicht liest').toEqual([]);
  });

  it('ein json-Element für Aktionsergebnisse trägt valueRef und keine erfundenen Felder', () => {
    // `JsonConfig` knows exactly these five keys — everything else is silently ignored.
    const erlaubt = new Set(['source', 'collapsed', 'valueRef', 'valuePath']);
    const ziele = new Set(mappings().map((m) => m.ziel));
    const falsch: string[] = [];
    for (const { seite, el } of alleElemente()) {
      if (el.element_type !== 'json' || !el.ref_name || !ziele.has(el.ref_name)) continue;
      expect(el.config?.['valueRef'], `${seite}/${el.ref_name} ohne valueRef`).toBeDefined();
      for (const k of Object.keys(el.config ?? {})) {
        if (!erlaubt.has(k)) falsch.push(`${seite}/${el.ref_name}.${k}`);
      }
    }
    expect(falsch, 'Felder, die JsonElement nicht liest').toEqual([]);
  });
});

/**
 * ADR 0460: the help of the notification pages promised what Core does not do — rules “connect
 * event with channel and recipient”, contacts “bundle address and channel”, placeholder “e.g.
 * email” (the plugin is called `smtp`; created that way the channel stayed silent). What is read is
 * **Core's source**: if an event or a notifier is added there, it shows up here.
 */
describe('Die Benachrichtigungs-Seiten sagen, was Core tut', () => {
  const coreQuelle = (pfad: string): string =>
    readFileSync(
      fileURLToPath(new URL(`../../../../../morfira-core/backend/app/${pfad}`, import.meta.url)),
      'utf8'
    );
  type Feld = { name: string; placeholder?: string; helpText?: string };
  type Element = { config?: { params?: { fields?: Feld[] } } };
  type Seite = { slug: string; meta?: { help?: string }; elements?: Element[] };
  const seite = (slug: string): Seite =>
    ((bundle['pages'] as Seite[] | undefined) ?? []).find((p) => p.slug === slug)!;
  const feld = (slug: string, name: string): Feld | undefined =>
    seite(slug)
      .elements?.flatMap((e) => e.config?.params?.fields ?? [])
      .find((f) => f.name === name);

  // Notifier plugins that Core brings along (seeds), and the events that it sends.
  const notifier = [
    ...coreQuelle('db/seed_data.py').matchAll(
      /name="([\w-]+)",\s*version="[^"]*",\s*type="notifier"/g
    ),
  ].map((m) => m[1]!);
  const ereignisse = [...coreQuelle('autonomy/events.py').matchAll(/^EVENT_\w+ = "([\w.]+)"/gm)]
    .map((m) => m[1]!)
    .filter((e) => e !== 'test');

  it('liest Cores Quelltext überhaupt', () => {
    expect(notifier.sort()).toEqual(['smtp', 'webhook']);
    expect(ereignisse.length).toBeGreaterThan(5);
  });

  it('der Kanal schlägt nur Plugins vor, die es gibt', () => {
    const vorschlag = feld('channels', 'plugin')?.placeholder ?? '';
    const genannt = vorschlag.split(/\s+oder\s+|,\s*/).map((w) => w.replace(/^z\. B\. /, ''));
    expect(genannt.length).toBeGreaterThan(0);
    expect(genannt.filter((w) => !notifier.includes(w))).toEqual([]);
  });

  it('die Regeln nennen genau die Ereignisse, die Core sendet, und keinen Kanal als Ziel', () => {
    const hilfe = seite('event-rules').meta?.help ?? '';
    const genannt = [...hilfe.matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map((m) => m[1]!);
    expect([...new Set(genannt)].sort()).toEqual([...new Set(ereignisse)].sort());
    const beispiel = (feld('event-rules', 'event')?.placeholder ?? '').replace(/^z\. B\. /, '');
    expect(ereignisse).toContain(beispiel);
    expect(hilfe).toContain('keinen Kanal');
  });

  it('die Regel bietet genau die Aktionen an, die Core anlegen lässt (Core ADR-085)', () => {
    // Until Core ADR-085 the route allowed only `create_task`; `send_message` was registered but not
    // creatable. The list now stands in **one** place in Core — the selection here follows it.
    const block = coreQuelle('autonomy/events.py').match(
      /RULE_ACTION_REQUIRED_PARAMS[^=]*= \{([\s\S]*?)\n\}/
    )?.[1];
    expect(block, 'RULE_ACTION_REQUIRED_PARAMS in events.py').toBeTruthy();
    const core = [...block!.matchAll(/"(\w+)":/g)].map((m) => m[1]!).sort();
    type Auswahl = { name: string; options?: string[] };
    const angeboten = (
      (seite('event-rules').elements?.flatMap((e) => e.config?.params?.fields ?? []) ??
        []) as Auswahl[]
    ).find((f) => f.name === 'action')?.options;
    expect([...(angeboten ?? [])].sort()).toEqual(core);
    const hilfe = seite('event-rules').meta?.help ?? '';
    for (const aktion of core) expect(hilfe, `Hilfe nennt ${aktion}`).toContain(`\`${aktion}\``);
  });

  it('Kontakte gibt es nicht mehr — kein Versand las sie (F4, ADR 0465), die alte Adresse führt weiter', () => {
    expect(seite('contacts')).toBeUndefined();
    expect(ENTFALLENE_SEITEN['core-verwaltung:contacts']).toEqual({
      bestandteil: 'core-verwaltung',
      eintrag: 'notifications',
      reiter: 'empfaenger',
    });
    // The rationale holds as long as nobody outside the model, export and administration route reads contacts
    // — if a dispatch reads them, the page belongs back, the test is not to be changed.
    for (const pfad of [
      'autonomy/events.py',
      'autonomy/event_log.py',
      'autonomy/messages.py',
      '../../plugins/notifiers/__init__.py',
    ]) {
      expect(coreQuelle(pfad), pfad).not.toMatch(/\bContact\b/);
    }
  });

  it('die Kanäle sagen, dass Mail abgekündigt ist und der Core neue smtp-Kanäle ablehnt', () => {
    const hilfe = seite('channels').meta?.help ?? '';
    expect(hilfe).toContain('Abgekündigt');
    expect(hilfe).toContain('Morfira stellt die Ereignisse des Core selbst zu');
    expect(coreQuelle('autonomy/events.py')).toMatch(/ABGEKUENDIGTE_NOTIFIER[\s\S]*"smtp"/);
    expect(feld('channels', 'plugin')?.placeholder).toBe('webhook');
  });
});
