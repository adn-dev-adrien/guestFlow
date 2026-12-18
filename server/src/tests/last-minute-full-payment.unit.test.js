// specs/payments/deposit-blocks-the-dates.md §3.2 (implementing specs/payments/online-payments-qonto.md §3.7) — a direct
// stay starting inside the property's solde window has no acompte: the guest owes ONE payment. Every
// explicit intent above the rule (paid, disabled, hand-set acompte, platform) keeps precedence.

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { isLastMinuteStay, resolveBalanceDueDate } = require('../domains/pricing/utils/paymentSchedule');
const { testDb, insertRow, settings, property } = require('./testDb');

function createDb() {
  const db = testDb();
  // The old tables carried neither switch, which the engine read as « acompte on »; the real defaults are off.
  settings(db, { vatRate: 10, directDepositEnabled: 1 });
  property(db, { id: 1, name: 'Gite', depositPercent: 30, depositEnabled: 1 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

// 2 nights × 100 € = 200 €. The stay dates move per test; the booking day stays put.
const BASE = {
  propertyId: 1, bookingDate: '2026-03-01',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false, platform: 'direct',
};

// Stay dates relative to the 2026-03-01 booking day.
const AHEAD    = { startDate: '2026-04-01', endDate: '2026-04-03' }; // 31 days out
const ON_EDGE  = { startDate: '2026-03-31', endDate: '2026-04-02' }; // exactly 30 days out
const IMMINENT = { startDate: '2026-03-11', endDate: '2026-03-13' }; // 10 days out

// ── The pure predicate ───────────────────────────────────────────────────────

test('isLastMinuteStay: the threshold is inclusive, and an unusable date never triggers it', () => {
  const at = (startDate) => isLastMinuteStay({ bookingDate: '2026-03-01', startDate, balanceDaysBefore: 30 });
  assert.equal(at('2026-04-01'), false, '31 days out — there is time to collect an acompte');
  assert.equal(at('2026-03-31'), true, 'exactly 30 days out is last-minute (spec §3.7 edge case)');
  assert.equal(at('2026-03-11'), true, '10 days out');
  assert.equal(isLastMinuteStay({ startDate: '2026-03-11', balanceDaysBefore: 30 }), false, 'no booking date → no switch');
  assert.equal(isLastMinuteStay({ bookingDate: '2026-03-01', balanceDaysBefore: 30 }), false, 'no start date → no switch');
  assert.equal(isLastMinuteStay({ bookingDate: '2026-03-01', startDate: '2026-03-11' }), true, 'defaults to the 30-day policy');
});

// ── The engine ───────────────────────────────────────────────────────────────

test('a stay booked with time to spare keeps its acompte', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...AHEAD, db });
  assert.equal(q.depositAmount, 60, '30 % of 200 €');
  assert.equal(q.balanceAmount, 140);
  db.close();
});

test('a stay starting inside the solde window owes one payment, not an acompte + a solde', () => {
  const db = createDb();
  for (const [label, dates] of [['on the threshold', ON_EDGE], ['well inside', IMMINENT]]) {
    const q = calculateReservationQuote({ ...BASE, ...dates, db });
    assert.equal(q.depositAmount, 0, `${label}: no acompte`);
    assert.equal(q.balanceAmount, 200, `${label}: the whole pre-arrival total in one payment`);
    assert.equal(q.depositDueDate, null, `${label}: no deadline for money nobody owes`);
  }
  db.close();
});

test('without a booking date the engine cannot know, and leaves the split alone', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...IMMINENT, db, bookingDate: null });
  assert.equal(q.depositAmount, 60, 'a stateless quote keeps the historic derivation');
  db.close();
});

test('an acompte already paid is never taken away by the rule', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, ...IMMINENT, db, depositPaid: true, depositAmount: 60, balanceAmount: 140,
  });
  assert.equal(q.depositAmount, 60, 'collected money is frozen, whatever the dates say');
  assert.equal(q.balanceAmount, 140);
  db.close();
});

test('an acompte set by hand wins over the rule — the operator decides', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...IMMINENT, db, depositAmountOverride: 50 });
  assert.equal(q.depositAmount, 50);
  assert.equal(q.balanceAmount, 150);
  db.close();
});

test('a platform booking is untouched: no acompte before, no acompte after, payout schedule intact', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...IMMINENT, db, platform: 'Airbnb' });
  assert.equal(q.depositAmount, 0, 'a platform takes no acompte, as before');
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.balanceDueDate, '2026-03-23', 'departure + the 10-day payout delay, not a quote date');
  db.close();
});

// ── The deadline of the single payment (rule 7) ──────────────────────────────

test('a last-minute DEVIS owes its single payment on its validity date', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, ...IMMINENT, db, kind: 'devis', validUntil: '2026-03-09',
  });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceDueDate, '2026-03-09', 'the day up to which the quote promises the dates');
  db.close();
});

// D23 (rule 19, 2026-11-09): 31 days out with a 03-09 validity, the solde (03-02) fell before the acompte (03-09);
// such a devis owes one payment now. A devis whose solde falls after its validity date keeps the split.
test('a devis that still carries an acompte keeps the stay-relative solde date', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, startDate: '2026-05-01', endDate: '2026-05-03', db, kind: 'devis', validUntil: '2026-03-09', // date-literal-ok: pure engine, booking day injected
  });
  assert.equal(q.depositAmount, 60);
  assert.equal(q.depositDueDate, '2026-03-09'); // date-literal-ok: pure engine, booking day injected
  assert.equal(q.balanceDueDate, '2026-04-01', 'arrival − 30 days, unchanged'); // date-literal-ok: pure engine, booking day injected
  db.close();
});

test('rule 19 — a devis whose solde would fall before its validity date owes one payment on that date', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, ...AHEAD, db, kind: 'devis', validUntil: '2026-03-09', // date-literal-ok: pure engine, booking day injected
  });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.depositDueDate, null);
  assert.equal(q.balanceDueDate, '2026-03-09'); // date-literal-ok: pure engine, booking day injected
  db.close();
});

test('a last-minute RESERVATION owes it on the solde date, clamped to the booking day', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...IMMINENT, db });
  assert.equal(q.balanceDueDate, '2026-03-01', 'the clamp: never before the day it was booked');
  db.close();
});

test('resolveBalanceDueDate: the validity date only applies when the caller asks for it', () => {
  const args = { hasBalance: true, startDate: '2026-03-11', bookingDate: '2026-03-01', validUntil: '2026-03-09' };
  assert.equal(resolveBalanceDueDate({ ...args, dueOnValidUntil: true }), '2026-03-09');
  assert.equal(resolveBalanceDueDate({ ...args, dueOnValidUntil: false }), '2026-03-01', 'clamped derivation');
  assert.equal(resolveBalanceDueDate({ ...args, dueOnValidUntil: true, validUntil: null }), '2026-03-01',
    'no validity date stored → fall back to the derivation rather than to nothing');
});
