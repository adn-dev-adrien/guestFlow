// plugins/promo-codes — specs/site/promo-codes.md rules 1, 3, 4, 15 (a code is created from the page, the server refuses a wrong value on the field, the card says its state and its products,
// the switch turns it off, a code that never served is deleted). It switches the plugin on, so it runs in the serial `plugin-toggles` project (e2e/projects.js).
import { test, expect } from '../../fixtures/test.js';

test.describe.configure({ mode: 'serial' });

const day = (offset) => {
  const d = new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

for (const width of [1280, 390]) {
  test(`at ${width} px: a code is created, refused on its value, switched off and deleted`, async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    expect((await request.post('/api/plugins/promo-codes/activate')).status()).toBe(200);
    const code = `E2E${width}${String(Date.now()).slice(-5)}`;

    await page.goto('/codes-promo');
    await page.getByRole('button', { name: 'Nouveau code' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Code', { exact: true }).fill(code);
    await dialog.getByLabel('Pourcentage de remise').fill('95');
    await dialog.getByLabel('Début', { exact: true }).fill(day(-1));
    await dialog.getByLabel('Fin', { exact: true }).fill(day(30));
    await dialog.getByRole('checkbox', { name: 'Séjours' }).check();
    await dialog.getByRole('button', { name: 'Créer le code' }).click();
    // Rule 1 — the server's refusal, under the field; the dialog stays open.
    await expect(dialog.getByText('Au plus 90 %.')).toBeVisible();
    await dialog.getByLabel('Pourcentage de remise').fill('15');
    await dialog.getByRole('button', { name: 'Créer le code' }).click();
    await expect(dialog).toHaveCount(0);

    // Rules 3, 15 — the card says the code, its value, its products in words and its state.
    const card = page.locator('div.MuiCard-root', { hasText: code });
    await expect(card.getByText('Actif')).toBeVisible();
    await expect(card.getByText('−15 %')).toBeVisible();
    await expect(card.getByText('Séjours : tous')).toBeVisible();
    await expect(card.getByText('0 utilisation')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await card.getByRole('button', { name: `Actions du code ${code}` }).click();
    await page.getByRole('menuitem', { name: 'Désactiver' }).click();
    await expect(card.getByText('Désactivé')).toBeVisible();

    // Rule 4 — a code that never served is deleted.
    await card.getByRole('button', { name: `Actions du code ${code}` }).click();
    await page.getByRole('menuitem', { name: 'Supprimer' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(page.locator('div.MuiCard-root', { hasText: code })).toHaveCount(0);
  });
}
