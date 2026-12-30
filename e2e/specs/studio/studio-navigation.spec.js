// @ts-check
// Studio — the side navigation and the old addresses. Characterization written on the Studio as it was before
// specs/guest-app/guest-app-studio-subject-interface.md (« Regression guard », §7): the sidebar « Lieux » lists the lodgings
// then the bath, a place left out of the app stays listed but greyed « Hors application » (rule 15), the screens of the
// place chosen follow, then the shared settings; « Réglages › Mon bain » of an earlier release lands on the bath's Modules
// (rule 16: the old addresses keep leading to their screen). Green today, green after the refactor with only the addresses
// changed (e2e/fixtures/studioRoutes.js). It reaches the Studio built afresh by e2e/global-setup.js and names no address
// itself (specs/tech/e2e-playwright-smoke-suite.md rule 24).
import { test, expect } from '../../fixtures/test.js';
import { createStudioBath, createStudioLodging } from '../../fixtures/studioSeed';
import { lodgingModules, bathModules, legacyBathSettings } from '../../fixtures/studioRoutes';
import { sidebar, waitForScreen } from '../../fixtures/studioPage';

const TAG = Date.now().toString(36);
let counter = 0;
const uniqueName = (label) => `Studio nav ${label} ${TAG}${counter++}`;

/** The names of the « Lieux » list, in the order they are drawn. */
const placeNames = (page) => sidebar(page).getByRole('list', { name: 'Lieux' }).getByRole('button')
  .evaluateAll((els) => els.map((el) => el.textContent || ''));

test('« Lieux » lists the lodgings, then the bath; the place chosen shows its own screens, then the shared settings', async ({ page }) => {
  const lodging = await createStudioLodging(uniqueName('gite'));
  const bath = await createStudioBath(uniqueName('bain'));
  await page.goto(lodgingModules(lodging.id));
  await waitForScreen(page, 'Modules');
  // The list is read once: wait until the bath is in it.
  await expect(sidebar(page).getByRole('list', { name: 'Lieux' }).getByRole('button', { name: new RegExp(bath.name) })).toBeVisible();

  const names = await placeNames(page);
  const at = (name) => names.findIndex((n) => n.includes(name));
  expect(at(lodging.name)).toBeGreaterThanOrEqual(0);
  expect(at(bath.name)).toBeGreaterThan(at(lodging.name));
  // Every lodging comes before every bath: the first bath is after the last lodging of the list.
  const lastLodging = Math.max(...names.map((n, i) => (n.includes('Studio nav') && n.includes(' gite ') ? i : -1)));
  expect(at(bath.name)).toBeGreaterThan(lastLodging);

  const screens = sidebar(page).getByRole('list', { name: `Écrans de ${lodging.name}` });
  await expect(screens.getByRole('button')).toHaveText(['Modules', 'Infos du logement', 'Livret', 'Boutique', 'Domotique', 'Couchages']);
  await expect(sidebar(page).getByRole('list', { name: 'Réglages' }).getByRole('button')).toHaveText(['Service', 'Pratique', 'Le domaine', 'Application', 'Recharge VE', 'Photos']);

  await sidebar(page).getByRole('list', { name: 'Lieux' }).getByRole('button', { name: new RegExp(bath.name) }).click();
  await expect(sidebar(page).getByRole('list', { name: `Écrans de ${bath.name}` }).getByRole('button')).toHaveText(['Modules', 'Infos du bain', 'Livret']);
  await expect(page).toHaveURL(new RegExp(`/${bath.id}/modules$`));
  await waitForScreen(page, 'Modules');
});

test('a lodging or a bath left out of the app stays listed, greyed « Hors application »', async ({ page }) => {
  const lodging = await createStudioLodging(uniqueName('horsgite'), { enabled: false });
  const bath = await createStudioBath(uniqueName('horsbain'), { enabled: false });
  const onLodging = await createStudioLodging(uniqueName('engite'));
  await page.goto(lodgingModules(onLodging.id));
  await waitForScreen(page, 'Modules');
  const places = sidebar(page).getByRole('list', { name: 'Lieux' });
  await expect(places.getByRole('button', { name: new RegExp(`${lodging.name}\\s*Hors application`) })).toBeVisible();
  await expect(places.getByRole('button', { name: new RegExp(`${bath.name}\\s*Hors application`) })).toBeVisible();
  await expect(places.getByRole('button', { name: new RegExp(`${onLodging.name}\\s*Hors application`) })).toHaveCount(0);
  await expect(places.getByRole('button', { name: onLodging.name })).toHaveAttribute('aria-current', 'page');
});

test('« Réglages › Mon bain » of an earlier release leads to a bath\'s Modules', async ({ page }) => {
  await createStudioBath(uniqueName('ancien'));
  await page.goto(legacyBathSettings());
  await expect(page).toHaveURL(/\/bain\/\d+\/modules$/, { timeout: 15_000 });
  await waitForScreen(page, 'Modules');
  await expect(sidebar(page).getByRole('list', { name: /^Écrans de / }).getByRole('button', { name: 'Infos du bain' })).toBeVisible();
});

test('an address naming a lodging or a bath that is not there shows a way back, never a blank page', async ({ page }) => {
  await page.goto(lodgingModules(999999));
  await expect(page.getByText('Logement introuvable')).toBeVisible({ timeout: 15_000 });
  await page.goto(bathModules(999999));
  await expect(page.getByText('Bain introuvable')).toBeVisible({ timeout: 15_000 });
  await expect(sidebar(page)).toBeVisible();
});
