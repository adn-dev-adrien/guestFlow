// specs/linen/bathrobe-stay-option.md §10 (LOW a) — a count is offered on bath linen only when it is priced per person (it is the people served), and on the bathrobe:
// the site's quote and line, and the arrival SAS, say none for a bath linen priced otherwise. The guest shop has its own file (guest-app-shop-counts-per-person).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { engineOptionLine, optionCounts } = require('../domains/catalogue/utils/siteOptionLines');
const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { shimReadViews } = require('./readViewsFixture');

const PER_PERSON = { id: 1, autoOptionType: 'bathroom_linen', countsAsBathrobe: 0, priceType: 'per_person' };
const PER_STAY = { id: 2, autoOptionType: 'bathroom_linen', countsAsBathrobe: 0, priceType: 'per_stay' };

test('the site line: persons counts the people served for a per-person bath linen only', () => {
  assert.deepEqual(engineOptionLine({ optionId: 1, quantity: 1, persons: 2 }, PER_PERSON), { optionId: 1, quantity: 1, cardPersons: 2 });
  assert.deepEqual(engineOptionLine({ optionId: 2, quantity: 1, persons: 2 }, PER_STAY), { optionId: 2, quantity: 1 });
});

test('the quote announces a count on a per-person bath linen only', () => {
  const quote = { persons: 4, property: { maxGuests: 6 }, optionLines: [] };
  const kinds = optionCounts({ options: [PER_PERSON, PER_STAY], quote }).map((c) => [c.optionId, c.kind]);
  assert.deepEqual(kinds, [[1, 'persons']]);
});

test('the arrival SAS offers a count on a per-person bath linen only', () => {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, autoOptionType TEXT, price REAL DEFAULT 0, priceType TEXT DEFAULT 'per_stay');
    CREATE TABLE property_option_prices (propertyId INTEGER, optionId INTEGER, price REAL, PRIMARY KEY (propertyId, optionId));
  `);
  const stay = { propertyId: 7, adults: 2, teens: 1, children: 1, babies: 0, nights: [{}, {}], options: [], propertyMaxGuests: 6 };
  db.prepare("INSERT INTO options (id, autoOptionType, price, priceType) VALUES (1, 'bathroom_linen', 6, 'per_person')").run();
  const per = createReservationsModel(db).getBathLinenOfferForReservation(stay);
  assert.deepEqual([per.defaultCount, per.maxCount], [4, 6]);
  db.prepare("UPDATE options SET priceType = 'per_stay' WHERE id = 1").run();
  const flat = createReservationsModel(db).getBathLinenOfferForReservation(stay);
  assert.deepEqual([flat.available, flat.defaultCount, flat.maxCount], [true, 0, 0]);
});
