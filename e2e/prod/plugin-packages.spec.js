// @ts-check
// specs/plugins/plugins-phase-4-registry.md rule 19 — the production build served by the server, every plugin
// loaded from its package (rules 17–18): the app renders its plugin surfaces without a console error;
// a plugin installs from the test registry (rules 10–11, 13); an update restarts the instance and
// leaves a rollback (rules 13, 16, 20); a package that does not match the signed index is refused
// with nothing changed (rule 22).
const { test, expect } = require('@playwright/test');
const { bundled, next } = require('./registryVersions');

test.describe.configure({ mode: 'serial' });

function trackErrors(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

// specs/plugins/plugin-updates-signalled.md rules 8, 9: an installed plugin is a tile and its own page (a region
// named after it); a plugin to add is a card of « Ajouter un plugin ».
const list = (page) => page.getByRole('navigation', { name: 'Plugins installés' });
const line = (page, name) => list(page).getByRole('link', { name: new RegExp(`^${name}`) });
const tile = (page, name) => list(page).getByRole('listitem').filter({ has: page.getByRole('link', { name: new RegExp(`^${name}`) }) });
const detail = (page, name) => page.getByRole('region', { name, exact: true });
const card = (page, name) => page.locator('.MuiCard-root').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) });

test('rule 19: the app renders with plugins loaded from their bundles, without a console error', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  await page.goto('/planning');
  await expect(page.getByRole('heading', { name: 'Planning' })).toBeVisible();
  await page.goto('/parametres/recettes');
  await expect(page.getByRole('heading', { name: 'Recettes tarifaires' })).toBeVisible();
  await page.goto('/parametres/plugins');
  await expect(line(page, 'Vigilance Météo-France')).toBeVisible();
  const entries = await (await page.request.get('/plugin-assets/entries.json')).json();
  expect(entries.map((e) => e.id)).toContain('tariff-recipes');
  expect(entries.map((e) => e.id)).not.toContain('linen');
  expect(errors).toEqual([]);
});

test('rules 10, 11, 13: a plugin installs from the registry, and its page renders after the reload', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/parametres/plugins');
  await page.getByRole('button', { name: 'Ajouter un plugin' }).click();
  const linen = card(page, 'Linge et blanchisserie');
  await expect(linen.getByText(next('linen'))).toBeVisible();
  await linen.getByRole('button', { name: 'Installer' }).click();
  await page.waitForLoadState('load');
  // Rule 15: the install lands on the page of the plugin, switched on.
  await expect(detail(page, 'Linge et blanchisserie').getByRole('switch', { name: 'Actif' })).toBeChecked();
  await expect(detail(page, 'Linge et blanchisserie').getByText(next('linen'))).toBeVisible();
  await page.goto('/parametres/stock-blanchisserie');
  await expect(page.getByText('Parures de lit')).toBeVisible();
  expect(errors).toEqual([]);
});

// specs/plugins/plugin-updates-signalled.md rules 1-3, 10.
// specs/plugins/plugins-phase-4-registry.md
test('rules 13, 16, 20: an update from the panel shows its notes, restarts the instance and offers the rollback', async ({ page }) => {
  await page.goto('/parametres/plugins/weather-alerts');
  await page.getByRole('button', { name: /^\d+ mises? à jour$/ }).click();
  const panel = page.getByRole('dialog', { name: 'Mises à jour' });
  await panel.getByRole('button', { name: 'Nouveautés : Vigilance Météo-France' }).click();
  await expect(panel.getByText('L’alerte orange est rappelée la veille de l’arrivée.')).toBeVisible();
  await panel.getByRole('button', { name: 'Mettre à jour Vigilance Météo-France' }).click();
  await expect(page.getByText('Redémarrage en cours')).toBeVisible();
  await expect(page.getByText(`Vigilance Météo-France mis à jour en ${next('weather-alerts')}`)).toBeVisible({ timeout: 45_000 });
  const weather = detail(page, 'Vigilance Météo-France');
  await expect(weather.getByRole('heading', { name: `Vigilance Météo-France${next('weather-alerts')}` })).toBeVisible();
  await weather.getByRole('button', { name: /Plus d’actions/ }).click();
  await expect(page.getByRole('menuitem', { name: `Revenir à la version ${bundled('weather-alerts')}` })).toBeVisible();
});

// specs/plugins/plugin-updates-signalled.md
test('rules 8, 10: an update from its tile comes back to the tiles with the new version', async ({ page }) => {
  await page.goto('/parametres/plugins');
  await tile(page, 'Google Agenda').getByRole('button', { name: 'Mettre à jour Google Agenda' }).click();
  await expect(page.getByText(`Google Agenda mis à jour en ${next('google-calendar')}`)).toBeVisible({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/parametres\/plugins$/);
  await expect(line(page, 'Google Agenda')).toContainText(next('google-calendar'));
  await expect(tile(page, 'Google Agenda').getByRole('button', { name: /Mettre à jour/ })).toHaveCount(0);
});

// specs/plugins/plugins-phase-4-registry.md
test('rule 22: a package that does not match its signature is refused, nothing changes', async ({ page }) => {
  await page.goto('/parametres/plugins');
  await tile(page, 'Vacances scolaires').getByRole('button', { name: 'Mettre à jour Vacances scolaires' }).click();
  await expect(tile(page, 'Vacances scolaires').getByRole('alert')).toHaveText('Le paquet reçu ne correspond pas à sa signature — rien n’a été modifié.');
  await expect(line(page, 'Vacances scolaires')).toContainText(bundled('school-holidays'));
});
