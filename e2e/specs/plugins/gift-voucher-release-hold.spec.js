// plugins/gift-vouchers — specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 2 (« Remettre en service » on a hold line whose quote is not a stay:
// a confirmation names the quote, the hold is given back, the balance is available again). The hold is the ledger line the public booking writes, loaded straight
// into the plugin's table. It switches the gift-vouchers plugin on, so it runs in the serial `plugin-toggles` project (e2e/projects.js).
import { test, expect } from '../../fixtures/test.js';
import { createClient, createDevis, createProperty } from '../../fixtures/apiSeed.js';
import { seedVoucherHold } from '../../fixtures/dbSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

test.describe.configure({ mode: 'serial' });


for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`at ${width} px: a voucher held by an unpaid quote is put back into service from its page`, async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    expect((await request.post('/api/plugins/gift-vouchers/activate')).status()).toBe(200);
    const run = `Hold${width}x${String(Date.now()).slice(-7)}`;
    const issued = await request.post('/api/gift-vouchers', {
      data: { amountCents: 20000, paymentMethod: 'card', recipientFirstName: 'Reserve', recipientLastName: run },
    });
    expect(issued.status()).toBe(201);
    const voucher = await issued.json();

    const property = await createProperty({ name: `E2E bon réservé ${width}` });
    const client = await createClient({ firstName: 'Devis', lastName: run });
    const quote = await createDevis({
      propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-06-10`, endDate: `${FAR_YEAR}-06-12`,
    });
    seedVoucherHold({ voucherId: voucher.id, devisId: quote.id, amountCents: 12000 });

    await page.goto('/bons-cadeaux');
    await page.getByLabel('Numéro, e-mail ou nom').fill(run);
    await page.getByText(voucher.number).first().click();
    const detail = page.getByTestId('voucher-detail').last();
    const line = detail.locator('li').filter({ hasText: 'Réservé sur une fiche' });
    await expect(line).toBeVisible({ timeout: 15_000 });
    await expect(line.getByRole('button', { name: 'Remettre en service' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await line.getByRole('button', { name: 'Remettre en service' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Remettre en service' }).click();

    await expect(page.getByText('Bon remis en service.')).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Remettre en service' })).toHaveCount(0);
    const after = await (await request.get(`/api/gift-vouchers/${voucher.id}`)).json();
    expect(after.balanceCents).toBe(20000);
    expect(after.movements.map((m) => m.kind)).toContain('release');
  });
}
