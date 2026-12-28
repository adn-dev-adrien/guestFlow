// plugins/gift-vouchers — specs/gift-vouchers/voucher-paid-badge.md rules 1, 2, 4: a stay paid by a gift voucher shows « Bon cadeau · <amount> » in its fiche
// header and on its « Nouvelles réservations » row. It switches the gift-vouchers plugin on, so it runs in the serial `plugin-toggles` project.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

test.describe.configure({ mode: 'serial' });

for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`at ${width} px: a stay paid by a gift voucher carries the badge on its fiche and on the new-bookings row`, async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    expect((await request.post('/api/plugins/gift-vouchers/activate')).status()).toBe(200);
    const run = `Badge${width}x${String(Date.now()).slice(-7)}`;
    const issued = await request.post('/api/gift-vouchers', {
      data: { amountCents: 20000, paymentMethod: 'card', recipientFirstName: 'Cadeau', recipientLastName: run },
    });
    expect(issued.status()).toBe(201);
    const voucher = await issued.json();
    const { code } = await (await request.post(`/api/gift-vouchers/${voucher.id}/reveal`)).json();

    const property = await createProperty({ name: `E2E badge bon ${width}` });
    const client = await createClient({ firstName: 'Badge', lastName: run });
    const stay = await createReservation({
      propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-07-10`, endDate: `${FAR_YEAR}-07-12`, customPrice: 300,
    });
    const paid = await request.post(`/api/gift-vouchers/stays/${stay.id}/pay`, { data: { code, amountCents: 12000 } });
    expect(paid.status()).toBe(200);

    await page.goto(`/reservations/${stay.id}`);
    await expect(page.getByText(/Bon cadeau\s·\s120,00\s€/).first()).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.goto('/');
    await page.getByRole('region', { name: 'À traiter' }).getByRole('button', { name: /Nouvelles réservations/ }).click();
    const row = page.getByRole('link').filter({ hasText: run });
    await expect(row.getByText(/Bon cadeau\s·\s120,00\s€/)).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
