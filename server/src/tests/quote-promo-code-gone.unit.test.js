// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rules 3-4 — a quote whose promo use was given back and whose code is exhausted since is re-priced without the code's
// discount, before « Payer » asks and before the conversion; while the code allows it, nothing moves.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const START = addDaysToIsoDate(todayIso(), 150);
const END = addDaysToIsoDate(START, 2);
const propertyId = 9401;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Code épuisé')").run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Jo', 'Ng')").run().lastInsertRowid);
const quotes = devisModel.buildModel(db);

let answer = 'gone';
const asked = [];
function liveProvider() {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('promo', {}).promoCodes({
    judge: () => ({ none: true }), hold: () => ({ none: true }), confirm: () => undefined, release: () => {}, activeKinds: () => [], reclaim: (ref) => { asked.push(ref); return answer; },
  });
}

const discounted = (start = START, end = END) => quotes.create({
  propertyId, clientId, startDate: start, endDate: end, adults: 2, stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'NOEL25',
}).data.id;
const stored = (id) => db.prepare('SELECT stayDiscountMode, stayDiscountValue, finalPrice, kind FROM reservations WHERE id = ?').get(id);

test.beforeEach(() => { asked.length = 0; answer = 'gone'; liveProvider(); });

test('rule 4 — an exhausted code: the quote is re-priced without the discount (price, not just the label)', () => {
  const id = discounted();
  assert.deepEqual(stored(id), { stayDiscountMode: 'percent', stayDiscountValue: 10, finalPrice: 180, kind: 'devis' });
  assert.equal(quotes.settleGonePromo(id), true);
  assert.deepEqual(asked, [`lodging:${id}`]);
  assert.deepEqual(stored(id), { stayDiscountMode: null, stayDiscountValue: null, finalPrice: 200, kind: 'devis' });
});

test('rule 3 — the code can serve the quote again: nothing moves; a quote with no discount is not even asked', () => {
  answer = 'held';
  const id = discounted();
  assert.equal(quotes.settleGonePromo(id), false);
  assert.equal(stored(id).finalPrice, 180);
  const plain = quotes.create({ propertyId, clientId, startDate: addDaysToIsoDate(START, 10), endDate: addDaysToIsoDate(START, 12), adults: 2 }).data.id;
  asked.length = 0;
  assert.equal(quotes.settleGonePromo(plain), false);
  assert.deepEqual(asked, []);
});

test('rule 3 — the conversion of a quote whose code is exhausted creates the stay at the price without the discount', () => {
  const id = discounted(addDaysToIsoDate(START, 20), addDaysToIsoDate(START, 22));
  const converted = quotes.convertToReservation(id, { allowConflict: true });
  assert.equal(converted.ok, true);
  assert.deepEqual(stored(converted.data.reservationId), {
    stayDiscountMode: null, stayDiscountValue: null, finalPrice: 200, kind: 'reservation',
  });
});

test('nobody judges the codes: the quote is left as it is', () => {
  registry.reset();
  const id = discounted(addDaysToIsoDate(START, 30), addDaysToIsoDate(START, 32));
  assert.equal(quotes.settleGonePromo(id), false);
  assert.equal(stored(id).finalPrice, 180);
});
