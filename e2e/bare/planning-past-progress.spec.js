// @ts-check
// specs/planning/dashboard-planning-scroll.md rule 20 — while the past window loads, a thin progress bar sits right
// under the page bar. The planning's bar is always drawn for an admin (views, property filter, « Aujourd'hui »),
// so on a phone the progress bar sits right under it.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('the past-loading progress bar shows at 390 px right under the page bar', async ({ page, request }) => {
  const { today } = await (await request.get('/api/today')).json();
  const farPast = new Date(`${today}T00:00:00Z`);
  farPast.setUTCDate(farPast.getUTCDate() - 20);
  const cut = farPast.toISOString().slice(0, 10);
  let release = () => {};
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/planning/days?*', async (route) => {
    const from = new URL(route.request().url()).searchParams.get('from');
    if (from < cut) await held;
    await route.continue();
  });

  await page.goto('/planning');
  await expect(page.getByTestId('planning-timeline')).toBeVisible({ timeout: 15_000 });
  const pageBar = page.locator('[data-sticky-bar]');
  await expect(pageBar).toBeVisible();

  await page.mouse.move(200, 400);
  const progress = page.getByRole('progressbar', { name: 'Chargement des jours précédents' });
  // The edges extend only once the opening position is set: a wheel sent before that is ignored, so it is repeated.
  await expect(async () => {
    await page.mouse.wheel(0, -300);
    await expect(progress).toHaveCount(1, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(progress).toBeVisible();
  // The progress starts right under the page bar's 1 px border, so both of its pixel rows show. The bar's height
  // is measured by the page: a bar still growing (its filters arriving) moves the progress one frame later.
  await expect(async () => {
    const box = await progress.boundingBox();
    const bar = await pageBar.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 0.5);
    expect(box.y).toBeLessThanOrEqual(bar.y + bar.height + 2);
    expect(box.height).toBe(2);
  }).toPass({ timeout: 5000 });

  release();
  await expect(progress).toHaveCount(0);
});
