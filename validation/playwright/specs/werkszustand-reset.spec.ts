import {
  test,
  expect,
  request as pwRequest,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { login } from '../helpers.js';

/**
 * The **click** on “Zurücksetzen” (reset) (ADR 0066) — the one path the other guards do not take.
 *
 * `factory-state.test.ts` checks the diff logic, `factory-state-panel.test.tsx` the selection rules
 * of the interface, `werkszustand.spec.ts` its display. What none of them checks: whether a real
 * click actually brings the page back in the end. That is exactly where the errors sit that ADR 0066
 * describes (index instead of id, forgotten layout) — they only become visible after writing.
 *
 * The test works on a **throwaway app**, not on the console. A reset of the running
 * console would influence every other test in the same run, and a guard that damages its
 * test object is rightly switched off. The app is deleted at the end — even if the
 * test fails (`finally`), otherwise every red round piles a corpse into the list.
 */

const SLUG = 'werkszustand-probe';

/** Minimal, valid bundle (`appBundleSchema`): one page, one text element, one layout slot. */
const bundle = (titel: string) => ({
  morfiraExport: 1 as const,
  application: { slug: SLUG, name: 'Werkszustand-Probe' },
  pages: [
    {
      slug: 'probe',
      meta: { title: titel },
      elements: [
        {
          element_type: 'text',
          ref_name: 'inhalt',
          config: { content: 'Ausgangsstand' },
          sort_order: 0,
        },
      ],
      layouts: { default: { items: [{ elementId: 0, x: 0, y: 0, w: 6, h: 2 }] } },
      uiRules: [],
      sortOrder: 0,
    },
  ],
});

/**
 * An API context with the bearer of the logged-in session.
 *
 * `page.request` alone is not enough: it shares the cookies, but the admin API is **bearer-only**
 * (`api-client.ts` sets the header from the auth store). The store lives under `morfira-auth` in
 * localStorage — from there the test gets the token, instead of logging in a second time.
 */
async function adminApi(page: Page, baseURL: string): Promise<APIRequestContext> {
  const token = await page.evaluate(() => {
    const roh = localStorage.getItem('morfira-auth');
    return roh ? ((JSON.parse(roh) as { state?: { token?: string } }).state?.token ?? null) : null;
  });
  expect(token, 'Kein Token im localStorage — ist die Anmeldung durchgelaufen?').toBeTruthy();
  return await pwRequest.newContext({
    baseURL,
    extraHTTPHeaders: { Authorization: `Bearer ${token}` },
  });
}

async function appLoeschen(api: APIRequestContext, appId: number | null) {
  if (appId !== null) await api.delete(`/api/admin/apps/${appId}`).catch(() => {});
}

test('ein Klick auf Zurücksetzen holt die geänderte Seite zurück', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  await login(page);
  const api = await adminApi(page, baseURL ?? 'http://localhost:8081');
  let appId: number | null = null;

  try {
    // Remove leftovers of an earlier, aborted round — otherwise the import fails on the slug.
    const vorhandene = await (await api.get('/api/admin/apps')).json();
    const alt = (vorhandene.data ?? []).find((a: { slug: string }) => a.slug === SLUG);
    if (alt) await appLoeschen(api, alt.id);

    const angelegt = await api.post(`/api/admin/apps/import?slug=${SLUG}`, {
      data: bundle('Ausgangsstand'),
    });
    expect(angelegt.ok(), `Import fehlgeschlagen: ${await angelegt.text()}`).toBe(true);
    appId = (await angelegt.json()).data.appId;

    // Lock the factory state, then change the page.
    const fest = await api.post(`/api/admin/apps/${appId}/factory`, {
      data: { title: 'Probe-Werkszustand' },
    });
    expect(fest.ok()).toBe(true);

    const seiten = await (await api.get(`/api/admin/apps/${appId}/pages`)).json();
    const seiteId = seiten.data[0].id;
    // The PUT route expects the **whole** page (meta + elements + layout), not a fragment —
    // so load it, swap the meta, write it back. That matches what the editor does.
    const seite = (await (await api.get(`/api/admin/pages/${seiteId}`)).json()).data;
    const geaendert = await api.put(`/api/admin/pages/${seiteId}`, {
      data: {
        meta: { ...(seite.meta ?? {}), title: 'Vom Betreiber umbenannt' },
        elements: seite.elements,
        layout: seite.layout ?? seite.layouts?.default ?? {},
      },
    });
    expect(geaendert.ok(), `Änderung fehlgeschlagen: ${await geaendert.text()}`).toBe(true);

    // The report must see the change now — otherwise the click afterwards checks nothing.
    const vorher = await (await api.get(`/api/admin/apps/${appId}/factory`)).json();
    expect(vorher.data.summary.changed, 'Der Abweichungsbericht sieht die Änderung nicht').toBe(1);

    // ── from here on through the interface ────────────────────────────────────
    await page.goto('/admin-global/apps', { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Werkszustand|Factory state/i }).click();
    await page.getByRole('combobox').first().selectOption(String(appId));

    const zeile = page.getByText('Vom Betreiber umbenannt');
    await expect(zeile).toBeVisible({ timeout: 20_000 });
    await page.locator('input[type="checkbox"]').first().check();
    await page.getByRole('button', { name: /Reset 1 page|1 Seite\(n\) zurücksetzen/i }).click();
    // The follow-up question is the platform's safety prompt (`useConfirm`, rule 19d), a dialog
    // in the page — no longer a `window.confirm` that `page.on('dialog')` could accept.
    const rueckfrage = page.getByRole('dialog');
    await expect(rueckfrage).toContainText(/1 Seite\(n\) auf den Werkszustand|Reset 1 page/i);
    await rueckfrage.getByRole('button', { name: /^(Bestätigen|Confirm)$/ }).click();

    // After the reset: no deviation anymore — according to the interface **and** according to the API.
    await expect(page.getByText(/No deviation|Keine Abweichung/i)).toBeVisible({ timeout: 20_000 });
    const nachher = await (await api.get(`/api/admin/apps/${appId}/factory`)).json();
    expect(nachher.data.summary).toMatchObject({ changed: 0, added: 0, removed: 0 });

    // And the content is really back, not just the counter at zero.
    const zurueck = await (await api.get(`/api/admin/apps/${appId}/pages`)).json();
    expect(zurueck.data[0].meta.title).toBe('Ausgangsstand');
  } finally {
    await appLoeschen(api, appId);
    await api.dispose();
  }
});
