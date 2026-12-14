// specs/linen/bathrobe-stay-option.md §10 « After arrival nothing follows the party » (M7) — once the arrival baseline exists, a stored count that followed the party keeps its units
// when the party moves, and the stale alert tells the operator; before arrival the count still follows.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { typedCountAlerts } = require('../domains/reservations/utils/typedCounts');
const model = require('../domains/reservations/models/reservationsModel');

const ROBE = 8851;
db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests) VALUES (8851, 'Gite', 8, 8)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (8851, 'A', 'B')").run();
db.prepare("INSERT INTO options (id, title, price, priceType, countsAsBathrobe, autoOptionType) VALUES (?, 'Peignoir', 7, 'per_stay', 1, 'bathrobe')").run(ROBE);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (8851, ?)').run(ROBE);
const bookingId = Number(db.prepare("INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, platform, totalPrice, finalPrice, kind) VALUES (8851, 8851, '2099-03-01', '2099-03-03', 2, 'direct', 200, 200, 'reservation')").run().lastInsertRowid);
db.prepare("INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, countFollowsParty) VALUES (?, ?, 2, 7, 2, 'per_stay', 14, 0, 1)").run(bookingId, ROBE);

const quote = (line, party, extra = {}) => calculateReservationQuote({
  db, bookingId, propertyId: 8851, startDate: '2099-03-01', endDate: '2099-03-03', children: 0, teens: 0, babies: 0, adults: party, selectedOptions: [line], ...model.getPricingSnapshot(bookingId), ...extra,
}).optionLines.find((l) => l.optionId === ROBE);
const followed = { optionId: ROBE, quantity: 2, countFollowsParty: 1 };

test('before arrival a followed count follows the party', () => {
  const line = quote(followed, 4);
  assert.deepEqual([line.quantity, line.countFollowsParty], [4, 1]);
});

test('after arrival the same line keeps its stored units and no longer follows', () => {
  const line = quote(followed, 4, { arrivalExtrasBaseline: {} });
  assert.deepEqual([line.quantity, line.countFollowsParty, line.stayCount, line.countDefault], [2, 0, 2, 4]);
});

test('after arrival the stale alert tells the operator, with the default as the way back', () => {
  const line = quote(followed, 4, { arrivalExtrasBaseline: { 'opt:1': 10 } });
  const alerts = typedCountAlerts({ quoteLines: [line], requestLines: [followed], persons: 4, nights: 2, storedPersons: 2, storedNights: 2 });
  assert.equal(alerts.length, 1);
  assert.deepEqual([alerts[0].typed, alerts[0].applyCount, alerts[0].kind], [2, 4, 'persons']);
});

test('after arrival the operator can still type a count: « Appliquer » is a typed count equal to the default', () => {
  const line = quote({ optionId: ROBE, quantity: 4, stayCount: 4, countFollowsParty: 1 }, 4, { arrivalExtrasBaseline: {} });
  assert.deepEqual([line.quantity, line.countFollowsParty], [4, 0]);
});

test('after arrival a line the stay does not store yet still starts at the default', () => {
  const line = calculateReservationQuote({
    db, propertyId: 8851, startDate: '2099-03-01', endDate: '2099-03-03', children: 0, teens: 0, babies: 0, adults: 4, arrivalExtrasBaseline: {}, selectedOptions: [followed],
  }).optionLines.find((l) => l.optionId === ROBE);
  assert.deepEqual([line.quantity, line.countFollowsParty], [4, 1]);
});
