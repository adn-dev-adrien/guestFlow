// @ts-check
// plugins/domain-privatization — specs/reservations/domain-privatization.md rules 4, 5 (the server occupies the fewest properties and places the
// party; the beds typed in a property's card re-place it, composed-stay-shared-options rule 21), 9 (an accepted privatization closes every property to everybody
// else), 10 (a devis blocks nothing; « Accepté » converts it), 24 (the sleeping strip under the page bar), 27 (the tiles) and the cancellation edge
// case (every block lifts at once); composed-stay-party-per-property rules 7, 8, 13, 14 (a party split by hand across two properties survives the save).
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
// The default tariff recipe closes every property from mid-October to the end of March, and the website answers no date past its booking
// horizon (today + 12 months). The event is the first 20 June or 20 September at least 60 days ahead AND at least 6 days before that horizon:
// open season, and the whole window read below stays inside it, whatever the day the suite runs.
const EVENT_OFFSET = (() => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const earliest = new Date(today);
  earliest.setDate(earliest.getDate() + 60);
  const latest = new Date(today);
  latest.setFullYear(latest.getFullYear() + 1);
  latest.setDate(latest.getDate() - 6);
  const year = today.getFullYear();
  const event = [[year, 5], [year, 8], [year + 1, 5], [year + 1, 8]].map(([y, m]) => new Date(y, m, 20)).find((d) => d >= earliest && d <= latest);
  return Math.round((event - today) / 86_400_000);
})();
const START = iso(EVENT_OFFSET);
const END = iso(EVENT_OFFSET + 3);

// Both tests book the one window above, and a privatization closes every property on it: a stay left confirmed there by a test that stopped
// half-way (or by the multi test, which never cancels) makes every later run of this file refused « Privatisation impossible : … pris par une
// autre réservation » on a reused base. Each test lists the stays it converted; whatever is still confirmed after it, passed or failed, is deleted.
const converted = [];
test.afterEach(async ({ request }) => {
  while (converted.length) {
    const id = converted.pop();
    const stay = await request.get(`/api/reservations/${id}`);
    if (stay.ok() && (await stay.json()).kind === 'reservation') {
      const gone = await request.delete(`/api/reservations/${id}`);
      expect(gone.ok(), await gone.text()).toBeTruthy();
    }
  }
});

const tileOf = (page, name) => page.getByTestId('privatization-property-tile').filter({ hasText: name });
const counter = (page) => page.getByTestId('sleeping-counter');
// A gesture that moves the party, a bed or a switch asks the server twice before the card follows: the placement (debounced), then the
// preview that prices every property of the E2E database (a dozen and more on a reused base). Every wait behind that chain gets this budget,
// never the 5 s default: what the next step acts on (a counter, a bed field) only exists once the answer is in.
const SERVER_CHAIN = 20_000;

async function createLodging(request, name, maxGuests) {
  const res = await request.post('/api/properties', {
    data: {
      name, address: '1 rue de test', city: 'Cassis', postalCode: '13260', defaultCheckIn: '15:00', defaultCheckOut: '10:00',
      defaultCautionAmount: 0, basePrice: 100, capacityAdults: maxGuests, capacityChildren: 0, maxGuests, maxBabies: 1, singleBeds: maxGuests, doubleBeds: 0,
    },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

// The website's availability of one property, with the public API key an admin copies from the settings.
async function blockedNights(request, key, propertyId) {
  const ctx = await pwRequest.newContext({ baseURL: BACKEND, timeout: API_TIMEOUT });
  try {
    const res = await ctx.get(`/public/v1/properties/${propertyId}/availability?from=${iso(EVENT_OFFSET - 2)}&to=${iso(EVENT_OFFSET + 5)}`, { headers: { 'X-API-Key': key } });
    expect(res.status()).toBe(200);
    return (await res.json()).data.blockedDates;
  } finally {
    await ctx.dispose();
  }
}

test('a privatization: placed band by band, accepted, it closes every property to the website and to a new fiche; cancelled, it frees them', async ({ page, request }) => {
  test.setTimeout(90_000);
  // The lead sleeps more than any other property and its name sorts first, the newest of a reused database before the older ones: the fewest-properties
  // rule (largest capacity first, ties by name) lands the party on this run's lead alone.
  const run = String(99_999_999_999_999 - Date.now());
  const leadName = `!E2E privatisation ${run} A lead`;
  const blockedName = `!E2E privatisation ${run} B closed`;
  const leadId = await createLodging(request, leadName, 30);
  const blockedId = await createLodging(request, blockedName, 4);
  const client = await createClient({ firstName: 'Camille', lastName: `Privat${run}` });
  const key = (await (await request.get('/api/settings/website-connection')).json()).apiKey;
  const nights = [START, iso(EVENT_OFFSET + 1), iso(EVENT_OFFSET + 2)];

  expect((await request.post('/api/plugins/domain-privatization/activate')).status()).toBe(200);
  expect(await blockedNights(request, key, blockedId)).toEqual([]);

  // Multi-property-stays rule 1 — the privatization is picked in the « Logement » field of a new devis (the devis list has no dedicated button any more).
  await page.goto('/reservations/new?mode=devis');
  await expect(page.getByRole('heading', { name: 'Nouveau devis' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('combobox', { name: 'Logement' }).click();
  await page.getByRole('option', { name: 'Privatisation du domaine' }).click();
  await expect(page.getByRole('heading', { name: 'Privatisation du domaine' })).toBeVisible();

  await page.getByLabel('Date d\'arrivée').fill(START);
  await page.getByLabel('Date de départ').fill(END);
  await page.getByLabel('Rechercher un client').fill(client.lastName);
  await page.getByRole('option', { name: new RegExp(client.lastName) }).first().click();
  await page.getByRole('textbox', { name: 'Adultes', exact: true }).first().fill('3');
  await page.getByRole('textbox', { name: /^Enfants · 2/ }).first().fill('1');
  await page.getByRole('textbox', { name: /^Bébés · moins/ }).first().fill('1');
  await page.keyboard.press('Tab');

  // Rules 4, 5, 24 — the server occupies the fewest properties and places the party; the strip reads its sentence.
  // The first answer prices every property of the E2E database (a dozen by now, two engine runs each): slow on a CI runner.
  await expect(counter(page)).toContainText('5 personnes, toutes couchées · 1 logement occupé', { timeout: SERVER_CHAIN });
  await expect(tileOf(page, leadName).getByRole('switch', { name: 'Occupé' })).toBeChecked();
  await expect(tileOf(page, blockedName).getByText('Bloqué · personne, pas de ménage')).toBeVisible();

  // Composed-stay-shared-options rule 21 — the beds typed in the lead's card bound what it holds: three single beds hold three of the four people, so the server takes the
  // second property too (the lead's card is the group named after it, in the options). « Répartir automatiquement » puts the beds back and the lead alone sleeps the party.
  const leadCard = page.getByRole('group', { name: leadName });
  const leadSingles = leadCard.getByLabel('Lits simples');
  await expect(leadSingles).toBeVisible({ timeout: SERVER_CHAIN });
  await leadSingles.fill('3');
  await page.keyboard.press('Tab');
  await expect(counter(page)).toContainText('5 personnes, toutes couchées · 2 logements occupés', { timeout: SERVER_CHAIN });
  await page.getByRole('button', { name: 'Répartir automatiquement' }).click();
  await expect(counter(page)).toContainText('5 personnes, toutes couchées · 1 logement occupé', { timeout: SERVER_CHAIN });
  await expect(tileOf(page, blockedName).getByText('Bloqué · personne, pas de ménage')).toBeVisible();

  // Composed-stay-party-per-property rules 7, 8, 13, 14 — the operator opens the second property and moves one adult there by hand: the surplus shows until the lead
  // gives one up, then « Tout le groupe est placé »; the saved devis reopens with the split as typed.
  const lead = tileOf(page, leadName);
  const second = tileOf(page, blockedName);
  await second.getByRole('switch', { name: 'Bloqué seulement' }).click();
  // The switch flips at once; the tile's counters come with the server's answer that occupies it.
  const secondAdults = second.getByLabel(`Adultes · ${blockedName}`, { exact: true });
  await expect(secondAdults).toBeVisible({ timeout: SERVER_CHAIN });
  await secondAdults.fill('1');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('remaining-to-place')).toHaveText('1 adulte de trop', { timeout: SERVER_CHAIN });
  await lead.getByLabel(`Adultes · ${leadName}`, { exact: true }).fill('2');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('remaining-to-place')).toHaveText('Tout le groupe est placé', { timeout: SERVER_CHAIN });
  await expect(counter(page)).toContainText('5 personnes, toutes couchées · 2 logements occupés', { timeout: SERVER_CHAIN });

  await page.getByRole('button', { name: 'Enregistrer le devis' }).click();
  await expect(page.getByRole('heading', { name: 'Modifier le devis' })).toBeVisible({ timeout: 15_000 });
  await expect(tileOf(page, leadName).getByLabel(`Adultes · ${leadName}`, { exact: true })).toHaveValue('2', { timeout: SERVER_CHAIN });
  await expect(tileOf(page, blockedName).getByLabel(`Adultes · ${blockedName}`, { exact: true })).toHaveValue('1');
  await expect(page.getByTestId('remaining-to-place')).toHaveText('Tout le groupe est placé');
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
  converted.push(reservationId);
  expect((await (await request.get(`/api/devis/${devisId}`)).json()).status).toBe('converted');
  // Multi-property-stays rule 13 — the mandatory « Forfait privatisation » rode along on the stay.
  const stored = await (await request.get(`/api/reservations/${reservationId}`)).json();
  expect(stored.options.some((line) => line.autoOptionType === 'privatization_fee')).toBe(true);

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


// multi-property-stays rules 6, 7, 11 — a multi devis of two properties: accepted, it blocks the two chosen properties only; the third stays on sale.
test('several properties: a multi stay blocks its chosen properties and leaves the others bookable', async ({ request }) => {
  test.setTimeout(90_000);
  const run = String(99_999_999_999_999 - Date.now());
  const firstId = await createLodging(request, `!E2E multi ${run} A`, 12);
  const secondId = await createLodging(request, `!E2E multi ${run} B`, 11);
  const thirdId = await createLodging(request, `!E2E multi ${run} C`, 3);
  const client = await createClient({ firstName: 'Lou', lastName: `Multi${run}` });
  const key = (await (await request.get('/api/settings/website-connection')).json()).apiKey;
  const nights = [START, iso(EVENT_OFFSET + 1), iso(EVENT_OFFSET + 2)];

  expect((await request.post('/api/plugins/domain-privatization/activate')).status()).toBe(200);
  const devis = await request.post('/api/devis', {
    data: {
      clientId: client.id, startDate: START, endDate: END, adults: 14, children: 0, babies: 0, platform: 'direct', checkInTime: '15:00', checkOutTime: '10:00',
      selectedOptions: [], customOptions: [], selectedResources: [],
      stayComposition: {
        plugin: 'domain-privatization', mode: 'multi',
        properties: [{ propertyId: firstId, occupied: true, adults: 8 }, { propertyId: secondId, occupied: true, adults: 6 }],
        extraBeds: [],
      },
    },
  });
  expect(devis.ok(), await devis.text()).toBeTruthy();
  const devisId = (await devis.json()).id;

  // Rule 11 — a devis blocks nothing.
  expect(await blockedNights(request, key, secondId)).toEqual([]);

  const conversion = await request.post(`/api/devis/${devisId}/convert-to-reservation`);
  expect(conversion.ok(), await conversion.text()).toBeTruthy();
  converted.push((await conversion.json()).reservationId);

  expect(await blockedNights(request, key, secondId)).toEqual(nights);
  expect(await blockedNights(request, key, thirdId)).toEqual([]);
});
