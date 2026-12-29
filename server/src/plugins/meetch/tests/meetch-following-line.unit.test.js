/**
 * specs/plugins/meetch-cancellation-insurance.md rules 31 and 33 — the whole booking is insured, to the cent and without the
 * line itself, and the guest's line follows the stay after a payment. A processor without the opt-in (Neat) keeps the
 * accommodation base and the freeze at the first payment.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { registry } = require('../../../domains/settings/ports/pluginHost');
const { quoteStoredReservation } = require('../../../domains/reservations/utils/storedReservationQuote');
const { createInsuranceProcessor } = require('../pricing');
const { insertRow } = require('../../../tests/testDb');
const { freshMeetchDb, fakeMeetchSettings, insertReservation, silentLogger, INSURANCE_OPTION_ID } = require('./meetchFixtures');

// Meetch's grid, 5 % of the insured amount, served from a « warm cache ».
const meetch = createInsuranceProcessor({
  settings: fakeMeetchSettings(), logger: silentLogger, buildClient: () => null,
  cacheModel: () => ({ getCachedPremium: (env, product, amountCents) => ({ premium: Math.round(amountCents * 0.05) / 100, fetchedAt: new Date().toISOString() }) }),
});

function live(t, processor = meetch) {
  t.mock.method(registry, 'all', () => [{ id: processor.id, quotePostProcessor: processor }]);
  t.mock.method(registry, 'isLive', () => true);
}

// 3 nights × 100 € with the line sold 15 € = 5 % of 300.
function soldStay(db, extra = {}) {
  const id = insertReservation(db, extra);
  db.prepare("UPDATE reservation_options SET totalPrice = 15, unitPrice = 15, billedUnits = 1, priceType = 'per_stay', insurancePremiumCents = 1500, insuranceMarginVatRate = 0 WHERE reservationId = ?").run(id);
  db.prepare('UPDATE reservations SET totalPrice = 300, finalPrice = 315, depositAmount = 94.5, balanceAmount = 220.5 WHERE id = ?').run(id);
  return id;
}
const addCleaning = (db, id) => insertRow(db, 'reservation_options', { reservationId: id, optionId: 20, quantity: 1, unitPrice: 80, billedUnits: 1, priceType: 'per_stay', totalPrice: 80, offered: 0 });
const quoteOf = (db, id) => quoteStoredReservation(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id));
const lineOf = (quote) => quote.optionLines.find((l) => Number(l.optionId) === INSURANCE_OPTION_ID).totalPrice;

test('rule 31 — options are insured with the accommodation, the line never insures itself, under a discount too', (t) => {
  live(t);
  const db = freshMeetchDb();
  const id = soldStay(db, { depositPaid: 0 });
  addCleaning(db, id);
  let quote = quoteOf(db, id);
  assert.deepEqual([quote.cancellationInsuredBookingAmount, lineOf(quote), quote.finalPrice], [380, 19, 399]);
  db.prepare("UPDATE reservations SET stayDiscountMode = 'percent', stayDiscountValue = 33 WHERE id = ?").run(id);
  quote = quoteOf(db, id);
  assert.equal(quote.cancellationInsuredBookingAmount, 254.6);
  assert.equal(lineOf(quote), 12.73);
  db.close();
});

test('rule 33 — after the acompte the line follows and the difference lands in the solde; a removal lowers it', (t) => {
  live(t);
  const db = freshMeetchDb();
  const id = soldStay(db, { depositPaid: 1 });
  assert.equal(lineOf(quoteOf(db, id)), 15);
  addCleaning(db, id);
  const quote = quoteOf(db, id);
  assert.equal(lineOf(quote), 19);
  assert.equal(quote.depositAmount, 94.5, 'what was received is never touched');
  assert.equal(quote.balanceAmount, 304.5, '399 less the acompte');
  db.prepare('DELETE FROM reservation_options WHERE reservationId = ? AND optionId = 20').run(id);
  assert.equal(lineOf(quoteOf(db, id)), 15);
  db.close();
});

test('rule 33 — after acompte and solde the difference is an arrival complement', (t) => {
  live(t);
  const db = freshMeetchDb();
  const id = soldStay(db, { depositPaid: 1, balancePaid: 1 });
  addCleaning(db, id);
  const quote = quoteOf(db, id);
  assert.equal(lineOf(quote), 19);
  assert.deepEqual([quote.depositAmount, quote.balanceAmount, quote.complementAmount], [94.5, 220.5, 84]);
  db.close();
});

test('rule 33 — a processor without the opt-in keeps the accommodation base and freezes at the first payment', (t) => {
  const seen = [];
  const neatLike = {
    id: 'neat-like', isReady: () => true, priceLive: async () => null,
    priceSync(snapshot) { seen.push(snapshot.accommodationAmount); return { cancellationInsurancePrice: snapshot.accommodationAmount * 0.05 }; },
  };
  live(t, neatLike);
  const db = freshMeetchDb();
  const id = soldStay(db, { depositPaid: 1 });
  addCleaning(db, id);
  assert.equal(lineOf(quoteOf(db, id)), 15);
  assert.equal(seen.at(-1), 300);
  db.close();
});
