// @ts-check
// specs/accounting/reconciliation-link-any-fiche.md rules 1–3, 7, 9–11, 15–16 — an unmatched Mollie credit is linked, from the page, to the
// end-of-stay complement of a finished platform stay found by name: the credit leaves « Non rattachés », the fiche shows the line and
// the 2,80 € reserve Mollie kept is a line of its own, expected. The credit and Mollie's account of its settlement are loaded straight into the plugin's
// tables: no Qonto or Mollie call is ever made.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import {
  seedBankCredits, clearBankSeed, seedMollieSettlement, setReservationAmounts, setReservationDates,
} from '../../fixtures/dbSeed.js';

const RUN = Date.now();
// Every date hangs on today: the server compares them with it (period start, the reserve's window).
const day = (offset) => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const dmy = (iso) => `${dm(iso)}/${iso.slice(0, 4)}`;
const START = day(-30);
const STAY_FROM = day(-38);
const STAY_TO = day(-35);
const PAID = day(-26);
const SETTLED = day(-22);
const RESERVE_DUE = (() => { const d = new Date(`${SETTLED}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 90); return d.toISOString().slice(0, 10); })();

test.afterAll(() => { clearBankSeed(); });

test('a Mollie credit is linked to a perçue complement of a finished fiche found by name, and its reserve becomes expected', async ({ page, request }) => {
  const property = await createProperty({ name: 'E2E autres fiches villa' });
  const client = await createClient({ firstName: 'Manoe', lastName: `Gruat${RUN}`, email: 'manoe@example.com' });
  const resa = await createReservation({ propertyId: property.id, clientId: client.id, startDate: day(60), endDate: day(63) });
  const id = resa.id || resa.reservationId;
  setReservationDates(id, STAY_FROM, STAY_TO);
  setReservationAmounts(id, {
    platform: 'Booking', finalPrice: 14, depositAmount: 0, balanceAmount: 0, depositPaid: 0, balancePaid: 0,
    endOfStayComplementAmount: 14, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: PAID,
  });
  seedBankCredits({ startDate: START, credits: [
    { id: `e2e-mollie-${RUN}`, amountCents: 1120, date: SETTLED, counterpartyName: 'Stichting Mollie Payments E2E', reference: 'REF T19274230.2611.91' },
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
  await expect(dialog.getByText(`Perçue le ${dm(PAID)}`, { exact: false })).toBeVisible();

  await dialog.locator('label').filter({ hasText: 'Complément de fin de séjour' }).getByRole('checkbox').check();
  await expect(dialog.getByText(new RegExp(`Retenue Mollie 2,80.* attendue sur cette ligne vers le ${dmy(RESERVE_DUE)}`))).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rattacher' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Rattacher' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Stichting Mollie Payments E2E')).toBeHidden();

  const fiche = await (await request.get(`/api/reservations/${id}`)).json();
  // payment-row-status rule 13 — the fiche's card keeps only the lines that ask for an action (a proposal, a gap): the immediate share is reconciled and the reserve awaits nothing the operator can act on, so no block.
  expect(fiche.pluginBlocks['online-payment'] || null).toBeNull();
  expect(String(fiche.endOfStayComplementPaidDate).slice(0, 10)).toBe(PAID);

  await page.goto(`/reservations/${id}`);
  await expect(page.getByText('Paiements').first()).toBeVisible({ timeout: 20_000 });
  // The row's own dated lines are still on the ledger: the card no longer repeats them.
  await expect(page.getByText('Versement immédiat').first()).toBeVisible();
  await expect(page.getByText(/Retenue Mollie/).first()).toBeVisible();
});

test('a credit whose amount equals a finished fiche\'s perçue row finds that fiche without typing, and links to it', async ({ page, request }) => {
  const property = await createProperty({ name: 'E2E montant exact villa' });
  const client = await createClient({ firstName: 'Ines', lastName: `Exact${RUN}`, email: 'ines@example.com' });
  const resa = await createReservation({ propertyId: property.id, clientId: client.id, startDate: day(60), endDate: day(63) });
  const id = resa.id || resa.reservationId;
  setReservationDates(id, STAY_FROM, STAY_TO);
  setReservationAmounts(id, {
    platform: 'Booking', finalPrice: 14, depositAmount: 0, balanceAmount: 0, depositPaid: 0, balancePaid: 0,
    endOfStayComplementAmount: 14, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: PAID,
  });
  seedBankCredits({ startDate: START, credits: [
    { id: `e2e-exact-${RUN}`, amountCents: 1400, date: day(-21), counterpartyName: 'GREENGO E2E', reference: 'payout' },
  ] });

  await page.goto('/finance/rapprochement');
  await page.getByRole('button', { name: 'Rattacher à des fiches' }).first().click({ timeout: 20_000 });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Fiches au montant exact')).toBeVisible();
  await expect(dialog.getByText(new RegExp(`Exact${RUN}`))).toBeVisible();
  await expect(dialog.getByText('Hors période')).toBeVisible();
  await expect(dialog.getByText(/Pas trouvé \? Tapez le nom du client/)).toBeVisible();

  await dialog.locator('label').filter({ hasText: 'Complément de fin de séjour' }).getByRole('checkbox').check();
  await expect(dialog.getByRole('button', { name: 'Rattacher' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Rattacher' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('GREENGO E2E')).toBeHidden();

  const fiche = await (await request.get(`/api/reservations/${id}`)).json();
  // payment-row-status rule 13 — a reconciled line asks for nothing: no card block; the row itself carries the bank's word.
  expect(fiche.pluginBlocks['online-payment'] || null).toBeNull();
  expect(fiche.ledger.rows.find((row) => row.key === 'endOfStayComplement').bank).toMatchObject({ state: 'done' });
});
