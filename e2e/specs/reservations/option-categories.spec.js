// @ts-check
// specs/options/option-categories.md §7 + specs/reservations/reservation-fiche-declutter.md rules 1-5 — the options of a stored reservation, rendered by the real app
// against the real API: what is taken, and one button for the rest (the categories keep their title once it is unfolded).
//
// Unit tests can't prove this: the sections depend on the server's `optionGroups` payload, and the
// rule that matters (an enabled option stays visible while its category is collapsed) is only
// meaningful across a save + reload. The « Boissons » and « Restauration » catalogue is seeded here:
// the core no longer ships one (specs/plugins/plugins-phase-p-productisation.md rule 12).
import { test, expect, request as pwRequest } from '@playwright/test';
import path from 'path';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { seedCateringOptions } from '../../fixtures/dbSeed.js';
import { CLIENT_URL, API_TIMEOUT } from '../../clientUrl.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

const STORAGE_STATE = path.join(process.cwd(), 'e2e', '.auth', 'admin.json');

/**
 * Attach the breakfast option to a property. `seedCateringOptions` links the catalogue articles, but
 * « Petit déjeuner » is not one of them — on a property created by this spec it would simply be
 * absent, and rule 9bis would have nothing to prove.
 */
async function linkBreakfastOption(propertyId) {
  const ctx = await pwRequest.newContext({ baseURL: CLIENT_URL, storageState: STORAGE_STATE, timeout: API_TIMEOUT });
  try {
    const list = await (await ctx.get('/api/options')).json();
    const ids = list.filter((o) => (o.propertyIds || []).includes(propertyId)).map((o) => o.id);
    const breakfast = list.find((o) => o.autoOptionType === 'breakfast');
    if (breakfast && !ids.includes(breakfast.id)) ids.push(breakfast.id);
    const res = await ctx.put(`/api/properties/${propertyId}/options`, { data: { optionIds: ids } });
    if (!res.ok()) throw new Error(`linkBreakfastOption failed: ${res.status()} ${await res.text()}`);
  } finally {
    await ctx.dispose();
  }
}

const MORE = /^Voir (les \d+ (autres|options)|l’autre|l’option)$/;

// Every locator is scoped to the « Options et ressources » card: an enabled option's title also
// appears in the pricing side panel, so a page-wide getByText would match twice.
const extras = (page) => page.locator('.MuiCard-root').filter({ hasText: 'Options et ressources' }).first();
// `.last()` = the innermost matching card (ancestors come first in document order).
const optionCard = (page, title) => extras(page).locator('.MuiCard-root').filter({ hasText: title }).last();

async function openFiche(page, { withBreakfast = false } = {}) {
  const property = await createProperty({ name: 'E2E option-categories villa' });
  seedCateringOptions(property.id);
  if (withBreakfast) await linkBreakfastOption(property.id);
  const client = await createClient({ firstName: 'Test', lastName: 'OptionCategories' });
  const reservation = await createReservation({
    propertyId: property.id,
    clientId: client.id,
    // Far-future window so the date range never collides with another spec's seed.
    startDate: `${FAR_YEAR}-11-04`,
    endDate: `${FAR_YEAR}-11-07`,
    adults: 2,
  });
  // `?from=` mirrors how the app links to a fiche, and gives the post-save `navigate(from)` a real
  // destination — without it the save does `navigate(-1)`, which lands on about:blank here.
  await page.goto(`/reservations/${reservation.id}?from=${encodeURIComponent('/reservations')}`);
  await expect(page.getByText('Options et ressources', { exact: true })).toBeVisible({ timeout: 10_000 });
  return reservation;
}

test('a stored reservation with nothing taken shows one button and no article', async ({ page }) => {
  await openFiche(page);

  await expect(page.getByRole('button', { name: /^Catégorie / })).toHaveCount(0);
  await expect(extras(page).getByText('Champagne - bouteille 75cl')).toHaveCount(0);
  await expect(extras(page).getByText('Planche S — 1-2 pers. (Apéro Solo/Duo)')).toHaveCount(0);
  const more = extras(page).getByRole('button', { name: /^Voir les \d+ options$/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(extras(page).getByText('Options personnalisées')).toHaveCount(0);
  await expect(extras(page).getByRole('button', { name: 'Ajouter une ligne' })).toBeVisible();
});

test('the button unfolds every category in order and « Réduire » folds it back', async ({ page }) => {
  await openFiche(page);
  await extras(page).getByRole('button', { name: MORE }).click();

  const unfolded = extras(page).getByRole('button', { name: 'Réduire' });
  await expect(unfolded).toHaveAttribute('aria-expanded', 'true');
  await expect(extras(page).getByRole('heading', { name: 'Boissons' })).toBeVisible();
  await expect(extras(page).getByRole('heading', { name: 'Restauration' })).toBeVisible();
  await expect(extras(page).getByText('Champagne - bouteille 75cl')).toBeVisible();
  await expect(extras(page).getByText('Planche S — 1-2 pers. (Apéro Solo/Duo)')).toBeVisible();

  await unfolded.click();
  await expect(extras(page).getByText('Champagne - bouteille 75cl')).toHaveCount(0);
});

test('enabled articles stay in view after a save + reload, the rest behind « Voir les N autres »', async ({ page }) => {
  // THE behaviour this feature keeps (spec §3 rule 9, then the declutter spec rule 1): a fold never hides a line the guest is billed for.
  const reservation = await openFiche(page);

  await extras(page).getByRole('button', { name: MORE }).click();
  // An off option card carries exactly one switch — the activation one (the « Compl. » switch only
  // appears once it's on).
  await optionCard(page, 'Champagne - bouteille 75cl').getByRole('switch').first().check();
  await optionCard(page, 'Jus de pomme 1L').getByRole('switch').first().check();

  // Saving leaves the fiche, so wait on the write itself rather than on a still-mounted element.
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT'
    && r.url().includes(`/api/reservations/${reservation.id}`)
    && r.ok());
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await saved;
  // Let the app's own post-save redirect land first, or it interrupts our navigation.
  await page.waitForURL('**/reservations');

  await page.goto(`/reservations/${reservation.id}`);
  await expect(page.getByText('Options et ressources', { exact: true })).toBeVisible({ timeout: 10_000 });

  await expect(extras(page).getByText('Champagne - bouteille 75cl')).toBeVisible();
  await expect(extras(page).getByText('Jus de pomme 1L')).toBeVisible();
  await expect(extras(page).getByText('Mad Max 75cl - 5,5°')).toHaveCount(0);
  await expect(extras(page).getByRole('button', { name: /^Voir les \d+ autres$/ })).toHaveAttribute('aria-expanded', 'false');
});

test('« Petit déjeuner », flagged always visible, sits behind the button on a stored reservation', async ({ page }) => {
  // specs/reservations/reservation-fiche-declutter.md rule 2: the always-visible options fold with the rest on a stored reservation.
  await openFiche(page, { withBreakfast: true });

  await expect(extras(page).getByText('Petit déjeuner')).toHaveCount(0);
  await extras(page).getByRole('button', { name: MORE }).click();
  await expect(extras(page).getByText('Petit déjeuner')).toBeVisible();
  await expect(optionCard(page, 'Petit déjeuner').getByRole('switch').first()).not.toBeChecked();
});

test('mobile: the button is a ≥44px tap target and the page never scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFiche(page);

  const more = extras(page).getByRole('button', { name: MORE });
  const box = await more.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

  await more.click();
  await expect(extras(page).getByRole('button', { name: 'Réduire' })).toHaveAttribute('aria-expanded', 'true');

  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflows).toBe(false);
});
