// @ts-check
// specs/accounting/reconciliation-link-any-fiche.md rules 1–3, 7, 9–11 — an unmatched Mollie credit is linked, from the page, to the
// end-of-stay complement of a finished platform stay found by name: the credit leaves « Non rattachés », the fiche shows the line and
// the 2,80 € reserve Mollie kept is a line of its own, expected. The credit and Mollie's account of its settlement are loaded straight into the plugin's
// tables: no Qonto or Mollie call is ever made.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import {
  seedBankCredits, clearBankSeed, seedMollieSettlement, setReservationAmounts, setReservationDates,
} from '../../fixtures/dbSeed.js';

const RUN = Date.now();

test.afterAll(() => { clearBankSeed(); });

test('a Mollie credit is linked to a perçue complement of a finished fiche found by name, and its reserve becomes expected', async ({ page, request }) => {
  const property = await createProperty({ name: 'E2E autres fiches villa' });
  const client = await createClient({ firstName: 'Manoe', lastName: `Gruat${RUN}`, email: 'manoe@example.com' });
  const resa = await createReservation({ propertyId: property.id, clientId: client.id, startDate: '2027-03-10', endDate: '2027-03-13' });
  const id = resa.id || resa.reservationId;
  setReservationDates(id, '2026-10-23', '2026-10-26');
  setReservationAmounts(id, {
    platform: 'Booking', finalPrice: 14, depositAmount: 0, balanceAmount: 0, depositPaid: 0, balancePaid: 0,
    endOfStayComplementAmount: 14, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: '2026-11-06',
  });
  seedBankCredits({ startDate: '2026-11-01', credits: [
    { id: `e2e-mollie-${RUN}`, amountCents: 1120, date: '2026-11-10', counterpartyName: 'Stichting Mollie Payments E2E', reference: 'REF T19274230.2611.91' },
  ] });
  seedMollieSettlement({
    id: `e2e-stl-${RUN}`, reference: '19274230.2611.91', amountCents: 1120, reserveHeldCents: 280,
    payments: [{ id: `e2e-tr-${RUN}`, amountCents: 1120, grossCents: 1400, reserveCents: 280, description: 'F-2026-013' }],
  });

  await page.goto('/finance/rapprochement');
  await page.getByRole('button', { name: 'Rattacher à des fiches' }).first().click({ timeout: 20_000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Client, logement/).fill(`gruat${RUN}`);
  await expect(dialog.getByText('Autres fiches (1)')).toBeVisible();
  await expect(dialog.getByText('Hors période')).toBeVisible();
  await expect(dialog.getByText(/Perçue le 06\/11/)).toBeVisible();

  await dialog.locator('label').filter({ hasText: 'Complément de fin de séjour' }).getByRole('checkbox').check();
  await expect(dialog.getByText(/Retenue Mollie 2,80.* attendue sur cette ligne vers le 08\/02\/2027/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rattacher' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Rattacher' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Stichting Mollie Payments E2E')).toBeHidden();

  const fiche = await (await request.get(`/api/reservations/${id}`)).json();
  const lines = fiche.pluginBlocks['online-payment'].lines.map((l) => l.ledgerKey).sort();
  expect(lines).toEqual(['endOfStayComplement#immediat', 'endOfStayComplement#retenue']);
  expect(String(fiche.endOfStayComplementPaidDate).slice(0, 10)).toBe('2026-11-06');

  await page.goto(`/reservations/${id}`);
  await expect(page.getByText('Rapprochement bancaire').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Complément de fin de séjour · versement immédiat')).toBeVisible();
  await expect(page.getByText('Complément de fin de séjour · retenue Mollie')).toBeVisible();
});
