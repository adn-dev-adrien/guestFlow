require('./isolatedDb');
// specs/options/baby-bed-count-independent.md rules 1 and 6, on a real database (the review of 2026-12-07): the cot's public
// `stock` counts every cot the property reaches, and a property that accepts no baby takes no cot on the site.
const test = require('node:test');
const assert = require('node:assert/strict');

// date-literal-ok: the clock is pinned on the line below or above; the stay sits after that pinned today
require('../../../domains/reservations/utils/reservationHelpers').getTodayIsoDate = () => '2027-01-01';
const db = require('../../../database');
const catalogCtl = require('../controllers/publicCatalogController');
const { clampBabyBeds } = require('../controllers/publicQuoteController');

// The boot seeds may already hold a global cot: the expectations count from it.
const { isBabyBedResource } = require('../../../domains/catalogue/utils/babyBedResource');
const seeded = db.prepare('SELECT * FROM resources').all().filter(isBabyBedResource).reduce((sum, r) => sum + Number(r.quantity || 0), 0);
const withBabies = Number(db.prepare("INSERT INTO properties (name, maxGuests, maxBabies) VALUES ('Gîte', 6, 2)").run().lastInsertRowid);
const noBaby = Number(db.prepare("INSERT INTO properties (name, maxGuests, maxBabies) VALUES ('Tente', 4, 0)").run().lastInsertRowid);
db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 2, 0, 'per_stay')").run();
const scoped = Number(db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid);
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(scoped, withBabies);

function res() {
  return { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

test('rule 6 — the cot\'s stock is the global cots plus the property\'s own, on every cot row it lists', () => {
  const r = res();
  catalogCtl.listResources({ params: { id: withBabies }, query: {}, headers: {} }, r);
  const cots = r.body.data.filter((item) => item.isBabyBed);
  assert.ok(cots.length > 0);
  cots.forEach((cot) => assert.equal(cot.stock, seeded + 3));
});

test('rule 6 — a property reaches only the global cots, not another property\'s', () => {
  const r = res();
  catalogCtl.listResources({ params: { id: noBaby }, query: {}, headers: {} }, r);
  r.body.data.filter((item) => item.isBabyBed).forEach((cot) => assert.equal(cot.stock, seeded + 2));
});

test('rule 1 — a property that accepts no baby takes no cot: the quote clamps to 0', () => {
  // date-literal-ok: the clock is pinned on the line below or above; the stay sits after that pinned today
  const stay = { startDate: '2027-07-03', endDate: '2027-07-05' };
  const tent = { ...stay, propertyId: noBaby, babyBeds: 2 };
  assert.equal(clampBabyBeds(tent), 0);
  assert.equal(tent.babyBeds, 0);
  const gite = { ...stay, propertyId: withBabies, babyBeds: 2 };
  assert.equal(clampBabyBeds(gite), seeded + 3);
  assert.equal(gite.babyBeds, 2);
});
