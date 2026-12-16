// specs/linen/bathrobe-stay-option.md rule 2 (amends specs/resources/per-person-equipment.md rule 3) — two prices of one article: a hosted guest pays the property's price
// (the stay's row, and the price the session editor reads), an outside customer pays the article's base price.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createEquipment } = require('../equipment');
const { createController } = require('../controller');
const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

const BASE = 8;
const PROPERTY_PRICE = 5;
const robe = fx.newOption({ title: 'Peignoir', price: BASE, sellableExternally: 0 });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2, sessionMaxPeople: 8 });
fx.publishTerms();
fx.db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests) VALUES (7701, 'Gite', 6, 6)").run();
fx.db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (7701, ?)').run(robe);
fx.db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price) VALUES (7701, ?, ?)').run(robe, PROPERTY_PRICE);

const equipment = createEquipment({ db: fx.db });
const resourceRow = (id) => fx.db.prepare('SELECT * FROM resources WHERE id = ?').get(id);

function priceOf(query) {
  const controller = createController({ bookings: () => ({ getResourceForBooking: resourceRow }), equipment: () => equipment });
  let body;
  controller.equipmentPrice({ params: { id: bath }, query }, { json: (value) => { body = value; return value; }, status() { return this; } });
  return body;
}

test('an outside customer pays the base price of the article, property price or not', () => {
  const owed = fx.offer.equipmentFor({ resourceId: bath, people: 5, fulfilmentRef: 'x' });
  assert.deepEqual([owed.units, owed.line.unitCents], [3, BASE * 100]);
});

test('a hosted guest\'s stay row is priced at the property\'s price', () => {
  const quote = calculateReservationQuote({
    db: fx.db, propertyId: 7701, startDate: '2099-03-01', endDate: '2099-03-03', adults: 2, teens: 0, children: 0, babies: 0,
    selectedOptions: [{ optionId: robe, quantity: 3 }],
  });
  const line = quote.optionLines.find((l) => Number(l.optionId) === robe);
  assert.deepEqual([line.unitPrice, line.totalPrice], [PROPERTY_PRICE, 3 * PROPERTY_PRICE]);
});

test('the session editor\'s price follows the stay\'s property; without it, the base price', () => {
  const hosted = priceOf({ count: '3', propertyId: '7701' });
  assert.deepEqual([hosted.unitCents, hosted.totalCents], [PROPERTY_PRICE * 100, 3 * PROPERTY_PRICE * 100]);
  assert.match(hosted.text, /^3 × 5,00\s?€ = 15,00\s?€$/);
  const base = priceOf({ count: '3' });
  assert.deepEqual([base.unitCents, base.totalCents], [BASE * 100, 3 * BASE * 100]);
  const otherProperty = priceOf({ count: '3', propertyId: '999' });
  assert.equal(otherProperty.unitCents, BASE * 100, 'a property with no price of its own: the base price');
});

// specs/linen/bathrobe-stay-option.md rule 2 (§10, M3) — the offer's `equipmentFor` takes the stay's `propertyId`: a hosted guest's line reads the property's price of the article (what the fiche
// bills); an outside customer's line, or a call with no property, reads the base price.
test('a hosted line asked with the stay\'s property reads the property\'s price', () => {
  const owed = fx.offer.equipmentFor({
    resourceId: bath, count: 3, customer: 'hosted', propertyId: 7701,
  });
  assert.deepEqual([owed.units, owed.line.unitCents, owed.line.totalCents], [3, PROPERTY_PRICE * 100, 3 * PROPERTY_PRICE * 100]);
});

test('a hosted line with no property, or a property with no price of its own, reads the base price', () => {
  const none = fx.offer.equipmentFor({ resourceId: bath, count: 3, customer: 'hosted' });
  assert.deepEqual([none.line.unitCents, none.line.totalCents], [BASE * 100, 3 * BASE * 100]);
  const other = fx.offer.equipmentFor({
    resourceId: bath, count: 3, customer: 'hosted', propertyId: 999,
  });
  assert.equal(other.line.unitCents, BASE * 100);
});

test('an outside customer pays the base price whatever the property', () => {
  const owed = fx.offer.equipmentFor({ resourceId: bath, people: 5, propertyId: 7701 });
  assert.deepEqual([owed.units, owed.line.unitCents], [3, BASE * 100]);
});
