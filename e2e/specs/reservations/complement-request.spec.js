// @ts-check
// specs/payments/complement-payment-request.md rules 1, 2 — with a payment provider connected, the complement row of the ledger offers « Envoyer la demande de complément »
// for the option the operator put in the arrival complement. The stored connection marker makes the provider ready (as the bank-reconciliation specs do); its API
// address is a dead one in this suite (QONTO_API_BASE, playwright.config.js), so the link itself cannot be minted here: the click is answered by the provider's refusal,
// shown on the fiche, and no request is recorded. Minting, reuse, the mail and the paid effect are covered by the server unit tests. It runs in its own project
// (e2e/projects.js): a connected provider is global state.
import { test, expect } from '@playwright/test';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { clearBankSeed, seedBankCredits, seedPerPersonOption } from '../../fixtures/dbSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';
import { API_TIMEOUT } from '../../clientUrl.js';

const SHOTS = '/private/tmp/claude-501/s/670039653993/scratchpad/shots';
const OPTION_TITLE = 'E2E Bouquet';

const shoot = async (page, name, options = {}) => {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, ...options });
};
const optionCard = (page) => page.locator('.MuiCard-root').filter({ hasText: 'Options et ressources' }).first()
  .locator('.MuiCard-root').filter({ hasText: OPTION_TITLE }).last();

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => { seedBankCredits({ credits: [] }); });
test.afterAll(() => { clearBankSeed(); });

for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`at ${width} px: the complement row offers the request, the provider's refusal is shown and nothing is recorded`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    const property = await createProperty({ name: `E2E demande complément ${width}` });
    const client = await createClient({ firstName: 'Option', lastName: `Tardive${width}`, email: 'option@example.com' });
    seedPerPersonOption({ propertyId: property.id, title: OPTION_TITLE, price: 25 });
    const reservation = await createReservation({
      propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-04-${width === 1280 ? '06' : '13'}`, endDate: `${FAR_YEAR}-04-${width === 1280 ? '08' : '15'}`, adults: 2,
    });

    await page.goto(`/reservations/${reservation.id}`);
    await expect(page.getByTestId('ledger')).toBeVisible({ timeout: 15_000 });
    await optionCard(page).locator('input[role="switch"]:not([aria-label="Forcer en complément"])').check();
    await optionCard(page).getByRole('switch', { name: 'Forcer en complément' }).check();
    await Promise.all([
      page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().includes(`/api/reservations/${reservation.id}`) && res.ok()),
      page.getByRole('button', { name: 'Enregistrer', exact: true }).click(),
    ]);
    await page.waitForURL((url) => !url.pathname.startsWith('/reservations/'));

    await page.goto(`/reservations/${reservation.id}`);
    const row = page.locator('[data-row="complement"]');
    await expect(row).toContainText("Complément d'arrivée", { timeout: 15_000 });
    const request = row.getByRole('button', { name: 'Envoyer la demande de complément' });
    await expect(request).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await row.scrollIntoViewIfNeeded();
    await shoot(page, `pay-complement-request-${width}`);

    await request.click();
    await expect(page.locator('.MuiAlert-root').first()).toBeVisible({ timeout: 15_000 });
    await shoot(page, `pay-complement-request-refused-${width}`);
    const links = await (await page.request.get(`/api/reservations/${reservation.id}`, { timeout: API_TIMEOUT })).json();
    expect((links.paymentLinks || []).filter((l) => l.type === 'complement')).toEqual([]);
    await expect(request).toBeVisible();
  });
}
