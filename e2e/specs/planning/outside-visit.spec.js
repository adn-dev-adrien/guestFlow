// @ts-check
// specs/sas/outside-booking-sas.md §7, specs/resources/outside-booking-fiche-page.md rules 31-35 — the arrival SAS of an outside client (the stay's wizard), at 1280 and 390 px: a walk-in session booked
// for today, « Accueil » from the planning card, Arrivée → Prestations → Options → Récapitulatif, two drinks switched on (one offered), « Pas maintenant » leaving the reste on the card,
// the reopened visit collecting it with « CB / Chèque », a walk that settles the whole session by card and turns the card's icon into the departure's « Départ » (rule 40), a departure that collects a session left owed at the arrival and turns the icon into « Revoir le départ », and no invoice block nor link action
// while no provider is connected (specs/sas/outside-booking-sas.md rule 51 b: a silent refusal; the link needs a provider). The Qonto link cannot be exercised here (the E2E database never connects a provider): nothing is e-mailed.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createHourlyResource, createCounterArticle } from '../../fixtures/apiSeed';

test.describe.configure({ mode: 'serial' });

const TAG = Date.now().toString(36);
const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const euros = (cents) => `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`.replace(/ | /g, ' ');
const flat = (text) => text.replace(/ | /g, ' ');

/** @type {{ beer: { id: number, title: string }, lemonade: { id: number, title: string } }} */
let drinks;

test.beforeAll(async () => {
  drinks = {
    beer: await createCounterArticle({ title: `Bière visite ${TAG}`, price: 6.5 }),
    lemonade: await createCounterArticle({ title: `Limonade visite ${TAG}`, price: 4 }),
  };
});

// specs/resources/outside-booking-fiche-page.md rule 11 — the mini SAS opens from the planning card's « Accueil » icon, on top of the planning.
async function openSas(page, bathName) {
  await page.goto('/planning');
  const card = page.getByRole('button', { name: new RegExp(`Ouvrir la réservation ${bathName}`) });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole('button', { name: /^(Accueil|Revoir l’accueil)$/ }).click();
}

// Rule 40 — once arrived, the planning card carries « Départ »: the arrival SAS is reviewed from the fiche's bar (« Revoir l'accueil », in the phone's « … » menu when it collapses).
async function reopenArrivalFromFiche(page, id) {
  await page.goto(`/passages/${id}`);
  const direct = page.getByRole('button', { name: 'Revoir l’accueil' });
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible({ timeout: 15_000 });
  if (await direct.isVisible()) await direct.click();
  else {
    await page.getByRole('button', { name: 'Plus d\'actions' }).click();
    await page.getByRole('menuitem', { name: 'Revoir l’accueil' }).click();
  }
}

// One visit per viewport: a bath of its own (one slot per resource), the suggested list set through the settings route, a walk-in booked on today.
async function seedVisit(request, label) {
  const bath = await createHourlyResource({ name: `Bain visite ${label} ${TAG}`, soldOutside: true });
  const listed = await request.put(`/api/settings/suggested-articles/resource/${bath.id}`, { data: { articleRefs: [`option:${drinks.beer.id}`, `option:${drinks.lemonade.id}`] } });
  expect(listed.status()).toBe(200);
  const client = await createClient({ firstName: 'Visiteur', lastName: `${label} ${TAG}`, email: `visiteur.${label}.${TAG}@example.test` });
  const booked = await request.post('/api/resource-bookings', {
    data: { resourceId: bath.id, date: todayParis(), startTime: '12:00', endTime: '13:00', clientId: client.id, notes: '' },
  });
  expect(booked.ok()).toBeTruthy();
  const { id } = await booked.json();
  return { bath, id, name: `Visiteur ${label} ${TAG}`, bathName: bath.name };
}

for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  test.describe(`mini SAS · ${label}`, () => {
    test.use({ viewport });

    // The wizard's footer: « Commencer » on the intro, « Suivant » on the next steps; a step is reached through it, as the operator does.
    async function walkTo(dialog, title) {
      const band = dialog.getByTestId('sas-step-title');
      for (let guard = 0; guard < 6; guard += 1) {
        const here = (await band.textContent()) || '';
        if (here === title) return;
        await dialog.getByRole('button', { name: /^(Commencer|Suivant)$/ }).click();
        await expect(band).not.toHaveText(here);
      }
      await expect(band).toHaveText(title);
    }

    test('the visit: two drinks (one offered) on « Options », « Pas maintenant » leaves a reste on the card, the reopened visit collects it with « CB / Chèque »', async ({ page, request }) => {
      const { id, name, bathName } = await seedVisit(request, label);
      await openSas(page, bathName);
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Hors séjour')).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByText(new RegExp(`^${name}$`, 'i'))).toBeVisible();
      await expect(dialog.getByText('1 sur 4')).toBeVisible();
      await dialog.getByRole('button', { name: 'Commencer' }).click();

      // One settlement summary (rule 31): no « Séance » page between the arrival and the booked services.
      await expect(dialog.getByTestId('sas-step-title')).toHaveText('Prestations');
      await expect(dialog.getByText('Séance à régler :')).toHaveCount(0);
      await expect(dialog.getByText('Prestations réservées')).toBeVisible();
      await dialog.getByRole('button', { name: 'Suivant' }).click();

      await expect(dialog.getByText('Options proposées')).toBeVisible();
      await dialog.getByLabel(drinks.beer.title).check();
      await dialog.getByRole('button', { name: 'Un de plus' }).click();
      await dialog.getByLabel(drinks.lemonade.title).check();
      const list = dialog.getByRole('list', { name: 'Articles ajoutés' });
      await expect(list.getByText('2 × 6,50 €')).toBeVisible();
      await list.getByRole('listitem').filter({ hasText: drinks.lemonade.title }).getByRole('button', { name: 'Offrir' }).click();
      await expect(list.locator('del', { hasText: '4,00 €' })).toBeVisible();
      await expect(dialog.getByText(/^Total options : /)).toBeVisible();
      await dialog.getByRole('button', { name: 'Suivant' }).click();

      // The figures are the server's: the reste on screen is the quote's.
      await expect(dialog.getByText('Récapitulatif — à percevoir')).toBeVisible();
      // The settlement is on the recap; the link needs a connected provider: none here, so no such action (outside rules 39).
      await expect(dialog.getByRole('button', { name: 'CB / Chèque' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Envoyer un lien de paiement' })).toHaveCount(0);
      const quoted = await (await request.post(`/api/resource-bookings/${id}/visit/quote`, {
        data: { extras: [{ articleRef: `option:${drinks.beer.id}`, quantity: 2, offered: false }, { articleRef: `option:${drinks.lemonade.id}`, quantity: 1, offered: true }] },
      })).json();
      await expect(dialog.getByTestId('remaining')).toHaveText(euros(quoted.totals.remainingCents));
      await expect(dialog.getByText(/^dont TVA 20 % : /)).toBeVisible();
      // Qonto is not connected: the refusal is silent (specs/sas/outside-booking-sas.md rules 51 b, 54) — no reason, no « Créer la facture dans Qonto ».
      await expect(dialog.getByText(/Facturation Qonto non connectée/)).toHaveCount(0);
      await expect(dialog.getByText('Créer la facture dans Qonto')).toHaveCount(0);

      if (label === 'phone') {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const buttons = await dialog.locator('button').all();
        await expect(buttons[buttons.length - 1]).toHaveText('Valider et terminer');
        const box = await buttons[buttons.length - 1].boundingBox();
        expect(box && box.height >= 44).toBeTruthy();
      }

      // « Pas maintenant » is the default: the arrival is recorded, nothing is collected, the reste stays on the card.
      await dialog.getByRole('button', { name: 'Valider et terminer' }).click();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
      const booking = await (await request.get(`/api/resource-bookings/${id}`)).json();
      expect(booking.cardState.state).toBe('remaining');
      expect(booking.cardState.label).toBe(`Reste ${euros(quoted.totals.remainingCents)}`);
      await page.goto('/planning');
      await expect(page.getByText(booking.cardState.label, { exact: true }).first()).toBeVisible({ timeout: 15_000 });

      // Reopened from the fiche (the card now carries « Départ »): the recap settles it, and « CB / Chèque » collects the whole reste.
      await reopenArrivalFromFiche(page, id);
      const again = page.getByRole('dialog');
      await expect(again.getByText('Hors séjour')).toBeVisible({ timeout: 15_000 });
      await again.getByRole('button', { name: 'Commencer' }).click();
      await walkTo(again, 'Récapitulatif');
      await again.getByRole('button', { name: 'CB / Chèque' }).click();
      await again.getByRole('button', { name: 'Valider et terminer' }).click();
      await expect(again).toBeHidden({ timeout: 15_000 });
      const paid = await (await request.get(`/api/resource-bookings/${id}`)).json();
      expect(paid.cardState.state).toBe('paid');
      const visit = await (await request.get(`/api/resource-bookings/${id}/visit`)).json();
      expect(visit.totals.remainingCents).toBe(0);
      expect(flat(JSON.stringify(visit.history))).toContain('encaissés');
    });

    test('an unpaid visit: Accueil → … → recap → « CB / Chèque » → « Valider et terminer » → the card offers « Départ »', async ({ page, request }) => {
      const { id, name, bathName } = await seedVisit(request, `${label}-card`);
      await openSas(page, bathName);
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(new RegExp(`^${name}$`, 'i'))).toBeVisible({ timeout: 15_000 });
      await dialog.getByRole('button', { name: 'Commencer' }).click();
      await walkTo(dialog, 'Récapitulatif');
      await dialog.getByRole('button', { name: 'CB / Chèque' }).click();
      await expect(dialog.getByText('Encaissé par CB ou chèque.')).toBeVisible();
      await dialog.getByRole('button', { name: 'Valider et terminer' }).click();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
      const booking = await (await request.get(`/api/resource-bookings/${id}`)).json();
      expect(booking.cardState.state).toBe('paid');
      await page.goto('/planning');
      const card = page.getByRole('button', { name: new RegExp(`Ouvrir la réservation ${bathName}`) });
      await expect(card.getByRole('button', { name: 'Départ' })).toBeVisible({ timeout: 15_000 });
    });

    // Rules 39-40 — « Pas maintenant » at the arrival leaves the session owed; the departure SAS recalls it, adds a drink, and one card payment collects everything.
    test('arrival « Pas maintenant » → departure: the session owed is recalled, collected with the end, the card offers « Revoir le départ »', async ({ page, request }) => {
      const { id, name, bathName } = await seedVisit(request, `${label}-dep`);
      await openSas(page, bathName);
      const arrival = page.getByRole('dialog');
      await expect(arrival.getByText(new RegExp(`^${name}$`, 'i'))).toBeVisible({ timeout: 15_000 });
      await walkTo(arrival, 'Récapitulatif');
      await arrival.getByRole('button', { name: 'Valider et terminer' }).click();
      await expect(arrival).toBeHidden({ timeout: 15_000 });
      const arrived = await (await request.get(`/api/resource-bookings/${id}`)).json();
      expect(arrived.cardState.state).toBe('remaining');

      await page.goto('/planning');
      const card = page.getByRole('button', { name: new RegExp(`Ouvrir la réservation ${bathName}`) });
      await card.getByRole('button', { name: 'Départ', exact: true }).click({ timeout: 15_000 });
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('sas-step-title')).toHaveText('Départ', { timeout: 15_000 });
      await expect(dialog.getByText('Hors séjour')).toBeVisible();
      await dialog.getByRole('button', { name: 'Commencer' }).click();
      await expect(dialog.getByTestId('sas-step-title')).toHaveText('Pendant la séance');
      await dialog.getByLabel(drinks.beer.title).check();
      await expect(dialog.getByRole('list', { name: 'Articles ajoutés' }).getByText(/1\s×\s6,50\s€/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Suivant' }).click();
      await expect(dialog.getByText(/tous rendus/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Oui' }).click();

      await expect(dialog.getByTestId('sas-step-title')).toHaveText('Récapitulatif');
      await expect(dialog.getByText('Séance (non réglée)')).toBeVisible();
      const quoted = await (await request.post(`/api/resource-bookings/${id}/departure/quote`, { data: { options: [{ articleRef: `option:${drinks.beer.id}`, quantity: 1 }] } })).json();
      expect(quoted.departure.collect.sessionCents).toBeGreaterThan(0);
      await expect(dialog.getByTestId('remaining')).toHaveText(euros(quoted.departure.collect.totalCents));
      if (label === 'phone') expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await dialog.getByRole('button', { name: 'CB / Chèque' }).click();
      await dialog.getByRole('button', { name: 'Valider et terminer' }).click();
      await expect(dialog).toBeHidden({ timeout: 15_000 });

      const done = await (await request.get(`/api/resource-bookings/${id}`)).json();
      expect(done.cardState.state).toBe('paid');
      expect(done.departureSasDone).toBe(true);
      const after = await (await request.get(`/api/resource-bookings/${id}/departure`)).json();
      expect(after.departure.collect.totalCents).toBe(0);
      await page.goto('/planning');
      const reloaded = page.getByRole('button', { name: new RegExp(`Ouvrir la réservation ${bathName}`) });
      await expect(reloaded.getByRole('button', { name: 'Revoir le départ' })).toBeVisible({ timeout: 15_000 });
      await expect(reloaded.getByText('Parti')).toBeVisible();
    });

    test('« Client absent » closes a visit with no arrival: the card reads « Absent » and the mini SAS is read-only', async ({ page, request }) => {
      const { id, bathName } = await seedVisit(request, `${label}-absent`);
      const res = await request.post(`/api/resource-bookings/${id}/no-show`);
      expect(res.status()).toBe(200);
      const booking = await (await request.get(`/api/resource-bookings/${id}`)).json();
      expect(booking.cardState).toMatchObject({ state: 'absent', label: 'Absent' });
      await openSas(page, bathName);
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Commencer' }).click({ timeout: 15_000 });
      await walkTo(dialog, 'Prestations');
      await expect(dialog.getByText('Client absent : la visite est close.')).toBeVisible({ timeout: 15_000 });
      await walkTo(dialog, 'Récapitulatif');
      await expect(dialog.getByRole('button', { name: 'Valider et terminer' })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Fermer' })).toBeEnabled();
    });
  });
}
