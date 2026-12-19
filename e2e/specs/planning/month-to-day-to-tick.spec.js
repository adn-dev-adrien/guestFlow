// @ts-check
// specs/planning/planning-two-views.md rules 1, 6, 8 — the whole trip of the two views: « Occupation » month → a click on a day number →
// that day opens in « À faire » → the arrival's « Prêt » tick is a real checkbox that stays ticked.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

test('Occupation month → click a day → tick « Prêt » on its arrival', async ({ page, request }) => {
  const { today } = await (await request.get('/api/today')).json();
  const arrival = addDays(today, 3);
  const property = await createProperty({ name: 'E2E deux vues' });
  const client = await createClient({ firstName: 'Camille', lastName: 'DeuxVues' });
  await createReservation({ propertyId: property.id, clientId: client.id, startDate: arrival, endDate: addDays(arrival, 2), adults: 2 });

  await page.goto(`/planning?vue=occupation&logement=${property.id}`);
  await expect(page.getByRole('tab', { name: 'Occupation' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  await page.locator(`[data-day-link="${arrival}"]:visible`).first().click();

  await expect(page).toHaveURL(new RegExp(`/planning\\?.*date=${arrival}`));
  await expect(page.getByRole('tab', { name: 'À faire' })).toHaveAttribute('aria-selected', 'true');
  const line = page.getByTestId('planning-line').filter({ hasText: 'DeuxVues' }).first();
  await expect(line).toBeVisible({ timeout: 15_000 });
  const ready = line.getByRole('checkbox', { name: /^Prêt/ });
  await ready.click();
  await expect(ready).toBeChecked();
});
