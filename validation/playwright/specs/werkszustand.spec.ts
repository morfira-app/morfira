import { test, expect } from '@playwright/test';
import { login } from '../helpers.js';

// Factory state interface (ADR 0066) — the way back for an operator who rebuilds the console.
//
// The spec checks **only the display**. A reset in the E2E run would be destructive: it would throw the
// running app back to the factory state and thereby influence every other test in this run.
// The reset paths have their guards where they run harmlessly — `factory-state.test.ts` for the
// diff logic, `factory-state-panel.test.tsx` for the selection rules of the interface.

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';

/** For a built-in part of Morfira the factory state does not apply (`bestandteil.werkszustand`). */
const ENTFAELLT = /entfällt der Werkszustand|has no factory state/i;

test('der Werkszustand hat einen eigenen Tab neben den Versionen', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto(`${APPS}/admin-global/apps`, { waitUntil: 'domcontentloaded' });

  const tab = page.getByRole('tab', { name: /Werkszustand|Factory state/i });
  await expect(tab).toBeVisible({ timeout: 20_000 });
  await tab.click();

  // A locked state with a date, the note that none exists, or — for a built-in
  // part such as the AI administration, which are the only apps on a fresh bundle —
  // that the factory state does not apply. An empty area would be the one answer that leaves the admin
  // at a loss.
  await expect(
    page
      .getByText(/Werkszustand vom|Factory state of|kein Werkszustand|No factory state/i)
      .or(page.getByText(ENTFAELLT))
      .first()
  ).toBeVisible({ timeout: 20_000 });
});

test('bei Deckungsgleichheit sagt die Seite das, statt eine leere Liste zu zeigen', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto(`${APPS}/admin-global/apps`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /Werkszustand|Factory state/i }).click();

  const ohneAbweichung = page.getByText(/Keine Abweichung|No deviation/i);
  const mitAbweichung = page.getByText(/Abweichende Seiten|Deviating pages/i);
  const kein = page.getByText(/kein Werkszustand|No factory state/i);
  const bestandteil = page.getByText(ENTFAELLT);
  // One of the statements must be there. None of them would mean: the page shows a state that it
  // cannot name itself.
  await expect(ohneAbweichung.or(mitAbweichung).or(kein).or(bestandteil).first()).toBeVisible({
    timeout: 20_000,
  });
});
