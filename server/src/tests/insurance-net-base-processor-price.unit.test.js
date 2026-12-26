/**
 * specs/payments/cancellation-insurance.md rule 30 (loop dec3 insurance-1) — ONE server-computed base: what the guest really pays for the stay after every
 * discount (the insurance line excluded). The processor prices it, the guest line is exactly that price, and the line takes no share of the stay discount.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const quotePostProcessors = require('../domains/catalogue/utils/quotePostProcessors');
const { registry } = require('../domains/settings/ports/pluginHost');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { buildReservationEngineInput } = require('../domains/reservations/utils/reservationEngineInput');
const { testDb, insertRow, settings, property, client, option } = require('./testDb');

const INSURANCE = 10;
const RATE = 0.065;

function seed() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Lodge', basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay', defaultCheckIn: '16:00', defaultCheckOut: '10:00' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: '[{"startDate":"2020-01-01","endDate":"2099-12-31"}]' });
  option(db, { id: INSURANCE, title: 'Assurance annulation', priceType: 'per_night', price: 3, isCancellationInsurance: 1 });
  option(db, { id: 20, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: INSURANCE });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 20 });
  client(db, { id: 1, firstName: 'Jeanne', lastName: 'Durand', email: 'j@x.fr' });
  return db;
}

// 10 nights × 100 € = 1 000 €.
function soldStay(db, { mode, value, withOption = false }) {
  const id = insertRow(db, 'reservations', {
    kind: 'reservation', propertyId: 1, clientId: 1, startDate: '2027-07-01', endDate: '2027-07-11', platform: 'direct', adults: 2, checkInTime: '16:00', checkOutTime: '10:00', // date-literal-ok: fixed input of a pure function.
    stayDiscountMode: mode, stayDiscountValue: value,
  });
  insertRow(db, 'reservation_options', { reservationId: id, optionId: INSURANCE, quantity: 1, unitPrice: 65, billedUnits: 1, priceType: 'per_stay', totalPrice: 65, offered: 0 });
  if (withOption) insertRow(db, 'reservation_options', { reservationId: id, optionId: 20, quantity: 1, unitPrice: 80, billedUnits: 1, priceType: 'per_stay', totalPrice: 80, offered: 0 });
  return id;
}

const seen = [];
const processor = {
  id: 'fake', isReady: () => true, priceLive: async () => null,
  priceSync(snapshot) {
    seen.push(snapshot.accommodationAmount);
    // The premium on the declared amount, the margin on the same amount: the guest's line.
    return { cancellationInsurancePrice: Math.round(snapshot.accommodationAmount * RATE * 100) / 100 };
  },
};

function quoteOf(db, id) {
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const engineInput = buildReservationEngineInput(db, reservation);
  return quotePostProcessors.applySync({ engineInput, quote: calculateReservationQuote(engineInput), calculate: calculateReservationQuote });
}
const lineOf = (quote) => quote.optionLines.find((l) => Number(l.optionId) === INSURANCE);

function live(t) {
  seen.length = 0;
  t.mock.method(registry, 'all', () => [{ id: 'fake', quotePostProcessor: processor }]);
  t.mock.method(registry, 'isLive', () => true);
}

test('rule 30 — a 50 % promo code on 1 000 €: base 500, guest line 32,50 to the cent, declared amount 500', (t) => {
  const db = seed();
  live(t);
  const quote = quoteOf(db, soldStay(db, { mode: 'percent', value: 50 }));
  assert.equal(seen.at(-1), 500);
  assert.equal(lineOf(quote).totalPrice, 32.5);
  assert.equal(quote.cancellationInsuredAmount, 500);
  assert.equal(quote.cancellationInsuredLineTotal, 32.5);
  db.close();
});

test('rule 30 — a 216 € fixed code with an option: the line takes no share, the base is the accommodation less its own share', (t) => {
  const db = seed();
  live(t);
  const quote = quoteOf(db, soldStay(db, { mode: 'amount', value: 216, withOption: true }));
  // 216 € shared over the accommodation (1 000) and the option (80) only: accommodation share 200 -> base 800.
  assert.equal(quote.cancellationInsuredAmount, 800);
  assert.equal(seen.at(-1), 800);
  assert.equal(lineOf(quote).totalPrice, 52);
  assert.equal(quote.cancellationInsuredLineTotal, 52);
  db.close();
});

test('rule 30 — a 20 % code: 1 000 → 800, line 52 (no 1-cent drift of a pro-rata share)', (t) => {
  const db = seed();
  live(t);
  const quote = quoteOf(db, soldStay(db, { mode: 'percent', value: 20 }));
  assert.equal(lineOf(quote).totalPrice, 52);
  assert.equal(quote.cancellationInsuredAmount, 800);
  db.close();
});

test('rule 30 — without a processor the line stays a covered line of the discount (devis-discount-line rule 2)', () => {
  const db = seed();
  const id = soldStay(db, { mode: 'percent', value: 50 });
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const quote = calculateReservationQuote(buildReservationEngineInput(db, reservation));
  assert.equal(quote.cancellationInsuredLineTotal, 32.5);
  assert.equal(lineOf(quote).processorPriced, undefined);
  db.close();
});
