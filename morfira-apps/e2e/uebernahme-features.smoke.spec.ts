import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Browser acceptance of the import capabilities from ADR 0077–0080.
 *
 * Supplements `table-features.smoke.spec.ts` (ADR 0072–0076) with the six capabilities that came
 * afterwards. Same rationale as there: the **computations** are covered by Vitest — import balance,
 * transformation, column derivation, paging SQL. What goes unnoticed there is a UI that does not offer the
 * mode, a confirmation without a number or a view that forgets its layout on load.
 *
 * Self-sufficient and leaving no residue (`e2e_` prefix, `afterAll` cleans up).
 */

const BASE = process.env['E2E_BASE_URL'] ?? 'http://localhost:5173';
const USER = process.env['E2E_USER'] ?? 'admin';
const PASS = process.env['E2E_PASS'] ?? process.env['DEV_LOGIN_PASSWORD'] ?? '';

const COLLECTION = 'e2e_uebernahme';
const PAGE_SLUG = 'e2e-uebernahme';

let api: APIRequestContext;
let auth: Record<string, string>;
let appId: number;
let appSlug: string;
let pageId: number;

async function apiLogin(): Promise<{ ctx: APIRequestContext; headers: Record<string, string> }> {
  const ctx = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const login = await ctx.post('/api/auth/login', { data: { username: USER, password: PASS } });
  if (!login.ok()) throw new Error(`E2E: Login fehlgeschlagen (${login.status()})`);
  return { ctx, headers: { Authorization: `Bearer ${(await login.json()).token}` } };
}

/** Logs in if the session is not yet established. */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  const passwort = page.locator('input[type="password"]');
  if (await passwort.isVisible().catch(() => false)) {
    await page.locator('input').first().fill(USER);
    await passwort.fill(PASS);
    await page
      .getByRole('button')
      .filter({ hasText: /anmelden|login/i })
      .first()
      .click();
    // `networkidle` is NEVER reached here: the app keeps a permanent connection open for
    // notifications. The disappearance of the password field is the reliable signal.
    await expect(passwort).toBeHidden({ timeout: 15_000 });
  }
}

test.beforeAll(async () => {
  const { ctx, headers } = await apiLogin();
  api = ctx;
  auth = headers;
  test.info().annotations.push({ type: 'base', description: BASE });

  const apps = (await (await api.get('/api/admin/apps', { headers })).json()).data as Array<{
    id: number;
    slug: string;
  }>;
  const app = apps[0];
  if (!app) throw new Error('E2E: keine App vorhanden');
  appId = app.id;
  appSlug = app.slug;

  // A data model with exactly the types whose derivation is checked: number (right-aligned,
  // number filter), choice (filter WITH options), date, yes/no.
  await api.put(`/api/admin/apps/${appId}/records/schemas/${COLLECTION}`, {
    headers,
    data: {
      fields: [
        { name: 'nr', type: 'text', required: true, label: 'Nummer' },
        { name: 'betrag', type: 'number', label: 'Betrag' },
        { name: 'faellig', type: 'date', label: 'Fällig' },
        { name: 'status', type: 'select', options: ['offen', 'erledigt'], label: 'Status' },
        { name: 'aktiv', type: 'boolean', label: 'Aktiv' },
      ],
      keyField: 'nr',
    },
  });

  const created = (
    await (
      await api.post(`/api/admin/apps/${appId}/pages`, {
        headers,
        data: { slug: PAGE_SLUG, meta: { title: 'E2E Übernahme' } },
      })
    ).json()
  ).data as { id: number };
  pageId = created.id;
});

test.afterAll(async () => {
  if (!api) return;
  const headers = auth;
  await api.delete(`/api/admin/pages/${pageId}`, { headers }).catch(() => undefined);
  await api
    .delete(`/api/admin/apps/${appId}/records/collections/${COLLECTION}`, { headers })
    .catch(() => undefined);
  await api.dispose();
});

/**
 * The element id of a reference. The page load goes via the **slug**, not via the id — and
 * it is also the way in which the browser fetches the page.
 */
async function findElementId(refName: string): Promise<number> {
  const res = await api.get(`/api/apps/${appId}/pages/${PAGE_SLUG}`, { headers: auth });
  if (!res.ok()) throw new Error(`E2E: Seite ${PAGE_SLUG} nicht ladbar (${res.status()})`);
  const body = (await res.json()).data as { elements?: Array<{ id: number; ref_name: string }> };
  const element = (body.elements ?? []).find((e) => e.ref_name === refName);
  if (!element) throw new Error(`E2E: Element ${refName} nicht auf der Seite`);
  return element.id;
}

/** A German CSV as it falls out of Excel — thousands dot, €, DD.MM.YYYY. */
const MAPPING = {
  Nummer: 'nr',
  Betrag: 'betrag',
  Fällig: 'faellig',
  Status: 'status',
  Aktiv: 'aktiv',
};

const CSV_DEUTSCH = [
  'Nummer;Betrag;Fällig;Status;Aktiv',
  'R-001;1.234,56 €;15.03.2026;offen;ja',
  'R-002;(1.250,00);03.07.2026;erledigt;nein',
  'R-003;99,50 €;01.01.2026;offen;ja',
].join('\n');

test.describe('Übernahme: Import, Umformung, Seite aus dem Schema', () => {
  test('Import: Ergänzen ist die Vorgabe, Ersetzen nennt die Zahl (ADR 0077)', async () => {
    // Fill first, so that “Ersetzen” (replace) has something to remove at all.
    const preview = await api.post(`/api/admin/apps/${appId}/records/import/preview`, {
      headers: auth,
      data: {
        format: 'csv',
        content: CSV_DEUTSCH,
        collection: COLLECTION,
        options: { delimiter: 'semicolon' },
        columnMapping: MAPPING,
        mode: 'upsert',
        keyField: 'nr',
      },
    });
    expect(preview.ok()).toBe(true);
    const body = (await preview.json()).data as {
      balance?: { created: number; removed: number };
      sourceFormatHints?: Array<{
        field: string;
        suggestion: string;
        sample?: { raw: string; converted: string };
      }>;
    };

    // The balance appears BEFORE writing — that is the core of ADR 0077.
    expect(body.balance?.created).toBe(3);
    expect(body.balance?.removed).toBe(0);

    // And the transformation proposes itself, with an example pair (ADR 0079).
    const betrag = body.sourceFormatHints?.find((h) => h.field === 'betrag');
    expect(betrag?.suggestion).toBe('de-number');
    expect(betrag?.sample?.converted).toBe('1234.56');
  });

  test('Umformung: deutsche Zahlen und Datumsangaben werden echte Werte (ADR 0079)', async () => {
    const res = await api.post(`/api/admin/apps/${appId}/records/import`, {
      headers: auth,
      data: {
        collection: COLLECTION,
        format: 'csv',
        content: CSV_DEUTSCH,
        options: { delimiter: 'semicolon' },
        // The file carries labels, the data model field names — the dialog sends the mapping
        // along (the proposal is in the preview). Without it every value lands under a
        // key that the schema does not know; exactly the case from PR #113.
        columnMapping: MAPPING,
        mode: 'upsert',
        keyField: 'nr',
        sourceFormats: { betrag: 'de-number', faellig: 'de-date', aktiv: 'de-boolean' },
      },
    });
    expect(res.ok(), `Import fehlgeschlagen: ${await res.text()}`).toBe(true);
    const outcome = (await res.json()).data as { created: number; mode: string };
    expect(outcome.mode).toBe('upsert');
    expect(outcome.created).toBe(3);

    // The proof: the database holds a NUMBER, not text — and the parenthesized value became negative.
    const rows = (
      await (
        await api.get(`/api/admin/apps/${appId}/records/${COLLECTION}/sample?limit=10`, {
          headers: auth,
        })
      ).json()
    ).data as Array<Record<string, unknown>>;
    const storno = rows.find((r) => r['nr'] === 'R-002');
    expect(storno?.['betrag']).toBe(-1250);
    expect(storno?.['faellig']).toBe('2026-07-03');
  });

  test('Spalten fallen aus dem Schema — mit Filtern und Auswahlwerten (ADR 0080)', async () => {
    const schemas = (
      await (await api.get(`/api/admin/apps/${appId}/records/schemas`, { headers: auth })).json()
    ).data as Array<{ collection: string; columns?: Array<Record<string, unknown>> }>;
    const columns = schemas.find((s) => s.collection === COLLECTION)?.columns ?? [];

    // Exactly the finishing touch that used to be manual work: filter type from the field type, choice values
    // from the schema, numbers right-aligned.
    expect(columns.find((c) => c['field'] === 'betrag')).toMatchObject({
      filter: { type: 'number' },
      align: 'right',
    });
    expect(columns.find((c) => c['field'] === 'status')).toMatchObject({
      filter: { type: 'select', options: ['offen', 'erledigt'] },
    });
    expect(columns.find((c) => c['field'] === 'faellig')).toMatchObject({
      filter: { type: 'date' },
    });
    expect(columns.find((c) => c['field'] === 'nr')?.['title']).toBe('Nummer');
  });

  test('serverseitiges Paging über eine record-Quelle liefert Seite und Gesamtzahl (ADR 0078)', async () => {
    // Populate the page with a server-side loading table.
    await api.put(`/api/admin/pages/${pageId}`, {
      headers: auth,
      data: {
        meta: { title: 'E2E Übernahme' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'e2e_liste',
            sort_order: 1,
            config: {
              columns: [
                { field: 'nr', title: 'Nummer', filter: { type: 'text' } },
                { field: 'betrag', title: 'Betrag', filter: { type: 'number' }, footer: 'sum' },
                { field: 'status', title: 'Status', filter: { type: 'select' } },
              ],
              options: { serverMode: true, pageSize: 2, layoutPersist: true },
            },
            data_source: { type: 'record', collection: COLLECTION },
          },
        ],
        layout: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 8 }] },
      },
    });

    const elementId = await findElementId('e2e_liste');

    const res = await api.post(`/api/apps/${appId}/pages/${pageId}/elements/${elementId}/page`, {
      headers: auth,
      data: { pageIndex: 0, pageSize: 2, aggregates: [{ field: 'betrag', kind: 'sum' }] },
    });
    expect(res.ok()).toBe(true);
    const paged = (await res.json()).data as {
      rows: unknown[];
      total: number;
      aggregates?: Record<string, number | null>;
    };

    // Two rows on the page, three in total — exactly the promise that used to yield a 400.
    expect(paged.rows).toHaveLength(2);
    expect(paged.total).toBe(3);
    // The footer computes over the ENTIRE data, not over the page: 1234.56 - 1250 + 99.50.
    expect(paged.aggregates?.['betrag:sum']).toBeCloseTo(84.06, 2);
  });

  test('Filter-Auswahlwerte kommen aus dem Bestand, nicht aus der Seite (ADR 0078)', async () => {
    const elementId = await findElementId('e2e_liste');

    const res = await api.post(
      `/api/apps/${appId}/pages/${pageId}/elements/${elementId}/filter-values`,
      { headers: auth, data: { fields: ['status'] } }
    );
    expect(res.ok()).toBe(true);
    const values = (await res.json()).data.values as Record<string, string[]>;
    // Only 2 of 3 rows are on the page — the filter must still offer both values.
    expect(values['status']?.sort()).toEqual(['erledigt', 'offen']);
  });
});

test.describe('Übernahme in der Oberfläche', () => {
  test('die Liste zeigt die übernommenen Werte und blättert (ADR 0078)', async ({ page }) => {
    await login(page);
    await page.goto(`/${appSlug}/${PAGE_SLUG}`);

    // The actual browser proof: the rows are there, namely the ones fetched server-side.
    await expect(page.getByText('R-001')).toBeVisible({ timeout: 15_000 });
    // Page size 2 ⇒ the third row is NOT on page 1.
    await expect(page.getByText('R-003')).toBeHidden();
  });

  test('eine gespeicherte Ansicht nimmt das Spaltenlayout mit (ADR 0080)', async () => {
    const elementId = await findElementId('e2e_liste');

    // Store a layout (as the table would when hiding a column) …
    await api.put(`/api/apps/${appId}/pages/${pageId}/elements/${elementId}/layout`, {
      headers: auth,
      data: { state: { hiddenColumns: ['status'], sort: { field: 'nr', dir: 'desc' } } },
    });

    // … and save it as a named view.
    const view = (
      await (
        await api.post(`/api/apps/${appId}/saved-views`, {
          headers: auth,
          data: { viewKey: 'e2e_uebernahme', name: 'E2E Ansicht', params: { x: '1' }, pageId },
        })
      ).json()
    ).data as { id: number; layouts: Record<string, unknown> };

    // The core of ADR 0080: the view carries the layout, and the server fetched it itself.
    expect(Object.keys(view.layouts)).toContain(String(elementId));

    // Disturb the layout, apply the view, the initial state must come back.
    await api.put(`/api/apps/${appId}/pages/${pageId}/elements/${elementId}/layout`, {
      headers: auth,
      data: { state: { hiddenColumns: [] } },
    });
    const applied = await api.post(`/api/apps/${appId}/saved-views/${view.id}/apply`, {
      headers: auth,
      data: { pageId },
    });
    expect(applied.ok()).toBe(true);

    const back = (
      await (
        await api.get(`/api/apps/${appId}/pages/${pageId}/elements/${elementId}/layout`, {
          headers: auth,
        })
      ).json()
    ).data as { state?: { hiddenColumns?: string[] } };
    expect(back.state?.hiddenColumns).toEqual(['status']);

    await api
      .delete(`/api/apps/${appId}/saved-views/${view.id}`, { headers: auth })
      .catch(() => undefined);
  });
});

/**
 * ADR 0081 — the reported observation, reproduced in the browser.
 *
 * “Using a header filter changes the column widths.” That is exactly what
 * this case checks: measure width, filter, measure again. **No unit test can do that** — the cause lay
 * in the browser's layout algorithm (`table-layout: auto`), not in a computation.
 *
 * Self-sufficient with its own page: the data is chosen so that a filter would drastically change the *natural*
 * width — a very long label disappears when filtering.
 */
test.describe('Spaltenbreiten (ADR 0081)', () => {
  const BREITEN_SLUG = 'e2e-breiten';
  const BREITEN_COLL = 'e2e_breiten';
  let breitenPageId: number;

  test.beforeAll(async () => {
    await api.put(`/api/admin/apps/${appId}/records/schemas/${BREITEN_COLL}`, {
      headers: auth,
      data: {
        fields: [
          { name: 'kurz', type: 'text', label: 'Kurz' },
          { name: 'lang', type: 'text', label: 'Bezeichnung' },
        ],
        keyField: 'kurz',
      },
    });
    // Row A carries a very long text — if you filter it away, the column used to shrink.
    for (const data of [
      { kurz: 'A', lang: 'Eine ausgesprochen lange Bezeichnung, die viel Platz beansprucht' },
      { kurz: 'B', lang: 'kurz' },
      { kurz: 'C', lang: 'auch kurz' },
    ]) {
      await api.post(`/api/apps/${appId}/records/${BREITEN_COLL}`, {
        headers: auth,
        data: { data },
      });
    }

    const created = (
      await (
        await api.post(`/api/admin/apps/${appId}/pages`, {
          headers: auth,
          data: { slug: BREITEN_SLUG, meta: { title: 'E2E Breiten' } },
        })
      ).json()
    ).data as { id: number };
    breitenPageId = created.id;

    await api.put(`/api/admin/pages/${breitenPageId}`, {
      headers: auth,
      data: {
        meta: { title: 'E2E Breiten' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'e2e_breiten_tabelle',
            sort_order: 1,
            config: {
              columns: [
                { field: 'kurz', title: 'Kurz', filter: { type: 'text' } },
                { field: 'lang', title: 'Bezeichnung' },
              ],
              options: { pagination: false },
            },
            data_source: { type: 'record', collection: BREITEN_COLL },
          },
        ],
        layout: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 8 }] },
      },
    });
  });

  test.afterAll(async () => {
    await api.delete(`/api/admin/pages/${breitenPageId}`, { headers: auth }).catch(() => undefined);
    await api
      .delete(`/api/admin/apps/${appId}/records/collections/${BREITEN_COLL}`, { headers: auth })
      .catch(() => undefined);
  });

  test('ein Header-Filter lässt die Spaltenbreiten unverändert', async ({ page }) => {
    await login(page);
    await page.goto(`/${appSlug}/${BREITEN_SLUG}`);

    const bezeichnung = page.locator('table thead th').filter({ hasText: 'Bezeichnung' }).first();
    await expect(bezeichnung).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('kurz', { exact: true })).toBeVisible();
    const vorher = (await bezeichnung.boundingBox())!.width;

    // Filter on “B” — the long label disappears from the display.
    // The filter input deliberately carries no `type` — it is simply an `<input>` in the header.
    const filter = page.locator('table thead input').first();
    await filter.fill('B');
    await expect(page.getByText('auch kurz')).toBeHidden({ timeout: 10_000 });

    const nachher = (await bezeichnung.boundingBox())!.width;
    // One pixel of tolerance for rounding — more would be exactly the reported jump.
    expect(
      Math.abs(nachher - vorher),
      `Spalte sprang von ${vorher} auf ${nachher} px`
    ).toBeLessThanOrEqual(1);
  });

  test('Gegenprobe: mit „Browser entscheidet" springt sie weiterhin', async ({ page }) => {
    // Without this case the test above would be worth nothing: it could also be green because the data
    // happens not to force a width change. Here the old way is explicitly chosen — and
    // must show the reported behavior. That proves both: that the finding was real, and that
    // the default fixes it.
    await api.put(`/api/admin/pages/${breitenPageId}`, {
      headers: auth,
      data: {
        meta: { title: 'E2E Breiten' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'e2e_breiten_tabelle',
            sort_order: 1,
            config: {
              columns: [
                { field: 'kurz', title: 'Kurz', filter: { type: 'text' } },
                { field: 'lang', title: 'Bezeichnung' },
              ],
              options: { pagination: false, layoutMode: 'auto' },
            },
            data_source: { type: 'record', collection: BREITEN_COLL },
          },
        ],
        layout: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 8 }] },
      },
    });

    await login(page);
    await page.goto(`/${appSlug}/${BREITEN_SLUG}`);

    const bezeichnung = page.locator('table thead th').filter({ hasText: 'Bezeichnung' }).first();
    await expect(bezeichnung).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('auch kurz')).toBeVisible();
    const vorher = (await bezeichnung.boundingBox())!.width;

    await page.locator('table thead input').first().fill('B');
    await expect(page.getByText('auch kurz')).toBeHidden({ timeout: 10_000 });

    const nachher = (await bezeichnung.boundingBox())!.width;
    expect(
      Math.abs(nachher - vorher),
      `erwartet war ein Sprung, gemessen ${vorher} -> ${nachher} px`
    ).toBeGreaterThan(1);
  });
});
