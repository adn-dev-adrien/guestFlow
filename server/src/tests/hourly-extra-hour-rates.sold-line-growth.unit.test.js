// specs/resources/hourly-extra-hour-rates.md rule 9 (loop r2 R2-1) — a SOLD bath line whose hours change follows the same day-band ranks as the same hours on a new
// stay: the added hours at the first / following rates after the free minutes, a reduction refunding what those hours cost fresh, never the first-hour rate
// per added hour nor the average per removed one. An unchanged line, a frozen sale within its sold hours and an offered line keep their stored figure.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { skipWithout } = require('../plugins/sdk/testing');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { liveHourlyResources, withdrawHourlyResources } = require('./hourlyResourcesFixture');
const { testDb, insertRow, property } = require('./testDb');

const SKIP = { skip: skipWithout(['hourly-resources']) };

function build(freeMinutes) {
  const db = testDb();
  property(db, { id: 1, name: 'M', balanceDaysBefore: 7 }); // the old table's balance lead time
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120 });
  insertRow(db, 'resources', {
    id: 14, name: 'Bain', quantity: 1, price: 30, priceType: 'per_hour', isComplex: 1, showsPlanningCard: 1, slotDuration: 30,
    hourlyEveningStart: '20:00', hourlyEveningRate: 50, hourlyNextDayRate: 20, hourlyNextEveningRate: 40, openTime: '11:00', closeTime: '22:00',
    minimumUsageMinutes: 60, // the old table's default
  });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 14, price: null, freeMinutes });
  return db;
}

const BASE = { propertyId: 1, startDate: '2030-07-10', endDate: '2030-07-13', adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [] }; // date-literal-ok: pure quote, no clock
const total = (db, selected, locked) => {
  const q = calculateReservationQuote({
    ...BASE, db, selectedResources: [{ resourceId: 14, ...selected }], ...(locked ? { lockedResourceLines: [locked] } : {}),
  });
  assert.ok(!q.error, JSON.stringify(q.error));
  return q.resourceLines.find((l) => l.resourceId === 14).totalPrice;
};
const fresh = (db, hours) => total(db, { quantity: hours });
// What the prod stores for the free hour of a 1 h sold line: 1 billed unit at 0 €.
const prodLock = { resourceId: 14, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 0, offered: 0 };

test('R2-1 — an added hour on a sold free-hour line costs what the same hours cost on a new stay', SKIP, () => {
  liveHourlyResources();
  const db = build(60);
  for (const hours of [2, 3, 4]) assert.equal(total(db, { quantity: hours }, prodLock), fresh(db, hours), `${hours} h`);
  assert.equal(total(db, { quantity: 3 }, prodLock), 50);
});

test('R2-1 — a sold line placed in the SAS beyond its sold hours is the fresh figure', SKIP, () => {
  liveHourlyResources();
  const db = build(60);
  const sessions = [{ date: '2030-07-12', start: '14:00', end: '17:00' }]; // date-literal-ok: pure quote
  assert.equal(total(db, { quantity: 1, sessions }, prodLock), fresh(db, 3));
});

test('R2-1 — growing and reducing a line sold with no free minutes follows the fresh figures', SKIP, () => {
  liveHourlyResources();
  const db = build(0);
  const sold3 = { resourceId: 14, quantity: 3, unitPrice: 70 / 3, billedUnits: 3, priceType: 'per_hour', totalPrice: 70, offered: 0 };
  assert.equal(total(db, { quantity: 4 }, sold3), fresh(db, 4));
  assert.equal(total(db, { quantity: 2 }, sold3), fresh(db, 2));
  assert.equal(total(db, { quantity: 3 }, sold3), 70);
});

test('R2-1 — a following rate equal to the first-hour rate gives the figure of the merge, to the cent', SKIP, () => {
  liveHourlyResources();
  const db = build(0);
  db.prepare('UPDATE resources SET hourlyNextDayRate = NULL WHERE id = 14').run();
  const sold1 = { resourceId: 14, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 30, offered: 0 };
  assert.equal(total(db, { quantity: 3 }, sold1), 90);
  assert.equal(total(db, { quantity: 3 }, { ...sold1, quantity: 2, billedUnits: 2, totalPrice: 60, unitPrice: 30 }), 90);
});

test('R2-1 — a frozen sale asking no more hours than it sold keeps its stored figure', SKIP, () => {
  liveHourlyResources();
  const db = build(0);
  const sold3 = { resourceId: 14, quantity: 3, unitPrice: 25, billedUnits: 3, priceType: 'per_hour', totalPrice: 75, offered: 0, soldFrozen: true };
  assert.equal(total(db, { quantity: 3 }, sold3), 75);
  assert.equal(total(db, { quantity: 2 }, sold3), 75);
});

test('R2-1 — without the plugin the declared hours are billed by the core merge (nothing throws)', () => {
  withdrawHourlyResources();
  const db = build(0);
  const sold1 = { resourceId: 14, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 30, offered: 0 };
  assert.equal(total(db, { quantity: 3 }, sold1), 90);
});
