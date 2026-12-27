// @ts-check
// specs/design-system/ui-review-2026-10-19-operations.md rules 11, 12 and 16 — against the real app: the fiche keeps
// its total on screen below 1200 px and opens the summary in a sheet; the property filter is an icon with a
// menu on a phone.
import { test, expect } from '@playwright/test';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

let reservationId;
let propertyId;

test.beforeAll(async () => {
  const property = await createProperty({ name: 'E2E barre de total' });
  propertyId = property.id;
  const client = await createClient({ firstName: 'Cobalt', lastName: 'Sierra' });
  const reservation = await createReservation({
    propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-08-07`, endDate: `${FAR_YEAR}-08-13`,
  });
  reservationId = reservation.id;
});

test('rules 11-12 — at 390 px the bar shows the total and opens the summary; the identity line names the guest', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.goto(`/reservations/${reservationId}`);
  const bar = page.getByTestId('sticky-total-bar');
  await expect(bar).toBeVisible({ timeout: 15_000 });
  await expect(bar).toContainText(/Total du séjour|Reste à percevoir/);
  await expect(page.getByTestId('page-action-bar-identity')).toContainText('Cobalt Sierra');
  // Pinned to the bottom of the screen, not at the end of the 6 000 px fiche.
  const box = await bar.boundingBox();
  expect(box && box.y + box.height).toBeLessThanOrEqual(860);
  await bar.getByRole('button', { name: /ouvrir le résumé tarifaire$/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Résumé tarifaire' });
  await expect(sheet).toBeVisible();
  await page.getByRole('button', { name: 'Fermer le résumé tarifaire' }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('rule 11 — at 1280 px there is no bar: the summary column is sticky', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/reservations/${reservationId}`);
  await expect(page.getByText('Résumé tarifaire').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('sticky-total-bar')).toHaveCount(0);
});

test('rule 16 — at 390 px the property filter is an icon of the bar that opens a menu of the logements', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.goto('/planning?vue=occupation');
  const filter = page.getByRole('button', { name: /^Logement : / });
  await expect(filter).toBeVisible({ timeout: 15_000 });
  const box = await filter.boundingBox();
  expect(box && box.width).toBeGreaterThanOrEqual(44);
  expect(box && box.height).toBeGreaterThanOrEqual(44);
  await filter.click();
  await expect(page.getByRole('menuitem', { name: 'Tous les logements' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'E2E barre de total' }).click();
  await expect(page).toHaveURL(new RegExp(`logement=${propertyId}(&|$)`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
