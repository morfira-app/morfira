import { test, expect } from '@playwright/test';
import { login } from '../helpers.js';


// Decides whether the dnd-kit editor can be operated via Playwright (pointer drag palette→canvas).
test('can a palette element be dragged onto the canvas?', async ({ page }) => {
  await login(page);
  await page.goto('/besucherregistrierung/page-builder', { waitUntil: 'domcontentloaded' });
  // If no page is loaded, open/select the first page.
  await page.waitForTimeout(1500);

  const tile = page.getByText('Text', { exact: true }).last(); // Palette tile "Text"
  await tile.waitFor({ timeout: 10_000 });
  const tileBox = await tile.boundingBox();
  // Canvas = the white drop area; roughly targeted via the middle of the editor canvas.
  const canvas = page.getByText(/drag an element onto the canvas/i).first();
  const canvasBox = (await canvas.boundingBox()) ?? { x: 740, y: 280, width: 1, height: 1 };
  expect(tileBox).not.toBeNull();

  // dnd-kit uses pointer events — manual mouse sequence with intermediate steps (activation distance).
  await page.mouse.move(tileBox!.x + tileBox!.width / 2, tileBox!.y + tileBox!.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(
      tileBox!.x + (canvasBox.x - tileBox!.x) * (i / 8) + tileBox!.width / 2,
      tileBox!.y + (canvasBox.y - tileBox!.y) * (i / 8),
      { steps: 3 }
    );
    await page.waitForTimeout(60);
  }
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '../artifacts/explore-15-after-drag.png', fullPage: true });
});
