// @ts-check
// plugins/domain-privatization — specs/reservations/domain-privatization.md rules 4, 5, 7 (party placed band by band, the gaps),
// 9 (an accepted privatization closes every property to everybody else), 10 (a devis blocks nothing; « Accepté » converts it),
// 24 (the sleeping counter under the page bar) and the cancellation edge case (every block lifts at once).
//
// It closes EVERY property of the establishment, so it runs in the serial `plugin-toggles` project (e2e/projects.js), never beside the
// specs that book dates. The window is built from today, inside the website's booking horizon (today + 1 year), at a distance no other
// spec books.
import { request as pwRequest } from '@playwright/test';
import { test, expect } from '../../fixtures/test.js';
import { createClient } from '../../fixtures/apiSeed.js';
import { SERVER_PORT, API_TIMEOUT } from '../../clientUrl.js';

test.describe.configure({ mode: 'serial' });

const BACKEND = `http://127.0.0.1:${SERVER_PORT}`;
const iso = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const START = iso(331);
const END = iso(334);

const rowOf = (page, name) => page.getByTestId('privatization-property-row').filter({ hasText: name });
const counter = (page) => page.getByTestId('sleeping-counter');

async function createLodging(request, name) {
  const res = await request.post('/api/properties', {
    data: {
      name, address: '1 rue de test', city: 'Cassis', postalCode: '13260', defaultCheckIn: '15:00', defaultCheckOut: '10:00',
      defaultCautionAmount: 0, basePrice: 100, capacityAdults: 4, capacityChildren: 0, maxGuests: 4, maxBabies: 1, singleBeds: 2, doubleBeds: 1,
    },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

// The website's availability of one property, with the public API key an admin copies from the settings.
async function blockedNights(request, key, propertyId) {
  const ctx = await pwRequest.newContext({ baseURL: BACKEND, timeout: API_TIMEOUT });
  try {
    const res = await ctx.get(`/public/v1/properties/${propertyId}/availability?from=${iso(329)}&to=${iso(336)}`, { headers: { 'X-API-Key': key } });
    expect(res.status()).toBe(200);
    return (await res.json()).data.blockedDates;
  } finally {
    await ctx.dispose();
  }
}

test('a privatization: placed band by band, accepted, it closes every property to the website and to a new fiche; cancelled, it frees them', async ({ page, request }) => {
  test.setTimeout(90_000);
  // Names sort first, the newest of a reused database before the older ones: the party is placed in name order, so it lands on this run's lead.
  const run = String(99_999_999_999_999 - Date.now());
  const leadName = `!E2E privatisation ${run} A lead`;
  const blockedName = `!E2E privatisation ${run} B closed`;
  const leadId = await createLodging(request, leadName);
  const blockedId = await createLodging(request, blockedName);
  const client = await createClient({ firstName: 'Camille', lastName: `Privat${run}` });
  const key = (await (await request.get('/api/settings/website-connection')).json()).apiKey;
  const nights = [START, iso(332), iso(333)];

  expect((await request.post('/api/plugins/domain-privatization/activate')).status()).toBe(200);
  expect(await blockedNights(request, key, blockedId)).toEqual([]);

  await page.goto('/devis');
  await page.getByRole('button', { name: 'Nouvelle privatisation' }).click();
  await expect(page.getByRole('heading', { name: 'Nouveau devis' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('textbox', { name: 'Logement' })).toHaveValue('Domaine entier');
  await expect(page.getByRole('heading', { name: 'Privatisation du domaine' })).toBeVisible();

  await page.getByLabel('Date d\'arrivée').fill(START);
  await page.getByLabel('Date de départ').fill(END);
  await page.getByLabel('Rechercher un client').fill(client.lastName);
  await page.getByRole('option', { name: new RegExp(client.lastName) }).first().click();
  await page.getByRole('textbox', { name: 'Adultes', exact: true }).first().fill('3');
  await page.getByRole('textbox', { name: /^Enfants · 2/ }).first().fill('1');
  await page.getByRole('textbox', { name: /^Bébés · moins/ }).first().fill('1');
  await page.keyboard.press('Tab');

  // Rule 5 — the party is placed on the properties in name order; rule 24 — the counter reads the server's placement.
  await expect(counter(page)).toContainText('Adultes 3/3');
  await expect(counter(page)).toContainText('Enfants 1/1');
  await expect(counter(page)).toContainText('Bébés 1/1');

  // The second property is closed to others, nobody sleeps there (rule 4).
  // The server re-proposes the placement when the set of occupied properties moves: wait for it, or it would answer the gap made below.
  const replaced = page.waitForResponse((res) => res.url().includes('/api/privatizations/placement'));
  await rowOf(page, blockedName).getByRole('switch', { name: 'Occupé' }).uncheck();
  await replaced;
  await expect(rowOf(page, blockedName).getByText('Bloqué seulement')).toBeVisible();

  // Rule 7 — one adult taken off a property leaves a gap, the counter says so; « Répartir automatiquement » fills it.
  await rowOf(page, leadName).getByRole('button', { name: 'Diminuer' }).first().click();
  await expect(counter(page)).toContainText('Adultes 2/3');
  await expect(counter(page).getByRole('button', { name: /Adultes 2\/3 — 1 adulte sans couchage/ })).toBeVisible();
  await expect(page.getByText('1 adulte sans couchage').first()).toBeVisible();
  await page.getByRole('button', { name: 'Répartir automatiquement' }).click();
  await expect(counter(page)).toContainText('Adultes 3/3');
  await expect(page.getByText(/Tout le monde est couché/)).toBeVisible();

  await page.getByRole('button', { name: 'Enregistrer le devis' }).click();
  await expect(page.getByRole('heading', { name: 'Modifier le devis' })).toBeVisible({ timeout: 15_000 });
  const devisId = new URL(page.url()).searchParams.get('devisId');
  expect(devisId).toBeTruthy();

  // Rule 10 — a devis blocks nothing.
  expect(await blockedNights(request, key, blockedId)).toEqual([]);

  // « Accepté » converts the devis into a reservation.
  await page.getByRole('combobox').filter({ hasText: 'Brouillon' }).click();
  await page.getByRole('option', { name: 'Accepté' }).click();
  await page.getByRole('button', { name: 'Convertir en réservation' }).click();
  await expect(page.getByRole('heading', { name: 'Modifier la réservation' })).toBeVisible({ timeout: 15_000 });
  const reservationId = Number(new URL(page.url()).pathname.split('/').pop());
  expect((await (await request.get(`/api/devis/${devisId}`)).json()).status).toBe('converted');

  // Rule 9 — the property nobody sleeps in is closed on the website for every night of the event, and a new fiche there is refused.
  expect(await blockedNights(request, key, blockedId)).toEqual(nights);
  const client2 = await createClient({ firstName: 'Autre', lastName: `Voisin${run}` });
  const refused = await request.post('/api/reservations', {
    data: {
      propertyId: blockedId, clientId: client2.id, startDate: START, endDate: END, adults: 1, children: 0, teens: 0, babies: 0,
      singleBeds: 0, doubleBeds: 0, babyBeds: 0, checkInTime: '15:00', checkOutTime: '10:00', platform: 'direct', customPrice: null,
      notes: '', kind: 'reservation', reservationOptions: [], reservationResources: [], reservationCustomOptions: [], reservationNights: [],
    },
  });
  expect(refused.ok()).toBeFalsy();
  expect(await refused.text()).toContain('DATES_UNAVAILABLE');

  // Cancellation — every block lifts at once.
  await page.getByRole('button', { name: 'Annuler le séjour' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Annuler le séjour' }).click();
  await expect(page.getByRole('dialog').getByText('Séjour annulé')).toBeVisible({ timeout: 15_000 });
  expect((await (await request.get(`/api/reservations/${reservationId}`)).json()).kind).toBe('cancelled');
  expect(await blockedNights(request, key, blockedId)).toEqual([]);
  expect(await blockedNights(request, key, leadId)).toEqual([]);
});
