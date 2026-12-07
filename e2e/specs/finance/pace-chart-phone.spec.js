// @ts-check
// specs/pricing/booking-pace-readability.md rules 6-7: « Réservations à venir, à date » is one answer, one curve and one
// row per month, stacked on every width — no horizontal scroll — and one tap (or click) on a row opens its month, a
// second one goes back to the horizon.
import { test, expect } from '@playwright/test';

const paceCard = (page) => page.locator('.MuiCard-root', { hasText: 'Réservations à venir, à date' });

async function expectOneRowOpensAMonth(page) {
  const card = paceCard(page);
  const rows = card.getByTestId('pace-rows').getByRole('button');
  await expect(rows.first()).toBeVisible({ timeout: 15_000 });
  await expect(card.getByTestId('pace-answer-title')).toBeVisible();
  const horizonTitle = await card.getByTestId('pace-answer-title').innerText();
  await rows.first().scrollIntoViewIfNeeded();
  expect((await rows.first().boundingBox()).height).toBeGreaterThanOrEqual(44);

  await rows.first().click();
  await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByTestId('pace-answer-title')).toBeVisible();
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute('aria-pressed', 'false');
  await expect(card.getByTestId('pace-answer-title')).toHaveText(horizonTitle);
}

test.describe('phone (390 px, touch)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('rules 6-7 — rows stack without horizontal scroll; one tap opens a month, another closes it', async ({ page }) => {
    await page.goto('/finance');
    const rows = paceCard(page).getByTestId('pace-rows').getByRole('button');
    await expect(rows.first()).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await expect(paceCard(page).getByTestId('pace-rows')).toBeVisible();
    await rows.first().scrollIntoViewIfNeeded();
    await rows.first().tap();
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
    await rows.first().tap();
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'false');
  });
});

test('rule 7 — on a wide screen one click opens a month, another goes back to the horizon', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/finance');
  await expectOneRowOpensAMonth(page);
});
