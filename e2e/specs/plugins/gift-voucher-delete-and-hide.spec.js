// plugins/gift-vouchers — specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md rules 1-3, 8, 10, 12 (a cancelled voucher is hidden behind
// « Afficher les terminés (n) », its deletion waits for the refund to be marked done, then the voucher leaves the page).
// It switches the gift-vouchers plugin on, so it runs in the serial `plugin-toggles` project (e2e/projects.js).
import { test, expect } from '../../fixtures/test.js';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.E2E_SHOTS_DIR;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

for (const width of [1280, 900, 390]) {
  test(`at ${width} px: a cancelled voucher is hidden, then deleted once its refund is marked done`, async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    expect((await request.post('/api/plugins/gift-vouchers/activate')).status()).toBe(200);
    const run = `Hide${width}x${String(Date.now()).slice(-7)}`;
    const issue = async (firstName) => {
      const res = await request.post('/api/gift-vouchers', {
        data: {
          amountCents: 5000, paymentMethod: 'card', recipientFirstName: firstName, recipientLastName: run,
        },
      });
      expect(res.status()).toBe(201);
      return res.json();
    };
    const kept = await issue('Valable');
    const gone = await issue('Annule');
    expect((await request.post(`/api/gift-vouchers/${gone.id}/cancel`, { data: {} })).status()).toBe(200);

    await page.goto('/bons-cadeaux');
    await page.getByLabel('Numéro, e-mail ou nom').fill(run);
    // Rule 10 — the cancelled voucher is hidden, the switch counts it.
    await expect(page.getByText(kept.number).first()).toBeVisible({ timeout: 15_000 });
    const sw = page.getByRole('switch', { name: 'Afficher les terminés (1)' });
    await expect(sw).not.toBeChecked();
    await expect(page.getByText(gone.number)).toHaveCount(0);
    await shot(page, `${width}-hidden`);

    await sw.check();
    await page.getByText(gone.number).first().click();
    const detail = page.getByTestId('voucher-detail').last();
    // Rules 1-2 — « Supprimer le bon » in place of « Annuler », refused while the refund is owed.
    const del = detail.getByRole('button', { name: 'Supprimer le bon' });
    await expect(del).toBeDisabled();
    await expect(detail.getByText('Marquer d’abord le remboursement effectué.')).toBeVisible();
    await shot(page, `${width}-owed`);
    await detail.getByRole('button', { name: 'Marquer remboursé' }).click();
    await expect(del).toBeEnabled();

    // Rules 3, 8 — confirmed, the voucher leaves the page and the detail closes.
    await del.click();
    const dialog = page.getByRole('dialog').filter({ hasText: `Supprimer le bon ${gone.number}` });
    await expect(dialog).toBeVisible();
    await shot(page, `${width}-confirm`);
    await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(page.getByText('Bon supprimé.')).toBeVisible();
    await expect(page.getByTestId('voucher-detail')).toHaveCount(0);
    await expect(page.getByText(gone.number)).toHaveCount(0);
    // Still on, it stays enabled at (0) so that it can be turned off.
    await expect(page.getByRole('switch', { name: 'Afficher les terminés (0)' })).toBeChecked();
    await expect(page.getByText(kept.number).first()).toBeVisible();
    await shot(page, `${width}-deleted`);
    expect((await request.get(`/api/gift-vouchers/${gone.id}`)).status()).toBe(404);
  });
}
