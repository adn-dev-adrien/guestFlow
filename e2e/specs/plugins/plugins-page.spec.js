// @ts-check
// plugins/plugins-page — specs/plugins/plugins-list-detail.md (list and plugin pages) over plugins-phase-0-foundation.md §3.B, §3.D, §3.E.
// Drives the Plugins pages against the real server and checks that an inactive plugin leaves no
// trace. Only Google Agenda is switched off: no other spec depends on it, so the suite can keep
// running in parallel locally. The seed installs every catalogue plugin active (seed-e2e.js); the
// last step puts Google Agenda back in that state.
import { test, expect } from '../../fixtures/test.js';

const GOOGLE = 'Google Agenda';
const GOOGLE_PAGE = '/parametres/plugins/google-calendar';
const list = (page) => page.getByRole('navigation', { name: 'Plugins installés' });
const row = (page, name) => list(page).getByRole('link', { name: new RegExp(name) });
const detail = (page, name) => page.getByRole('region', { name });
const plusActions = (page) => page.getByRole('button', { name: /Plus d’actions/ });

test.describe.configure({ mode: 'serial' });

test('the seeded database has every catalogue plugin installed and active, grouped by theme', async ({ page }) => {
  await page.goto('/parametres/plugins');
  await expect(list(page).getByRole('link')).toHaveCount(22);
  for (const theme of ['Canaux de vente', 'Paiement et assurance', 'Séjour', 'Calendrier et tarifs']) {
    await expect(list(page).getByRole('heading', { name: theme })).toBeVisible();
  }
  // The E2E database has no Google connection: the row says what is missing.
  await expect(row(page, GOOGLE).getByText('À configurer', { exact: true })).toBeVisible();
  await page.goto('/parametres/plugins/ajouter');
  await expect(page.getByText('Tous les plugins sont installés.')).toBeVisible();
});

test('deactivating Google Agenda removes its section and its API, activating brings them back', async ({ page, request }) => {
  await page.goto(GOOGLE_PAGE);
  await expect(page.getByText('Synchronisation Google Agenda')).toBeVisible({ timeout: 10_000 });

  await page.getByRole('switch', { name: 'Actif' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Désactiver' }).click();
  await expect(row(page, GOOGLE).getByText('Désactivé', { exact: true })).toBeVisible();
  await expect(page.getByText('Synchronisation Google Agenda')).toHaveCount(0);

  const off = await request.get('/api/google-calendar/status');
  expect(off.status()).toBe(404);
  expect(await off.json()).toEqual({ error: 'PLUGIN_INACTIVE', plugin: 'google-calendar' });

  await page.getByRole('switch', { name: 'Actif' }).click();
  await expect(page.getByText('Synchronisation Google Agenda')).toBeVisible({ timeout: 10_000 });
  expect((await request.get('/api/google-calendar/status')).status()).toBe(200);
});

// specs/plugins/plugins-list-detail.md rules 6 and 15 — « Désinstaller » goes through one dialog, the toast offers « Voir », and
// installing lands on the plugin's own page.
test('uninstall asks in a dialog, moves the plugin to « Ajouter un plugin », and it installs back onto its page', async ({ page }) => {
  await page.goto(GOOGLE_PAGE);
  await plusActions(page).click();
  await page.getByRole('menuitem', { name: 'Désinstaller…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Garder' }).click();
  await expect(row(page, GOOGLE)).toBeVisible();

  await plusActions(page).click();
  await page.getByRole('menuitem', { name: 'Désinstaller…' }).click();
  const dialog = page.getByRole('dialog', { name: `Désinstaller ${GOOGLE} ?` });
  await expect(dialog.getByText('Il retourne dans les plugins à ajouter ; ses réglages et ses données sont gardés, le réinstaller remet tout en place.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Désinstaller' }).click();

  await expect(page.getByText(`${GOOGLE} désinstallé. Il reste à ajouter.`)).toBeVisible();
  await expect(list(page).getByRole('link')).toHaveCount(21);
  await page.getByRole('button', { name: 'Voir' }).click();
  await expect(page).toHaveURL(/\/parametres\/plugins\/ajouter$/);
  await page.locator('#plugin-google-calendar').getByRole('button', { name: 'Installer' }).click();

  await expect(page).toHaveURL(new RegExp(`${GOOGLE_PAGE}$`));
  await expect(detail(page, GOOGLE)).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Actif' })).toBeChecked();
  await expect(list(page).getByRole('link')).toHaveCount(22);
});

test('the SAS cannot be deactivated while a reception account is active', async ({ page }) => {
  await page.goto('/parametres/plugins/sas');
  await expect(page.getByRole('switch', { name: 'Actif' })).toBeDisabled();
  await expect(page.getByText('1 compte Accueil actif : changer son rôle dans Utilisateurs d’abord.')).toBeVisible();
});

// specs/plugins/plugins-list-detail.md rule 2 — every address of the former Intégrations page leads to the plugin page.
for (const [from, to] of [
  ['/settings/integrations?tab=neat', /\/parametres\/plugins\/neat$/],
  ['/settings/integrations#plugin-weather-alerts', /\/parametres\/plugins\/weather-alerts$/],
  ['/settings/integrations?google=connected', /\/parametres\/plugins\/google-calendar\?google=connected$/],
  ['/settings/integrations', /\/parametres\/plugins$/],
]) {
  test(`${from} redirects to the plugin page`, async ({ page }) => {
    await page.goto(from);
    await expect(page).toHaveURL(to);
  });
}

test('a plugin with a settings page of its own links to it', async ({ page }) => {
  await page.goto('/parametres/plugins/linen');
  await page.getByRole('link', { name: /Ouvrir les réglages/ }).click();
  await expect(page).toHaveURL(/\/parametres\/stock-blanchisserie/);
});

test('Ressources à l’heure shows its reminder hour and links to its options page', async ({ page }) => {
  await page.goto('/parametres/plugins/hourly-resources');
  await expect(detail(page, /Ressources à l’heure/).getByLabel('Heure du rappel d’allumage la veille')).toBeVisible();
  await expect(page.getByRole('link', { name: /Ouvrir les réglages/ })).toHaveAttribute('href', /options-ressources/);
});

test('on a desktop the list scrolls on its own beside the plugin page; on a phone no line is current on the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto('/parametres/plugins/neat');
  const column = await list(page).evaluate((el) => { const c = getComputedStyle(el.parentElement.parentElement); return [c.position, c.overflowY]; });
  expect(column).toEqual(['sticky', 'auto']);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/parametres/plugins');
  await expect(list(page).getByRole('link').first()).toBeVisible();
  await expect(list(page).locator('[aria-current]')).toHaveCount(0);
});

test('on a phone the list and a plugin page fit the screen, the back arrow returns to the list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/parametres/plugins');
  await row(page, 'Neat').click();
  await expect(page).toHaveURL(/\/parametres\/plugins\/neat$/);
  await expect(detail(page, /Neat/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.getByRole('button', { name: /Retour/ }).first().click();
  await expect(page).toHaveURL(/\/parametres\/plugins$/);
});

test('the Plugins entry sits in the Paramètres submenu', async ({ page }) => {
  await page.goto('/parametres/plugins');
  const nav = page.getByRole('navigation').first().or(page.locator('.MuiDrawer-root').first());
  await expect(nav.getByRole('link', { name: 'Plugins', exact: true }).first()).toBeVisible();
});

// specs/plugins/plugins-phase-1-sdk.md rules 12, 21 and 24 — a plugin module's data goes with it when asked,
// and a reinstall starts empty. Météo: no other spec depends on its data.
test('uninstalling Météo with « Effacer aussi ses données » erases its key; the reinstall starts empty', async ({ page, request }) => {
  const saved = await request.put('/api/plugins/weather-alerts/settings', { data: { apiKey: 'e2e-key' } });
  expect(await saved.json()).toEqual({ apiKeySet: true });

  await page.goto('/parametres/plugins/weather-alerts');
  await plusActions(page).click();
  await page.getByRole('menuitem', { name: 'Désinstaller…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Effacer aussi ses données' }).check();
  await expect(dialog.getByText('Seront effacés : la clé Météo-France. C’est définitif.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Désinstaller et effacer' }).click();

  await page.goto('/parametres/plugins/ajouter');
  await page.locator('#plugin-weather-alerts').getByRole('button', { name: 'Installer' }).click();
  await expect(page).toHaveURL(/\/parametres\/plugins\/weather-alerts$/);
  expect(await (await request.get('/api/plugins/weather-alerts/settings')).json()).toEqual({ apiKeySet: false });
});
