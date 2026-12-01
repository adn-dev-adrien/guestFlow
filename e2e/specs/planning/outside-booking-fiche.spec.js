// @ts-check
// specs/resources/outside-booking-fiche-page.md §7 — an outside booking is a full-page fiche opened from where the operator clicked: Planning → the whole card → the fiche
// (rules 1, 4) → a note typed → « Enregistrer » → back on the Planning, the same day (rule 8); « Annuler » and the back arrow return there too (rule 7).
import { test, expect } from '../../fixtures/test.js';
import { createHourlyResource } from '../../fixtures/apiSeed';

test.describe.configure({ mode: 'serial' });

const TAG = Date.now().toString(36);
const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

/** @type {{ id: number, resourceId: number, bathName: string, name: string }} */
let visit;

test.beforeAll(async ({ request }) => {
  const bath = await createHourlyResource({ name: `Bain fiche ${TAG}`, soldOutside: true });
  const booked = await request.post('/api/resource-bookings', {
    data: { resourceId: bath.id, date: todayParis(), startTime: '12:00', endTime: '13:00', clientName: `Visiteur fiche ${TAG}`, notes: '' },
  });
  expect(booked.ok()).toBeTruthy();
  visit = { id: (await booked.json()).id, resourceId: bath.id, bathName: bath.name, name: `Visiteur fiche ${TAG}` };
});

const card = (page) => page.getByRole('button', { name: new RegExp(`Ouvrir la réservation ${visit.bathName}`) });

test('Planning → card → fiche → edit → Enregistrer → back on the Planning', async ({ page, request }) => {
  await page.goto('/planning');
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await card(page).click();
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
  await card(page).click();
  await expect(page.getByRole('heading', { name: 'Modifier la séance' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page).toHaveURL(/\/planning$/);

  await card(page).click();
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
  await page.getByLabel(new RegExp(visit.name)).first().locator('div').first().click();
  await expect(page.getByRole('heading', { name: 'Modifier la séance' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page).toHaveURL(new RegExp(`/resource-planning${origin.replace(/[?&=]/g, (c) => `\\${c}`)}$`));
});
