// specs/payments/deposit-blocks-the-dates.md rule 18 and specs/payments/payment-links-vat.md rule 10 (audit 2026-10-27,
// finding 3) — a `full` payment link charges exactly what its payment marks paid: the acompte plus the
// solde, i.e. the pre-arrival amount, tourist tax included and the arrival complement excluded.
//
// It used to charge `finalPrice` — tourist tax left out, complement lines kept in — and then tick the
// whole solde paid: 3 nights × 100 + ménage 80 with 6 € of tax charged 380 € and booked 386 € as
// received; with the ménage routed to the Complément the guest paid 380 € for a 306 € solde and was
// asked for the 80 € ménage again on arrival.
const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { __test: { resolveAmountCents, resolveVatComponents } } = require('../domains/payments/controllers/paymentsController');
const { storedLinkComponents } = require('../domains/reservations/utils/storedLinkComponents');
const { linkAmountCents } = require('../domains/finance/utils/ledgerLinks');
const { processPaidLink } = require('../domains/payments/utils/paymentPollRunner');
const { LINK_TITLES } = require('../domains/payments/utils/paymentRequestService');
const { testDb, insertRow, settings, property, option, reservation } = require('./testDb');

const CLEANING = 20;

function engineDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, {
    id: 1, name: 'Gîte', defaultCheckIn: '16:00', touristTaxPerDayPerPerson: 1,
    basePriceIncludedGuests: 2, extraGuestPrice: 20, extraGuestPriceUnit: 'per_night',
  });
  insertRow(db, 'pricing_rules', { propertyId: 1, pricePerNight: 100, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' }); // date-literal-ok: a tariff window of the fixture, the test passes its own dates
  option(db, { id: CLEANING, title: 'Ménage', price: 80 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: CLEANING });
  return db;
}

// The audit scenario: 3 nights × 100 + ménage 80, 2 adults, tax 1 €/adult/night, arrival in 3 days
// (last-minute → no acompte, one full payment).
function quote({ cleaningInComplement = false } = {}) {
  const db = engineDb();
  return calculateReservationQuote({
    db, propertyId: 1, adults: 2, children: 0, teens: 0, startDate: '2026-05-01', endDate: '2026-05-04',
    platform: 'direct', bookingDate: '2026-04-28', customOptions: [], selectedResources: [],
    selectedOptions: [{ optionId: CLEANING, quantity: 1, ...(cleaningInComplement ? { inComplement: 1 } : {}) }],
  });
}

test('audit scenario: the full link charges the solde 386 €, tourist tax included', () => {
  const q = quote();
  assert.equal(q.finalPrice, 380);
  assert.equal(q.touristTaxTotal, 6);
  assert.equal(q.depositAmount, 0, 'last-minute: no acompte');
  assert.equal(q.balanceAmount, 386);
  assert.equal(resolveAmountCents(1, 'full', {}, () => q), 38600, 'never finalPrice (380)');
  const basket = resolveVatComponents(1, 'full', () => q);
  assert.deepEqual(basket.components.map((c) => [c.grossCents, c.taxable]), [[38000, true], [600, false]],
    'the tax rides on a 0 % line, like the solde');
});

test('a line routed to the Complément is not charged by the full link', () => {
  const q = quote({ cleaningInComplement: true });
  assert.equal(q.complementAmount, 80);
  assert.equal(q.preArrivalAmount, 306);
  assert.equal(resolveAmountCents(1, 'full', {}, () => q), 30600, 'the guest no longer pays the ménage twice');
  const basket = resolveVatComponents(1, 'full', () => q);
  assert.deepEqual(basket.components.map((c) => c.grossCents), [30000, 600]);
});

test('a reservation (stored columns): full = acompte + solde, basket split like the solde', () => {
  const lastMinute = { depositAmount: 0, balanceAmount: 386, finalPrice: 380, touristTaxTotal: 6 };
  assert.equal(resolveAmountCents(1, 'full', lastMinute, () => null), 38600);
  const withDeposit = { depositAmount: 114, balanceAmount: 272, finalPrice: 380, touristTaxTotal: 6 };
  assert.equal(resolveAmountCents(1, 'full', withDeposit, () => null), 38600);
  assert.equal(linkAmountCents('full', withDeposit), 38600, 'the stale-link check reads the same figure');

  const opts = { vatRatePercent: 10, taxOnArrival: false, titles: LINK_TITLES };
  assert.deepEqual(storedLinkComponents(withDeposit, 'full', opts).components.map((c) => [c.grossCents, c.taxable]),
    [[38000, true], [600, false]]);
  assert.deepEqual(storedLinkComponents(withDeposit, 'full', { ...opts, taxOnArrival: true }).components.map((c) => c.grossCents),
    [38600], 'tax paid on arrival: no tax line');
});

// ── What the paid link records ────────────────────────────────────────────────────────────────

function pollDb(row) {
  const db = testDb();
  reservation(db, { id: 1, kind: 'reservation', ...row });
  return db;
}

async function payFullLink(row, amountCents) {
  const database = pollDb(row);
  const recorded = [];
  const result = await processPaidLink({
    database, devisModel: {},
    paymentLinksModel: { markPaid: () => ({ flipped: true }) },
    link: { id: 9, reservationId: 1, type: 'full', amountCents },
    paidPayment: { paidAt: '2026-04-28T10:00:00Z' },
    recordPayment: (p) => recorded.push(p.bucket),
    emitPluginEvent: () => {},
  });
  return { result, recorded };
}

test('a paid 386 € full link marks the solde paid — no « amount changed » rebooking', async () => {
  const { result, recorded } = await payFullLink({ depositAmount: 0, balanceAmount: 386, finalPrice: 380 }, 38600);
  assert.equal(result.effect, 'balance-marked', 'the link charged what the row asks for');
  assert.deepEqual(recorded, ['balance']);
});

test('a full link over an acompte records both the acompte and the solde', async () => {
  const { result, recorded } = await payFullLink({ depositAmount: 114, balanceAmount: 272, finalPrice: 380 }, 38600);
  assert.equal(result.effect, 'balance-marked');
  assert.deepEqual(recorded, ['full'], 'acompte then solde — the acompte is never left open');
});
