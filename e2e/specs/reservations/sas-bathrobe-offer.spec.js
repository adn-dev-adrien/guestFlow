// @ts-check
// specs/linen/bathrobe-stay-option.md rules 4, 9, 10 — through the real server as the admin session: the arrival SAS offers the bathrobe next to the bath linen
// (default count adults + teens, bounded by the capacity), and the linen stock page carries its stock field. Companion of sas-stay-step-direct-only.spec.js.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';

function isoDay(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('the arrival SAS offers the bathrobe with its default count; the stock page has its field', async ({ request, page }) => {
  const property = await createProperty({ name: 'E2E peignoirs', basePrice: 150, maxGuests: 6, doubleBeds: 3 });
  const client = await createClient({ firstName: 'Robe', lastName: 'Peignoir' });
  const created = await request.post('/api/options', {
    data: { title: 'Peignoir E2E', priceType: 'per_stay', price: 5, countsAsBathrobe: true, propertyIds: [property.id] },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const option = await created.json();
  try {
    const reservation = await createReservation({
      propertyId: property.id, clientId: client.id, startDate: isoDay(0), endDate: isoDay(2), adults: 2, teens: 1, children: 1,
    });
    const res = await request.get(`/api/reservations/${reservation.id}/sas?mode=arrival`);
    expect(res.ok()).toBeTruthy();
    const { bathrobe } = await res.json();
    expect(bathrobe.available).toBe(true);
    expect(bathrobe.defaultCount).toBe(3);
    expect(bathrobe.maxCount).toBe(6);
    expect(bathrobe.unitPrice).toBe(5);

    await page.goto('/parametres/stock-blanchisserie');
    await expect(page.getByLabel('Peignoirs')).toBeVisible({ timeout: 20_000 });
  } finally {
    await request.put(`/api/options/${option.id}`, { data: { title: 'Peignoir E2E', priceType: 'per_stay', price: 5, countsAsBathrobe: false, propertyIds: [] } });
  }
});
