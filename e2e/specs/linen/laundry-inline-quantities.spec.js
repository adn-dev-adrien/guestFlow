// @ts-check
// specs/linen/laundry-inline-quantities.md §7 — the quantity of « À apporter » changed in place on the Planning card:
// the pencil shows « − n + », the figure saves on its own, survives a reload and moves the next trip's « À récupérer »;
// « Revenir au calcul » goes back to the computed figure. A second run at 390 px: touch-sized buttons, no horizontal scroll.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { seedBedLinenOption, removeBedLinenOption } from '../../fixtures/dbSeed.js';

const isoOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const plusDays = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d; };

// The first Tuesday from four days on: a stay may not begin in the past, and the laundry day is a Tuesday.
function nextTuesdayFromFourDays() {
  const d = plusDays(new Date(), 4);
  while (d.getDay() !== 2) d.setDate(d.getDate() + 1);
  return d;
}

test.describe.configure({ mode: 'serial' });

/** A trip with two single beds to bring, and what to clean up afterwards. */
async function seedTrip(request) {
  const tuesday = nextTuesdayFromFourDays();
  const client = await createClient({ firstName: 'Quantités', lastName: 'Blanchisserie' });
  const property = await createProperty({ name: 'Gîte des quantités (E2E)', singleBeds: 2, doubleBeds: 1 });
  const stay = await createReservation({
    propertyId: property.id, clientId: client.id, startDate: isoOf(plusDays(tuesday, -2)), endDate: isoOf(tuesday), singleBeds: 2,
  });
  const optionId = seedBedLinenOption([{ id: stay.id, singleBeds: 2 }]);
  const saved = await request.put('/api/laundry/schedule', { data: { weekdays: [2], turnaroundDays: 1 } });
  expect(saved.ok()).toBeTruthy();
  const date = isoOf(tuesday);
  return {
    date,
    next: isoOf(plusDays(tuesday, 7)),
    async cleanup() {
      await request.put(`/api/laundry/drop-off/${date}`, { data: { counts: { singleBeds: null } } });
      removeBedLinenOption(optionId);
      await request.delete(`/api/reservations/${stay.id}`);
    },
  };
}

const cardOf = (page, date) => page.getByTestId(`laundry-card-${date}`);
const daysOf = async (request, from, to) => (await (await request.get(`/api/planning/laundry/days?from=${from}&to=${to}`)).json()).days;

test('Planning — the quantity is typed on the card, saved on its own, kept after a reload, and the next trip follows', async ({ page, request }) => {
  const trip = await seedTrip(request);
  try {
    await page.goto('/planning');
    await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible({ timeout: 10_000 });
    const card = cardOf(page, trip.date);
    await expect(card).toBeVisible({ timeout: 10_000 });
    // Reading: one line per item, no stepper.
    await expect(card).toContainText(/Simple\s*2/);
    await expect(card.getByRole('group', { name: 'Simple' })).toHaveCount(0);

    await card.getByRole('button', { name: 'Modifier les quantités' }).click();
    // Editing lists every type, so a missing one can be added.
    await expect(card.getByRole('group', { name: 'Bébé' })).toBeVisible();
    const simple = card.getByRole('group', { name: 'Simple' });
    await simple.getByRole('button', { name: 'Augmenter simple' }).click();
    await simple.getByRole('button', { name: 'Augmenter simple' }).click();
    await expect(simple.getByRole('textbox', { name: 'Simple' })).toHaveValue('4');
    await expect(card.getByRole('status')).toHaveText('Enregistré', { timeout: 10_000 });
    await expect(simple).toContainText('prévu : 2');

    const days = await daysOf(request, trip.date, trip.next);
    expect(days[trip.date].dropOff.singleBeds).toBe(4);
    expect(days[trip.date].dropOffComputed.singleBeds).toBe(2);
    expect(days[trip.date].manualAddition.singleBeds).toBe(2);
    expect(days[trip.next].pickUp.singleBeds).toBe(4);

    await page.reload();
    const reloaded = cardOf(page, trip.date);
    await expect(reloaded).toContainText(/Simple\s*4/, { timeout: 10_000 });
    await expect(reloaded.getByText(/dont ajout manuel/)).toBeVisible();

    // Back to the computed figure.
    await reloaded.getByRole('button', { name: 'Modifier les quantités' }).click();
    await reloaded.getByRole('button', { name: 'Simple : revenir au calcul' }).click();
    await expect(reloaded.getByRole('status')).toHaveText('Enregistré', { timeout: 10_000 });
    await reloaded.getByRole('button', { name: 'Terminer' }).click();
    const after = await daysOf(request, trip.date, trip.date);
    expect(after[trip.date].dropOff.singleBeds).toBe(2);
    expect(after[trip.date].manualAddition).toBeNull();
  } finally {
    await trip.cleanup();
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('390 px — 44 px steppers, no horizontal scroll, a typed figure saved with « Terminer »', async ({ page, request }) => {
    const trip = await seedTrip(request);
    try {
      await page.goto('/planning');
      const card = cardOf(page, trip.date);
      await expect(card).toBeVisible({ timeout: 10_000 });
      await card.getByRole('button', { name: 'Modifier les quantités' }).click();
      const simple = card.getByRole('group', { name: 'Simple' });
      for (const name of ['Diminuer simple', 'Augmenter simple']) {
        const box = await simple.getByRole('button', { name }).boundingBox();
        expect(box && box.width).toBeGreaterThanOrEqual(44);
        expect(box && box.height).toBeGreaterThanOrEqual(44);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      const field = simple.getByRole('textbox', { name: 'Simple' });
      await field.fill('5');
      await field.press('Enter');
      await card.getByRole('button', { name: 'Terminer' }).click();
      await expect.poll(async () => (await daysOf(request, trip.date, trip.date))[trip.date].dropOff.singleBeds, { timeout: 10_000 }).toBe(5);
    } finally {
      await trip.cleanup();
    }
  });
});
