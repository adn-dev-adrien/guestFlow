// @ts-check
// specs/payments/complement-payment-request.md rule 7 — a stay whose balance is already requested (an open balance link) gets an option added: the save asks
// « Ajouter au complément » (first, the default) or « Ajouter au solde ». The first one leaves the balance and its link untouched and puts the option in the arrival
// complement. The open link is loaded straight into the table (no provider is called), as the ledger spec loads its amounts.
import { test, expect } from '@playwright/test';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { cancelSeededPaymentLink, seedOpenPaymentLink, seedPerPersonOption } from '../../fixtures/dbSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';
import { API_TIMEOUT } from '../../clientUrl.js';

const SHOTS = '/private/tmp/claude-501/s/670039653993/scratchpad/shots';
const OPTION_TITLE = 'E2E Peignoirs';

// A screenshot taken mid-transition shows the dialog half faded: wait for the finite CSS transitions to end.
const shoot = async (page, name, options = {}) => {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, ...options });
};
const optionCard = (page) => page.locator('.MuiCard-root').filter({ hasText: 'Options et ressources' }).first()
  .locator('.MuiCard-root').filter({ hasText: OPTION_TITLE }).last();
const saveButton = (page) => page.getByRole('button', { name: 'Enregistrer', exact: true });

const stored = async (page, id) => (await page.request.get(`/api/reservations/${id}`, { timeout: API_TIMEOUT })).json();

const seededLinks = [];
test.afterEach(() => { while (seededLinks.length) cancelSeededPaymentLink(seededLinks.pop()); });

for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`at ${width} px: an option added after the balance was requested goes to the complement, the balance stays`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    const property = await createProperty({ name: `E2E solde demandé ${width}` });
    const client = await createClient({ firstName: 'Solde', lastName: `Demande${width}`, email: 'solde@example.com' });
    seedPerPersonOption({ propertyId: property.id, title: OPTION_TITLE, price: 15 });
    const reservation = await createReservation({
      propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-05-${width === 1280 ? '04' : '11'}`, endDate: `${FAR_YEAR}-05-${width === 1280 ? '06' : '13'}`, adults: 2,
    });
    const before = await stored(page, reservation.id);
    expect(before.balanceAmount).toBeGreaterThan(0);
    seededLinks.push(seedOpenPaymentLink({ reservationId: reservation.id, type: 'balance', amountCents: Math.round(before.balanceAmount * 100) }));

    await page.goto(`/reservations/${reservation.id}`);
    await expect(page.getByTestId('ledger')).toBeVisible({ timeout: 15_000 });
    await optionCard(page).locator('input[role="switch"]:not([aria-label="Forcer en complément"])').check();
    await saveButton(page).click();

    const dialog = page.getByRole('dialog').filter({ hasText: 'Solde déjà demandé' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/est déjà demandé/)).toBeVisible();
    const choices = dialog.getByRole('button');
    await expect(choices.first()).toHaveText(/Annuler|Ajouter/);
    await expect(dialog.getByRole('button', { name: 'Ajouter au complément' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Ajouter au solde' })).toBeVisible();
    await shoot(page, `pay-balance-raise-dialog-${width}`);

    await Promise.all([
      page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().includes(`/api/reservations/${reservation.id}`) && res.ok()),
      dialog.getByRole('button', { name: 'Ajouter au complément' }).click(),
    ]);
    await expect(dialog).toHaveCount(0);

    const after = await stored(page, reservation.id);
    expect(after.balanceAmount).toBe(before.balanceAmount);
    // The save leaves the fiche for the planning: it is reopened to read the ledger.
    await page.waitForURL((url) => !url.pathname.startsWith('/reservations/'));
    await page.goto(`/reservations/${reservation.id}`);
    await expect(page.locator('[data-row="complement"]')).toContainText("Complément d'arrivée", { timeout: 15_000 });
    await expect(page.locator('[data-row="balance"]')).toContainText(String(before.balanceAmount).replace('.', ','));
    await expect(optionCard(page).getByRole('switch', { name: 'Forcer en complément' })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shoot(page, `pay-balance-raise-saved-${width}`, { fullPage: true });
  });
}
