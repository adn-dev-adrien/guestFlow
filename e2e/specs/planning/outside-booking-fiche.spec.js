// @ts-check
// specs/resources/outside-booking-fiche-page.md §7 — an outside booking is a full-page fiche opened from where the operator clicked: Planning → the whole card → the fiche
// (rules 1, 4) → a note typed → « Enregistrer » → back on the Planning, the same day (rule 8); « Annuler » and the back arrow return there too (rule 7).
import { test, expect } from '../../fixtures/test.js';
import { createClient, createHourlyResource } from '../../fixtures/apiSeed';

test.describe.configure({ mode: 'serial' });

const TAG = Date.now().toString(36);
const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

/** @type {{ id: number, resourceId: number, bathName: string, name: string }} */
let visit;

test.beforeAll(async ({ request }) => {
  const bath = await createHourlyResource({ name: `Bain fiche ${TAG}`, soldOutside: true });
  // An outside session always has a client record, with an e-mail (specs/resources/outside-booking-client-record.md).
  const client = await createClient({ firstName: 'Visiteur', lastName: `fiche ${TAG}`, email: `visiteur.fiche.${TAG}@example.test` });
  const booked = await request.post('/api/resource-bookings', {
    data: { resourceId: bath.id, date: todayParis(), startTime: '12:00', endTime: '13:00', clientId: client.id, notes: '' },
  });
  expect(booked.ok()).toBeTruthy();
  visit = { id: (await booked.json()).id, resourceId: bath.id, bathName: bath.name, name: `Visiteur fiche ${TAG}` };
});

const card = (page) => page.getByTestId('planning-line').filter({ hasText: visit.bathName });
// The line's own button (named after the visitor, which the card capitalises) opens the fiche; the SAS icon beside it is named otherwise.
const openFiche = (page) => card(page).getByRole('button', { name: new RegExp(visit.name, 'i') });

test('Planning → card → fiche → edit → Enregistrer → back on the Planning', async ({ page, request }) => {
  await page.goto('/planning');
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await openFiche(page).click();
  await expect(page).toHaveURL(new RegExp(`/passages/${visit.id}\\?from=%2Fplanning$`));
  await expect(page.getByRole('heading', { name: 'Modifier la séance' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('card-seance')).toBeVisible();

  await page.getByLabel('Notes', { exact: true }).fill('Allergie noix');
  const save = page.getByRole('button', { name: 'Enregistrer' });
  await expect(save).toBeEnabled({ timeout: 15_000 });
  await save.click();
  await expect(page).toHaveURL(/\/planning$/, { timeout: 15_000 });
  await expect(card(page)).toBeVisible({ timeout: 15_000 });

  const stored = await (await request.get(`/api/resource-bookings/${visit.id}`)).json();
  expect(stored.notes).toBe('Allergie noix');
});

test('the back arrow and « Annuler » return to the Planning; a dirty fiche asks first', async ({ page }) => {
  await page.goto('/planning');
  await openFiche(page).click();
  await expect(page.getByRole('heading', { name: 'Modifier la séance' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page).toHaveURL(/\/planning$/);

  await openFiche(page).click();
  await page.getByLabel('Notes', { exact: true }).fill('modifié, non enregistré');
  await page.getByRole('button', { name: 'Annuler' }).click();
  await page.getByRole('button', { name: /Quitter sans enregistrer/ }).click();
  await expect(page).toHaveURL(/\/planning$/);
});

test('the card\'s « Accueil » icon opens the mini SAS on top of the Planning, which stays where it is', async ({ page }) => {
  await page.goto('/planning');
  await card(page).getByRole('button', { name: /^(Accueil|Revoir l’accueil)$/ }).click();
  // The stay's SAS wizard (rule 31): titled by its step, the client in its subtitle.
  const sas = page.getByRole('dialog', { name: /^Arrivée/ });
  await expect(sas).toBeVisible({ timeout: 15_000 });
  await expect(sas.getByText(visit.name).first()).toBeVisible();
  await expect(page).toHaveURL(/\/planning$/);
});

test('Calendrier › Ressources keeps its resource and week in the URL; a block opens the fiche and comes back to it', async ({ page }) => {
  await page.goto(`/resource-planning?resource=${visit.resourceId}`);
  await expect(page).toHaveURL(/\/resource-planning\?resource=\d+&week=\d{4}-\d{2}-\d{2}$/, { timeout: 15_000 });
  const origin = new URL(page.url()).search;
  await page.getByLabel(new RegExp(visit.name, 'i')).first().locator('div').first().click();
  await expect(page.getByRole('heading', { name: 'Modifier la séance' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page).toHaveURL(new RegExp(`/resource-planning${origin.replace(/[?&=]/g, (c) => `\\${c}`)}$`));
});

// specs/resources/outside-booking-client-record.md rules 1, 3, 7, 9 — a new session needs a client with an e-mail: « Nouveau client » waits for the address, the session then saves with its client.
test('a new session: « Nouveau client » refuses an empty e-mail, accepts one, and the session saves with its client', async ({ page, request }) => {
  const next = new Date(`${todayParis()}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const day = next.toISOString().slice(0, 10);
  await page.goto(`/passages/nouveau?resource=${visit.resourceId}&date=${day}&time=14:00&from=%2Fplanning`);
  await expect(page.getByRole('heading', { name: 'Nouvelle séance' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '14h 00' }).first().click();
  await page.getByRole('button', { name: '14h 30' }).first().click();

  await page.getByRole('button', { name: 'Nouveau client' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Nom/).fill(`Nouveau ${TAG}`);
  await dialog.getByLabel(/^Prénom/).fill('Client');
  await expect(dialog.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await dialog.getByLabel(/^E-mail \*/).fill(`client.nouveau.${TAG}@example.test`);
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();

  const save = page.getByRole('button', { name: 'Enregistrer' });
  await expect(save).toBeEnabled({ timeout: 15_000 });
  await save.click();
  await expect(page).toHaveURL(/\/planning$/, { timeout: 15_000 });

  // The list answers 400 without a resource: the check below must run, never be swallowed.
  const listed = await request.get(`/api/resource-bookings?resourceId=${visit.resourceId}&date=${day}`);
  expect(listed.ok(), await listed.text()).toBe(true);
  const created = (await listed.json()).find((b) => b.resourceId === visit.resourceId && b.date === day && b.lastName === `Nouveau ${TAG}`);
  expect(created, 'the session was stored').toBeTruthy();
  const client = await (await request.get(`/api/clients/${created.clientId}`)).json();
  expect([client.firstName, client.lastName, client.email]).toEqual(['Client', `Nouveau ${TAG}`, `client.nouveau.${TAG}@example.test`]);
});
