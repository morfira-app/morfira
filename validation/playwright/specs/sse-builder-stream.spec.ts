import { test, expect } from '@playwright/test';
import { login } from '../helpers.js';

// Browser verification of the streaming UI: types a build order into the AI builder panel and checks
// that the tool PROGRESS appears LIVE (progress panel + steps create_page/add_element) DURING
// the build — not only at the end. Proves that AdminAiAgent consumes the SSE stream.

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
  // Create app (ignore conflict if it already exists).
  await fetch(`${APPS}/api/admin/apps`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'sse-ui', name: 'SSE UI Test' }),
  });
});

test('AdminAiAgent streamt den KI-Bau live im Panel', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);
  await page.goto('/sse-ui/admin/integrations', { waitUntil: 'domcontentloaded' });

  // Open AI assistant tab (UI locale depends on the browser → both languages)
  await page.getByRole('button', { name: /ai assistant|ki-assistent/i }).click();
  const input = page.getByTestId('ai-agent-input');
  await input.waitFor({ timeout: 15_000 });

  await input.fill(
    'Baue eine Seite "Liste" (slug "liste") mit einer table ueber die Collection "kontakte". Lege die Seite an und fuege die table mit add_element hinzu.'
  );
  await page.getByTestId('ai-agent-send').click();

  // LIVE: the progress panel + at least one tool step appear DURING the build.
  await expect(page.getByTestId('ai-agent-progress')).toBeVisible({ timeout: 40_000 });
  await expect(
    page.getByTestId('ai-agent-step').filter({ hasText: /create_page|add_element/ }).first()
  ).toBeVisible({ timeout: 40_000 });

  // At the end: the build completes → the progress panel disappears again (done frame, streaming=false).
  await expect(page.getByTestId('ai-agent-progress')).toBeHidden({ timeout: 60_000 });
});
