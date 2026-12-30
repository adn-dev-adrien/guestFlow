// @ts-check
// specs/guest-app/guest-app-ev-charging.md rules 4, 5, 9, 12, 13b, 14-15 — the garage socket billed to a stay, end to end, without the signed Sowel route: the
// socket, its readings and the connector's last poll are seeded in the database (what the connector would have stored), the stay is in residence through the API.
// The operator opens the home through the push's address, bills the stay from its « Prise VE » line, the index goes up, the guest reads kWh and amount, the departure SAS stops and bills the charge, walks to the
// recap, and the line is on the guest's « Ma note ».
//
// The socket and its price are the estate's single global settings: the spec runs alone in its file, in order, and puts back what it changed.
import { request as playwrightRequest } from '@playwright/test';
import { test, expect } from '../../fixtures/test.js';
import {
  createClient, createProperty, createReservation, withRequest,
} from '../../fixtures/apiSeed.js';
import { seedEvSocket, removeEvSocket, setReservationDates } from '../../fixtures/dbSeed.js';
import { SERVER_PORT, API_TIMEOUT } from '../../clientUrl';

test.describe.configure({ mode: 'serial' });

const TAG = Date.now().toString(36);
const SOCKET = `ev-e2e-${TAG}`;
const LAST_NAME = `Recharge${TAG}`;

const isoDay = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const send = (method, path, data) => withRequest(async (ctx) => {
  const res = await ctx.fetch(path, { method, data });
  if (!res.ok()) throw new Error(`${method} ${path} failed: ${res.status()} ${await res.text()}`);
  return res.json();
});

/** @type {{ reservationId: number, reservationNumber: string, propertyName: string }} */
let stay;
let guest;
let before;

test.beforeAll(async () => {
  before = await send('GET', '/api/guest-app/studio/settings');
  const propertyName = `E2E recharge ${TAG}`;
  const property = await createProperty({ name: propertyName, basePrice: 100 });
  const lodging = await send('GET', `/api/guest-app/lodgings/${property.id}`);
  await send('PUT', `/api/guest-app/lodgings/${property.id}`, {
    enabled: true, modules: lodging.modules.map((m) => (m.key === 'evCharging' ? { ...m, on: true } : m)),
  });
  const client = await createClient({ firstName: 'Eve', lastName: LAST_NAME });
  const created = await createReservation({
    propertyId: property.id, clientId: client.id, startDate: isoDay(0), endDate: isoDay(2), adults: 2, checkInTime: '00:00', checkOutTime: '23:59',
  });
  await send('POST', `/api/reservations/${created.id}/sas/arrival`, { cautionReceived: true });
  // The stay leaves today: its departure SAS is on the dashboard.
  setReservationDates(created.id, isoDay(-2), isoDay(0));
  stay = { reservationId: created.id, reservationNumber: created.reservationNumber, propertyName };

  seedEvSocket({ equipmentId: SOCKET, energy: 100, vehicle: 'charging' });
  await send('PUT', '/api/plugins/guest-app/settings', { evChargerId: SOCKET, evPricePerKwh: '0.35' });

  // The guest, as the app opens it from the stay link.
  // The stay link needs an address for the app: set for the length of this one read only (a global setting other specs read), the session needs nothing more.
  await send('PUT', '/api/guest-app/studio/settings', { guestHost: 'sejour.localhost' });
  const { url } = await send('GET', `/api/guest-app/reservations/${created.id}/stay-link`).finally(
    () => send('PUT', '/api/guest-app/studio/settings', { guestHost: before.guestHost || null }),
  );
  guest = await playwrightRequest.newContext({ baseURL: `http://127.0.0.1:${SERVER_PORT}`, timeout: API_TIMEOUT });
  const opened = await guest.post('/public/v1/guest/sessions', { data: { stayToken: url.split('/').pop() } });
  expect(opened.ok(), await opened.text()).toBeTruthy();
});

test.afterAll(async () => {
  if (guest) await guest.dispose();
  await send('PUT', '/api/guest-app/ev-charging/payer', { reservationId: null }).catch(() => {});
  await send('PUT', '/api/plugins/guest-app/settings', { evChargerId: null, evPricePerKwh: null }).catch(() => {});
  removeEvSocket(SOCKET);
  // Out of residence: a repeat of this spec must find its own stay alone under that name.
  if (stay) setReservationDates(stay.reservationId, isoDay(-12), isoDay(-10));
});

test('the operator bills the stay from the home’s « Prise VE » line, the guest follows kWh and amount, the departure SAS bills the charge, « Ma note » carries the line', async ({ page }) => {
  test.setTimeout(90_000);

  // The address the staff push opens: the dialog is there, and leaving it drops the parameter.
  await page.goto('/?prise-ve=1');
  const dialog = page.getByRole('dialog', { name: 'Prise VE' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Annuler' }).click();
  await expect(page).not.toHaveURL(/prise-ve/);

  const line = page.getByRole('region', { name: 'Prise VE' });
  await line.getByRole('button', { name: 'Facturer un séjour' }).click();
  await dialog.getByRole('radio', { name: new RegExp(`Eve ${LAST_NAME}.*${stay.propertyName}`) }).check();
  await dialog.getByRole('button', { name: `Facturer à Eve ${LAST_NAME}` }).click();
  await expect(dialog).toBeHidden();
  // The line shows the charge once the server holds it (0,0 kWh so far): the index is raised only after that.
  await expect(line).toContainText('0,0 kWh · ');

  // The car charged 23,4 kWh since the switch.
  seedEvSocket({ equipmentId: SOCKET, energy: 123.4, vehicle: 'charging' });
  const live = await guest.get('/public/v1/guest/ev-charging');
  expect(live.ok(), await live.text()).toBeTruthy();
  const { active } = (await live.json()).data;
  expect(active.energyLabel).toBe('23,4 kWh');
  expect(active.amountLabel).toBe('8,19 €');

  // Departure SAS: the charge is stopped and billed first, the other pages follow, the recap holds the line.
  await page.goto('/');
  // This stay's own tile: with four workers another spec's stay may be in residence too, and its SAS has no charge to bill.
  await page.getByTestId('day-event-tile').filter({ hasText: stay.propertyName }).getByRole('button', { name: 'Départ', exact: true }).click();
  await page.getByRole('button', { name: 'Commencer' }).click();
  await page.getByRole('button', { name: 'Arrêter et facturer' }).click();
  await expect(page.getByText('Facturé · 23,4 kWh · 8,19 €')).toBeVisible();
  // « Suivant » goes on to the cleaning page and the others (never straight to the recap): answer each one the usual way.
  const onward = page.getByRole('button', { name: /^(Suivant|OK|Oui|Rendue)$/ });
  const recap = page.getByTestId('sas-step-title').filter({ hasText: 'Récapitulatif' });
  for (let i = 0; i < 8 && !(await recap.isVisible()); i += 1) await onward.first().click();
  await expect(recap).toBeVisible();
  await expect(page.getByText(/Recharge véhicule électrique · 23,4 kWh/).first()).toBeVisible();

  // The line is on the guest's note.
  const note = await guest.get('/public/v1/guest/note');
  expect(note.ok(), await note.text()).toBeTruthy();
  const { due } = (await note.json()).data;
  expect(due.lines.some((l) => /Recharge véhicule électrique · 23,4 kWh/.test(l.label))).toBe(true);
});
