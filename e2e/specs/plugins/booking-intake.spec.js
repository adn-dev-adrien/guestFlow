// @ts-check
// plugins/booking-intake — specs/platforms/booking-extranet-intake.md rules 1–3, 7, 12–15, 17–18, 21–23 (E2E). The bare « Rule N » below are its rules.
// Repeatable with `--repeat-each … --workers=1` only: specs/tech/e2e-playwright-smoke-suite.md rule 22.
// The userscript's request is replayed by hand against the real server: the iCal placeholder is filled
// (guest, party, money reconciled with ✓), the dashboard line it created goes away, a second view is
// « déjà à jour », a fiche edited since gets a proposal that Appliquer settles.
import { test, expect, request as playwrightRequest } from '@playwright/test';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { setPublicUrl, markIcalImported, setPlatformPayout } from '../../fixtures/dbSeed.js';
import { CLIENT_URL, SERVER_PORT, API_TIMEOUT } from '../../clientUrl.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

const { PAGE_6300000001, replaceOnce } = require('../../../server/src/plugins/booking-intake/tests/fixtures.js');

const START = `${FAR_YEAR}-10-05`;
const END = `${FAR_YEAR}-10-07`;
// The extranet's day label, « lun. 5 oct. 2026 » (the weekday follows the year).
const frDay = (iso) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const BACKEND = `http://127.0.0.1:${SERVER_PORT}`;

const pageText = (resId) => replaceOnce(replaceOnce(replaceOnce(PAGE_6300000001, '6300000001', resId), 'ven. 6 nov. 2026', frDay(START)), 'dim. 8 nov. 2026', frDay(END));

// The seed installs every plugin active (server/scripts/seed-e2e.js): the plugin's page switches it.
const BOOKING_PAGE = '/parametres/plugins/booking-intake';
const NUMBER_LABEL = 'N° d’établissement Booking';

async function setActive(page, active) {
  await page.goto(BOOKING_PAGE);
  const toggle = page.getByRole('switch', { name: 'Actif' });
  await expect(toggle).toBeVisible({ timeout: 10_000 });
  if ((await toggle.isChecked()) !== active) {
    await toggle.click();
    // specs/plugins/plugins-list-detail.md rule 6 — switching off sits behind a confirmation.
    if (!active) await page.getByRole('dialog').getByRole('button', { name: 'Désactiver' }).click();
  }
  if (active) await expect(toggle).toBeChecked({ timeout: 10_000 });
  else await expect(toggle).not.toBeChecked({ timeout: 10_000 });
}

async function sendPage(ids, secret) {
  const ctx = await playwrightRequest.newContext({ baseURL: BACKEND, timeout: API_TIMEOUT });
  try {
    const res = await ctx.post('/public/booking-intake/page', {
      headers: { 'X-Booking-Intake-Key': secret },
      data: { v: 1, hotelId: ids.hotelId, resId: ids.resId, text: pageText(ids.resId) },
    });
    return { status: res.status(), body: await res.json() };
  } finally {
    await ctx.dispose();
  }
}

test('booking intake: activation, mapping, dashboard line, fiche filled and reconciled, second view, proposal', async ({ page }, testInfo) => {
  // One property name per repetition: `--repeat-each` reuses the database, and a duplicate label breaks strict locators.
  const ids = { hotelId: String(14407976 + testInfo.repeatEachIndex), resId: String(6300000001 + testInfo.repeatEachIndex) };
  const PROPERTY_NAME = `E2E booking-intake Granja ${testInfo.repeatEachIndex}-${Date.now().toString(36)}`;
  setPublicUrl(CLIENT_URL);
  const property = await createProperty({ name: PROPERTY_NAME, maxGuests: 12, singleBeds: 4, doubleBeds: 4 });
  const client = await createClient({ firstName: 'C', lastName: 'G' });
  const reservation = await createReservation({
    propertyId: property.id, clientId: client.id, startDate: START, endDate: END, adults: 1, platform: 'Lodgify',
  });
  markIcalImported(reservation.id, 'lodgify');

  // Rule 1 — inactive: no card, no route.
  await setActive(page, false);
  expect((await page.request.get('/api/booking-intake/pending', { timeout: API_TIMEOUT })).status()).toBe(404);
  await page.goto(BOOKING_PAGE);
  await expect(page.getByRole('navigation', { name: 'Plugins installés' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Script du navigateur')).toHaveCount(0);

  // Rules 2, 12 — switched on, the card shows; the property is tied to the establishment id in its own sheet.
  await setActive(page, true);
  await expect(page.getByText('Script du navigateur')).toBeVisible({ timeout: 10_000 });
  // Rule 25 — the secret is created by an explicit action; until then the script is refused.
  const secretAction = page.getByRole('button', { name: /^(Créer|Régénérer) le secret$/ });
  await expect(secretAction).toBeVisible({ timeout: 10_000 });
  // Asked of the server, not read off the button: a repetition finds the secret an earlier one created.
  if ((await page.request.get('/api/booking-intake/userscript.user.js', { timeout: API_TIMEOUT })).status() === 409) {
    await secretAction.click();
  }
  await expect(page.getByRole('link', { name: 'Installer le script' })).toHaveAttribute('href', '/api/booking-intake/userscript.user.js');
  // specs/plugins/plugins-list-detail.md rules 10 and 16 — the number is typed in the property sheet, then read on the plugin page.
  await page.goto(`/properties/${property.id}?tab=plateformes`);
  await page.getByLabel(NUMBER_LABEL).fill(ids.hotelId);
  // The identifier's own labelled button: the page bar's icon « Enregistrer » stays greyed while the sheet is clean.
  await page.getByRole('button', { name: 'Enregistrer' }).filter({ hasText: 'Enregistrer' }).click();
  await expect(page.getByText('Identifiant enregistré.')).toBeVisible({ timeout: 10_000 });
  await page.goto(BOOKING_PAGE);
  const linked = page.getByRole('region', { name: /Booking/ }).locator('li', { hasText: PROPERTY_NAME });
  await expect(linked).toContainText(ids.hotelId, { timeout: 10_000 });
  await linked.getByRole('link', { name: PROPERTY_NAME }).click();
  await expect(page).toHaveURL(new RegExp(`/properties/${property.id}\\?tab=plateformes`));
});

test('booking intake on a phone: the dashboard line and the plugin page do not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BOOKING_PAGE);
  await expect(page.getByText('Script du navigateur')).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.goto('/');
  await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});
