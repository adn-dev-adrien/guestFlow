// plugins/gift-vouchers — specs/accounting/online-sale-invoices.md rules 5, 7, 8, 19, 20 (« Caisse interne » under a cash desk sale: the voucher is out of the books, its detail says there is
// no invoice and the choice cannot be made again; a sale by another method offers no such choice, and with no Qonto connected shows no invoice row at all).
// The Qonto and Mollie sides are covered by the server and client suites: no invoicing connection is stubbed in the E2E server.
// It switches the gift-vouchers plugin on, so it runs in the serial `plugin-toggles` project (e2e/projects.js).
import { test, expect } from '../../fixtures/test.js';

test.describe.configure({ mode: 'serial' });

test('a cash desk sale kept in the caisse interne says « Caisse interne : pas de facture. » on its detail; a card sale draws no invoice row without Qonto', async ({ page, request }) => {
  test.setTimeout(90_000);
  expect((await request.post('/api/plugins/gift-vouchers/activate')).status()).toBe(200);
  const run = `Inv${String(Date.now()).slice(-7)}`;

  await page.goto('/bons-cadeaux/nouveau');
  await page.getByLabel(/^Prénom/).fill('Caisse');
  await page.getByLabel(/^Nom/).fill(run);
  await page.getByRole('combobox', { name: 'Moyen de paiement' }).click();
  await page.getByRole('option', { name: 'CB' }).click();
  await expect(page.getByLabel('Caisse interne')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Moyen de paiement' }).click();
  await page.getByRole('option', { name: 'Espèces' }).click();
  await expect(page.getByText('Hors comptabilité, pas de facture.')).toBeVisible();
  await page.getByLabel('Caisse interne').check();
  await page.getByRole('button', { name: 'Créer le bon' }).click();
  await expect(page.getByTestId('voucher-detail').last()).toBeVisible({ timeout: 20_000 });
  const detail = page.getByTestId('voucher-detail').last();
  await expect(detail.getByText('Caisse interne : pas de facture.')).toBeVisible();

  // A sale by card, with no Qonto on the install: nothing is invoiced, nothing is drawn.
  const card = await request.post('/api/gift-vouchers', {
    data: {
      amountCents: 5000, paymentMethod: 'card', recipientFirstName: 'Carte', recipientLastName: run,
    },
  });
  expect(card.status()).toBe(201);
  const created = await card.json();
  expect(created.internalCash).toBe(false);
  expect(created.invoice).toBeNull();

  // The caisse interne belongs to a sale in cash: the server refuses it for any other method.
  const refused = await request.post('/api/gift-vouchers', {
    data: {
      amountCents: 5000, paymentMethod: 'card', internalCash: true, recipientFirstName: 'Refus', recipientLastName: run,
    },
  });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).code).toBe('INTERNAL_CASH_INVALID');
});
