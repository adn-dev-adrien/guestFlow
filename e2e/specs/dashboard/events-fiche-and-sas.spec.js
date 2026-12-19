// @ts-check
// specs/planning/dashboard-events-fiche-and-sas.md rules 1, 3-7 — on the home the tile opens the fiche (administrator), a button opens the SAS over the home,
// a departure waits for « Arrivé », and the reception's tile is inert while its button still opens the SAS. Real stays, real server.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { setReservationAmounts, setReservationDates } from '../../fixtures/dbSeed.js';
import { RECEPTION_STORAGE_STATE } from '../../fixtures/authState.js';

function isoDay(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The suite shares one database: a stay left on today would show in other specs' « Emails à envoyer » queue and Planning.
// Each test moves its stays to a far past once done (a move works even on a locked fiche, a delete would not).
const seeded = [];
test.afterEach(() => {
  while (seeded.length) setReservationDates(seeded.pop(), '2001-01-01', '2001-01-03'); // date-literal-ok: parking far in the past, nothing compares it with today
});

// One property per stay, tagged with the run.
async function seedStay({ label, kind, arrived }, testInfo) {
  const tag = `${testInfo.repeatEachIndex}-${Date.now().toString(36)}`;
  const propertyName = `E2E home ${label} ${tag}`;
  const property = await createProperty({ name: propertyName });
  const client = await createClient({ firstName: 'Home', lastName: `${label} ${tag}` });
  const reservation = await createReservation({
    propertyId: property.id, clientId: client.id, startDate: isoDay(kind === 'arrival' ? 0 : 30), endDate: isoDay(kind === 'arrival' ? 2 : 32), adults: 2,
  });
  seeded.push(reservation.id);
  if (kind === 'departure') setReservationDates(reservation.id, isoDay(-2), isoDay(0));
  if (arrived) setReservationAmounts(reservation.id, { checkInDone: 1 });
  return { propertyName, reservation };
}

const tileOf = (page, { propertyName }) => page.getByTestId('day-event-tile').filter({ hasText: propertyName });

test('the administrator: a departure waits for « Arrivé », the tile unfolds to « Ouvrir la fiche », the button opens the SAS over the home', async ({ page }, testInfo) => {
  const arrival = await seedStay({ label: 'Arrivee', kind: 'arrival' }, testInfo);
  const waiting = await seedStay({ label: 'Attente', kind: 'departure', arrived: false }, testInfo);
  const leaving = await seedStay({ label: 'Depart', kind: 'departure', arrived: true }, testInfo);

  await page.goto('/');
  await expect(tileOf(page, arrival)).toBeVisible({ timeout: 15_000 });
  await expect(tileOf(page, leaving)).toBeVisible();
  await expect(tileOf(page, waiting)).toHaveCount(0);

  await tileOf(page, arrival).getByRole('button', { name: 'Accueil', exact: true }).click();
  await expect(page.getByRole('dialog').filter({ hasText: arrival.propertyName })).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('dialog').getByRole('button', { name: 'Quitter' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect(tileOf(page, leaving).getByRole('button', { name: 'Départ', exact: true })).toBeEnabled();

  await tileOf(page, arrival).getByText(arrival.propertyName).click();
  await tileOf(page, arrival).getByRole('button', { name: 'Ouvrir la fiche' }).click();
  await expect(page).toHaveURL(new RegExp(`/reservations/${arrival.reservation.id}`));
});

test.describe('reception', () => {
  test.use({ storageState: RECEPTION_STORAGE_STATE });

  test('the tile is inert, the SAS button opens the SAS over the home', async ({ page }, testInfo) => {
    const arrival = await seedStay({ label: 'Accueil', kind: 'arrival' }, testInfo);
    await page.goto('/');
    const tile = tileOf(page, arrival);
    await expect(tile).toBeVisible({ timeout: 15_000 });
    await tile.getByText(arrival.propertyName).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await tile.getByRole('button', { name: 'Accueil', exact: true }).click();
    await expect(page.getByRole('dialog').filter({ hasText: arrival.propertyName })).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/$/);
  });
});
