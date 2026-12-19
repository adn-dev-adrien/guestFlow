// plugins/promo-codes — specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 2 (« Libérer » on a held use in a code's uses: a confirmation names the quote,
// the use is released and the code counts one use less). The held use is the row the public booking writes for a quote, loaded straight into the plugin's table.
// It switches the promo-codes plugin on, so it runs in the serial `plugin-toggles` project (e2e/projects.js).
import { test, expect } from '../../fixtures/test.js';
import { createClient, createDevis, createProperty } from '../../fixtures/apiSeed.js';
import { seedPromoUse } from '../../fixtures/dbSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

test.describe.configure({ mode: 'serial' });

// A screenshot taken mid-transition shows two dialogs half faded over the page: wait for the finite CSS transitions to end.
const shoot = async (page, name, options = {}) => {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, ...options });
};
const SHOTS = '/private/tmp/claude-501/s/670039653993/scratchpad/shots';
const day = (offset) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toLocaleDateString('sv-SE');

for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`at ${width} px: a code held by an unpaid quote is released from its uses`, async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    expect((await request.post('/api/plugins/promo-codes/activate')).status()).toBe(200);
    const code = `REL${width}${String(Date.now()).slice(-5)}`;
    const created = await request.post('/api/plugins/promo-codes', {
      data: { code, mode: 'percent', value: 10, startsAt: `${day(-1)} 00:00`, endsAt: `${day(30)} 23:59`, maxUses: 1, targets: [{ kind: 'lodging', items: 'all' }] },
    });
    expect(created.status(), await created.text()).toBe(201);
    const codeId = (await created.json()).code.id;

    const property = await createProperty({ name: `E2E code retenu ${width}` });
    const client = await createClient({ firstName: 'Devis', lastName: `Code${width}` });
    const quote = await createDevis({
      propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-07-10`, endDate: `${FAR_YEAR}-07-12`,
    });
    seedPromoUse({ codeId, devisId: quote.id, discountCents: 2500, label: `Devis ${quote.id}`, clientName: `Devis Code${width}` });

    await page.goto('/codes-promo');
    // The one use is held: the code reads « Épuisé » and sits behind the finished codes until the use is released.
    await page.getByText(/^Afficher les terminés/).click();
    const card = page.locator('div.MuiCard-root', { hasText: code });
    await expect(card.getByText('Épuisé')).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('1 / 1 utilisations')).toBeVisible();
    await card.getByRole('button', { name: 'Voir les utilisations' }).click();
    const uses = page.getByRole('dialog').filter({ hasText: `Utilisations de ${code}` });
    await expect(uses.getByText('Retenue')).toBeVisible();
    await expect(uses.getByRole('button', { name: 'Libérer' })).toBeVisible();
    await shoot(page, `pay-promo-use-${width}`);

    await uses.getByRole('button', { name: 'Libérer' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'Libérer ce code ?' });
    await expect(confirm).toBeVisible();
    await shoot(page, `pay-promo-use-dialog-${width}`);
    await confirm.getByRole('button', { name: 'Libérer' }).click();

    await expect(page.getByText('Utilisation libérée.')).toBeVisible();
    await expect(uses.getByText('Libérée')).toBeVisible();
    await expect(uses.getByRole('button', { name: 'Libérer' })).toHaveCount(0);
    await shoot(page, `pay-promo-use-released-${width}`);
    // On a phone the toast sits over the dialog's « Fermer »: dismissed first (the dialog hides it from the role tree, hence the class).
    await page.locator('.MuiAlert-root button').click();
    await uses.getByRole('button', { name: 'Fermer' }).click();
    await expect(card.getByText('0 / 1 utilisations')).toBeVisible();
    await expect(card.getByText('Actif')).toBeVisible();
  });
}
