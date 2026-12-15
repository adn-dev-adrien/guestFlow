// specs/payments/quote-full-or-installments.md rule 16 + direct-installments rule 3 — a plan redrawn at conversion never gives two installments the same day:
// three installments need three days before the arrival, two need two, closer than that there is no plan to build and the devis answers « no-offer ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { datesAtConversion, countAtConversion, amountsAtConversion } = require('../domains/pricing/utils/quoteInstallmentOffer');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { todayIso } = require('../shared/localDate');

const { db, inDays } = f;
f.seed();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

const stale = ['2026-12-01', '2026-12-10', '2026-12-20']; // date-literal-ok: printed dates only compared with the injected day
const redraw = (today, startDate) => datesAtConversion({ printedDates: stale, startDate, today });

test('rule 16 — arrival 1 or 2 days away: never two installments on one day (today 12-14, start 12-16 was [12-14, 12-15, 12-15])', () => {
  assert.deepEqual(redraw('2026-12-14', '2026-12-16'), ['2026-12-14', '2026-12-15'], 'two days: two installments'); // date-literal-ok: pure date arithmetic
  assert.equal(countAtConversion({ printedDates: stale, startDate: '2026-12-15', today: '2026-12-14' }), 0, 'one day: no plan'); // date-literal-ok: pure date arithmetic
  assert.equal(countAtConversion({ printedDates: stale, startDate: '2026-12-14', today: '2026-12-14' }), 0, 'the arrival day: no plan'); // date-literal-ok: pure date arithmetic
  assert.deepEqual(redraw('2026-12-14', '2026-12-17'), ['2026-12-14', '2026-12-15', '2026-12-16'], 'three days: three distinct days'); // date-literal-ok: pure date arithmetic
  ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-25', '2027-02-01'].forEach((start) => { // date-literal-ok: pure date arithmetic
    const dates = redraw('2026-12-14', start);
    assert.equal(new Set(dates).size, dates.length, `${start}: distinct`);
  });
});

test('rule 16 — the printed amounts fold into the installments that fit: the last takes what the dropped ones asked', () => {
  assert.deepEqual(amountsAtConversion([100000, 100000, 100000], 3), [100000, 100000, 100000]);
  assert.deepEqual(amountsAtConversion([100000, 100000, 100000], 2), [100000, 200000]);
});

function devisArriving(inNDays) {
  const created = devisModel.create(f.stayBody({ startDate: inDays(inNDays), endDate: inDays(inNDays + 1) }));
  assert.ok(created.data, JSON.stringify(created));
  return created.data.id;
}
// A devis printed long ago (Acompte date past), paid when the arrival is close: the snapshot is the old offer, the dates are drawn again.
function printedLongAgo(id) {
  db.prepare('UPDATE app_settings SET quoteValidityDays = 90 WHERE id = 1').run();
  const offer = { full: { amount: 3000, dueDate: addDaysToIsoDate(todayIso(), -40) }, total: 3000, installments: [1, 2, 3].map((n) => ({ number: n, amount: 1000, dueDate: addDaysToIsoDate(todayIso(), -40 + n * 5) })), printedAt: '2020-01-01T00:00:00.000Z' };
  db.prepare('UPDATE reservations SET quoteOfferSnapshot = ?, depositAmount = 0, balanceAmount = 3000 WHERE id = ?').run(JSON.stringify(offer), id);
}

test('rule 16 — a devis paid two days before the arrival builds a two-installment plan on two distinct days; one day before, it is not confirmed (no-offer)', () => {
  const two = devisArriving(2);
  printedLongAgo(two);
  const done = confirmDevisPayment(db, { devisId: two, amountCents: 100000, source: 'transfer' }, { emit() {} });
  assert.equal(done.ok, true, JSON.stringify(done));
  const plan = installmentsModel.listFor(done.reservationId);
  assert.equal(plan.length, 2);
  assert.deepEqual(plan.map((p) => p.dueDate), [todayIso(), addDaysToIsoDate(todayIso(), 1)]);
  assert.deepEqual(plan.map((p) => p.amountCents), [100000, 200000]);

  const one = devisArriving(1);
  printedLongAgo(one);
  const refused = confirmDevisPayment(db, { devisId: one, amountCents: 100000, source: 'transfer' }, { emit() {} });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'no-offer');
  assert.equal(db.prepare('SELECT convertedReservationId FROM reservations WHERE id = ?').get(one).convertedReservationId, null, 'nothing converted');
});
