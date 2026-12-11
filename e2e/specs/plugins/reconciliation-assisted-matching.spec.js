// @ts-check
// specs/accounting/reconciliation-assisted-matching.md rules 1–8 and 11–13 — « Rattacher des virements » on the fiche
// (plausible credits first, the search, two credits ticked at once, one gesture, the fiche marked received),
// then the page's counters as filters and « Tout confirmer ». One file, serial: the specs share the seeded
// bank connection, which is removed afterwards so the other specs see Qonto as not connected.
// The credits are loaded straight into the plugin's table: no Qonto call is ever made.
import { test, expect } from '../../fixtures/test.js';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { seedBankCredits, clearBankSeed, setReservationAmounts } from '../../fixtures/dbSeed.js';

const RUN = Date.now();
// The matcher finds a client's last name INSIDE a credit's counterparty (rule 2), so a fiche another run left open on the same base
// answers for these credits whenever its name is contained in theirs (« ToutAlpha » in « TOUTALPHA<run> »). Each run's names are
// its own: built on the run's tag, in letters, never a word another run's name could contain.
const TAG = RUN.toString(36).replace(/\d/g, (d) => 'qrstuvwxyz'[d]);
const LUCE = `Lu${TAG}`;
const CAM = [`Al${TAG}`, `Br${TAG}`];

// Every date is read from today: the matcher measures a credit against the fiche's due date (rule 2: ±15 days), never
// against the calendar, so only the gaps between the dates below matter. The stays lie ahead (the API refuses one in the
// past), the due dates and the credits a few days behind, the credit found by the search months behind.
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const DUE = -10;
const SINCE = day(-365);
const OTHER = day(-250);
const OTHER_SEARCH = `${OTHER.slice(8, 10)}/${OTHER.slice(5, 7)}`;

test.afterAll(() => { clearBankSeed(); });

test.describe.configure({ mode: 'serial' });

async function stay() {
  const property = await createProperty({ name: `E2E rapprochement villa ${TAG}` });
  const client = await createClient({ firstName: 'Luce', lastName: LUCE, email: 'luce@example.com' });
  const resa = await createReservation({ propertyId: property.id, clientId: client.id, startDate: day(30), endDate: day(33) });
  const id = resa.id || resa.reservationId;
  setReservationAmounts(id, { finalPrice: 300, depositAmount: 0, balanceAmount: 300, balanceDueDate: day(DUE), depositPaid: 0, balancePaid: 0 });
  return id;
}

test('two credits ticked at once are linked in one gesture and mark the fiche received', async ({ page, request }) => {
  const id = await stay();
  seedBankCredits({ startDate: SINCE, credits: [
    { id: `e2e-a-${RUN}`, amountCents: 15000, date: day(DUE - 5), counterpartyName: `M. ${LUCE.toUpperCase()}` },
    { id: `e2e-b-${RUN}`, amountCents: 15000, date: day(DUE - 2), counterpartyName: `${LUCE.toUpperCase()} LUCE` },
    { id: `e2e-c-${RUN}`, amountCents: 9900, date: OTHER, counterpartyName: 'AUTRE SOCIETE' },
  ] });

  await page.goto(`/reservations/${id}`);
  await page.getByRole('button', { name: 'Rattacher des virements' }).click({ timeout: 20_000 });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Correspondances probables')).toBeVisible();
  await expect(dialog.getByText(/Tous les virements disponibles \(\d+\)/)).toBeVisible();

  await dialog.getByLabel(/Nom, date/).fill(OTHER_SEARCH);
  await expect(dialog.getByText(/AUTRE SOCIETE/)).toBeVisible();
  await expect(dialog.getByText('Correspondances probables')).toBeVisible();
  await dialog.getByLabel(/Nom, date/).fill('');

  const boxes = dialog.getByRole('checkbox');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await expect(dialog.getByText('2 virements · 300,00 €')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rattacher' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Rattacher' }).click();
  await expect(dialog).toBeHidden();

  const fiche = await (await request.get(`/api/reservations/${id}`)).json();
  expect(fiche.balancePaid).toBe(1);
  expect(String(fiche.balancePaidDate).slice(0, 10)).toBe(day(DUE - 2));
});

test('390 px: the dialog is full screen, the footer stays reachable and nothing scrolls sideways', async ({ page }) => {
  const id = await stay();
  seedBankCredits({ startDate: SINCE, credits: [{ id: `e2e-m-${RUN}`, amountCents: 30000, date: day(DUE - 3), counterpartyName: `M. ${LUCE.toUpperCase()}` }] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/reservations/${id}`);
  await page.getByRole('button', { name: 'Rattacher des virements' }).click({ timeout: 20_000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').first().check();
  await expect(dialog.getByRole('button', { name: 'Rattacher' })).toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a counter filters, « Tout confirmer » writes the count the dialog announced', async ({ page, request }) => {
  const property = await createProperty({ name: `E2E tout confirmer villa ${TAG}` });
  const ids = [];
  for (const [i, name] of CAM.entries()) {
    const client = await createClient({ firstName: 'Cam', lastName: name, email: `cam${i}@example.com` });
    const resa = await createReservation({ propertyId: property.id, clientId: client.id, startDate: day(30 + i * 5), endDate: day(33 + i * 5) });
    const id = resa.id || resa.reservationId;
    setReservationAmounts(id, { finalPrice: 200 + i * 50, depositAmount: 0, balanceAmount: 200 + i * 50, balanceDueDate: day(DUE + i), depositPaid: 0, balancePaid: 0 });
    ids.push(id);
  }
  seedBankCredits({ startDate: SINCE, credits: [
    { id: `tc-a-${RUN}`, amountCents: 20000, date: day(DUE - 1), counterpartyName: CAM[0].toUpperCase() },
    { id: `tc-b-${RUN}`, amountCents: 25000, date: day(DUE), counterpartyName: CAM[1].toUpperCase() },
  ] });

  await page.goto('/finance/rapprochement');
  const proposed = page.getByRole('button', { name: /^À confirmer \d/ });
  await expect(proposed).toBeVisible({ timeout: 20_000 });
  await proposed.click();
  await expect(proposed).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/filter=proposed/);
  await page.keyboard.press('Escape');
  await expect(proposed).toHaveAttribute('aria-pressed', 'false');
  await proposed.click();

  await page.getByRole('button', { name: 'Tout confirmer' }).click();
  const dialog = page.getByRole('dialog');
  const announced = await dialog.getByText(/\d+ rapprochements? · /).innerText();
  const count = Number(announced.match(/^(\d+)/)[1]);
  expect(count).toBeGreaterThanOrEqual(2);
  await dialog.getByRole('button', { name: `Confirmer ${count}` }).click();
  await expect(page.getByText(`${count} rapprochements confirmés`)).toBeVisible();

  for (const id of ids) {
    const fiche = await (await request.get(`/api/reservations/${id}`)).json();
    expect(fiche.balancePaid).toBe(1);
  }
});
