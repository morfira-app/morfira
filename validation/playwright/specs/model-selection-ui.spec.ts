import { test, expect } from '@playwright/test';
import { login } from '../helpers.js';

// Browser verification of the model selection UI: the default model dropdown in the AI assistant panel renders
// the models registered in Morfira Core (from /api/admin/ai/models), is selectable, and the choice
// PERSISTS (PUT /api/admin/ai/default-model) across a reload — no hard-wiring.

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';


test.beforeAll(async () => {
  const token = (
    await (
      await fetch(`${APPS}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }),
      })
    ).json()
  ).token as string;
  await fetch(`${APPS}/api/admin/apps`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'sse-ui', name: 'SSE UI Test' }),
  });
});

test('Standardmodell-Dropdown: rendert Cores Modelle + Wahl persistiert', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto('/sse-ui/admin/integrations', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /ai assistant|ki-assistent/i }).click();

  const select = page.getByTestId('ai-default-model');
  await expect(select).toBeVisible({ timeout: 15_000 });
  // contains the model registered in Core
  await expect(select.locator('option', { hasText: 'gpt-4o-mini' })).toHaveCount(1);

  // select → PUT; then reload → the value is persisted
  await select.selectOption('gpt-4o-mini');
  await page.waitForTimeout(500); // let the mutation through
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /ai assistant|ki-assistent/i }).click();
  await expect(page.getByTestId('ai-default-model')).toHaveValue('gpt-4o-mini', { timeout: 15_000 });
});

test('Standardmodelle je Funktion: Dropdowns rendern + sind wählbar', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto('/sse-ui/admin/integrations', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /ai assistant|ki-assistent/i }).click();

  const details = page.getByTestId('ai-function-models');
  await expect(details).toBeVisible({ timeout: 15_000 });
  await details.locator('summary').click(); // expand
  const fnSelect = page.getByTestId('ai-fn-model-generate');
  await expect(fnSelect).toBeVisible();
  await expect(fnSelect.locator('option', { hasText: 'gpt-4o-mini' })).toHaveCount(1);
});
