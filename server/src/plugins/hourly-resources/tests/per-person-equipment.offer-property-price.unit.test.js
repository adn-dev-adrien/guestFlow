// specs/linen/bathrobe-stay-option.md rule 2 (§10, M3) — the offer's `equipmentFor` takes the stay's `propertyId`: a hosted guest's line reads the
// property's price of the article (what the fiche bills); an outside customer's line, or a call with no property, reads the base price.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

const BASE = 8;
const PROPERTY_PRICE = 5;
const robe = fx.newOption({ title: 'Peignoir', price: BASE, sellableExternally: 0 });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2, sessionMaxPeople: 8 });
fx.publishTerms();
fx.db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests) VALUES (7702, 'Gite', 6, 6)").run();
fx.db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (7702, ?)').run(robe);
fx.db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price) VALUES (7702, ?, ?)').run(robe, PROPERTY_PRICE);

test('a hosted line asked with the stay\'s property reads the property\'s price', () => {
  const owed = fx.offer.equipmentFor({
    resourceId: bath, count: 3, customer: 'hosted', propertyId: 7702,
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
  const owed = fx.offer.equipmentFor({ resourceId: bath, people: 5, propertyId: 7702 });
  assert.deepEqual([owed.units, owed.line.unitCents], [3, BASE * 100]);
});
