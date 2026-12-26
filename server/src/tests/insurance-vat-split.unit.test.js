// specs/pricing/pricing-components.md rule 131
/**
 * specs/payments/cancellation-insurance.md rule 36 (loop dec3 insurance-8) — a processor-priced insurance line is one line for the guest and two parts
 * for the VAT: the insurer's premium, exempt, and our margin at its own rate. The guest's line and total do not move. Fictional data only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const quotePostProcessors = require('../domains/catalogue/utils/quotePostProcessors');
const { registry } = require('../domains/settings/ports/pluginHost');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { buildReservationEngineInput } = require('../domains/reservations/utils/reservationEngineInput');
const { vatByRateOf } = require('../domains/pricing/utils/vatRecap');
const { testDb, insertRow, settings, property, client, option } = require('./testDb');

const INSURANCE = 10;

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

function stay(db, { paid = false, stored = null } = {}) {
  const id = insertRow(db, 'reservations', {
    kind: 'reservation', propertyId: 1, clientId: 1, startDate: '2027-07-01', endDate: '2027-07-11', platform: 'direct', adults: 2, checkInTime: '16:00', checkOutTime: '10:00', // date-literal-ok: fixed input of a pure function.
    ...(paid ? { depositPaid: 1, depositAmount: 100 } : {}),
  });
  insertRow(db, 'reservation_options', {
    reservationId: id, optionId: INSURANCE, quantity: 1, unitPrice: 65, billedUnits: 1, priceType: 'per_stay', totalPrice: 65, offered: 0, ...(stored || {}),
  });
  insertRow(db, 'reservation_options', { reservationId: id, optionId: 20, quantity: 1, unitPrice: 80, billedUnits: 1, priceType: 'per_stay', totalPrice: 80, offered: 0 });
  return id;
}

const answer = { cancellationInsurancePrice: 65, cancellationInsurancePremium: 50, cancellationInsuranceMarginVatRate: 20 };
const processorOf = (output) => ({ id: 'fake', isReady: () => true, priceLive: async () => null, priceSync: () => output });

function live(t, output = answer) {
  t.mock.method(registry, 'all', () => [{ id: 'fake', quotePostProcessor: processorOf(output) }]);
  t.mock.method(registry, 'isLive', () => true);
}

function quoteOf(db, id) {
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const engineInput = buildReservationEngineInput(db, reservation);
  return quotePostProcessors.applySync({ engineInput, quote: calculateReservationQuote(engineInput), calculate: calculateReservationQuote });
}
const lineOf = (quote) => quote.optionLines.find((l) => Number(l.optionId) === INSURANCE);

test('rule 36 — the guest line and total do not move; the line carries its split', (t) => {
  const db = seed();
  const id = stay(db);
  const without = quoteOf(db, id);
  live(t);
  const quote = quoteOf(db, id);
  assert.equal(lineOf(quote).totalPrice, 65);
  assert.equal(quote.totalStayPrice, without.totalStayPrice);
  assert.deepEqual([lineOf(quote).insurancePremiumCents, lineOf(quote).insuranceMarginVatRate], [5000, 20]);
  db.close();
});

test('rule 36 — the recap by rate prints the premium exempt and the margin at its rate, adding up to the VAT of the quote', (t) => {
  const db = seed();
  live(t);
  const quote = quoteOf(db, stay(db));
  const rows = vatByRateOf(quote);
  const at = (rate) => rows.find((r) => r.rate === rate);
  // 50 € of premium exempt; 15 € of margin at 20 % (VAT 2,50); the 10 % row keeps the nights and the cleaning only.
  assert.deepEqual([at(0).base, at(0).vat], [50, 0]);
  assert.deepEqual([at(20).base, at(20).vat], [12.5, 2.5]);
  assert.equal(at(10).ttc, Math.round((quote.accommodationNetPrice + quote.accommodationVatAmount + 80) * 100) / 100);
  assert.equal(Math.round(rows.reduce((sum, r) => sum + r.vat * 100, 0)) / 100, quote.totalVatAmount);
  db.close();
});

test('rule 36 — a processor that sends no premium leaves the line unsplit, in the options family as before', (t) => {
  const db = seed();
  live(t, { cancellationInsurancePrice: 65 });
  const quote = quoteOf(db, stay(db));
  assert.equal(lineOf(quote).insurancePremiumCents, undefined);
  assert.equal(quote.insuranceVat, undefined);
  assert.equal(vatByRateOf(quote).some((r) => r.rate === 0), false);
  db.close();
});

test('rule 36 — a stored line keeps the split it was priced with, whatever the processor says later', (t) => {
  const db = seed();
  const id = stay(db, { paid: true, stored: { insurancePremiumCents: 4000, insuranceMarginVatRate: 10 } });
  live(t);
  const line = lineOf(quoteOf(db, id));
  assert.deepEqual([line.totalPrice, line.insurancePremiumCents, line.insuranceMarginVatRate], [65, 4000, 10]);
  db.close();
});

test('rule 36 — a stored line sold before the split existed stays unsplit', (t) => {
  const db = seed();
  live(t);
  const line = lineOf(quoteOf(db, stay(db, { paid: true })));
  assert.equal(line.insurancePremiumCents, undefined);
  db.close();
});
