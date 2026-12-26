/**
 * specs/payments/cancellation-insurance.md rule 8 (loop dec3 insurance-2) — the sold insurance line follows the stay while no money is engaged
 * (acompte, solde, complement or an installment), a ready processor pricing it; the first payment freezes it.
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
  insertRow(db, 'property_options', { propertyId: 1, optionId: INSURANCE });
  client(db, { id: 1, firstName: 'Jeanne', lastName: 'Durand', email: 'j@x.fr' });
  return db;
}

// 3 nights sold with the line at 6,5 % of 300 = 19,50; then the stay grows to 5 nights.
function soldStay(db, paid = {}) {
  const id = insertRow(db, 'reservations', { kind: 'reservation', propertyId: 1, clientId: 1, startDate: '2027-07-01', endDate: '2027-07-06', platform: 'direct', adults: 2, checkInTime: '16:00', checkOutTime: '10:00', ...paid }); // date-literal-ok: fixed input of a pure function.
  insertRow(db, 'reservation_options', { reservationId: id, optionId: INSURANCE, quantity: 1, unitPrice: 19.5, billedUnits: 1, priceType: 'per_stay', totalPrice: 19.5, offered: 0 });
  return id;
}

const processor = { id: 'fake', isReady: () => true, priceSync: (snapshot) => ({ cancellationInsurancePrice: Math.round(snapshot.accommodationAmount * RATE * 100) / 100 }), priceLive: async () => null };

function insuranceTotal(db, id) {
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const engineInput = buildReservationEngineInput(db, reservation);
  const quote = quotePostProcessors.applySync({ engineInput, quote: calculateReservationQuote(engineInput), calculate: calculateReservationQuote });
  return quote.optionLines.find((l) => Number(l.optionId) === INSURANCE).totalPrice;
}

test('rule 8 — an unpaid stay edited after the sale: the line follows (32,50 on 500 €), a cold cache keeps the stored line', (t) => {
  const db = seed();
  const id = soldStay(db);
  t.mock.method(registry, 'all', () => [{ id: 'fake', quotePostProcessor: processor }]);
  t.mock.method(registry, 'isLive', () => true);
  assert.equal(insuranceTotal(db, id), 32.5);
  t.mock.method(processor, 'priceSync', () => null);
  assert.equal(insuranceTotal(db, id), 19.5);
  db.close();
});

test('rule 8 — frozen from the first payment: acompte, solde, complement or an installment', (t) => {
  t.mock.method(registry, 'all', () => [{ id: 'fake', quotePostProcessor: processor }]);
  t.mock.method(registry, 'isLive', () => true);
  for (const paid of [{ depositPaid: 1 }, { balancePaid: 1 }, { complementPaid: 1 }, { installmentsPaidAmount: 100 }]) {
    const db = seed();
    assert.equal(insuranceTotal(db, soldStay(db, paid)), 19.5, JSON.stringify(paid));
    db.close();
  }
});
