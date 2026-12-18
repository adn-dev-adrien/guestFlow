const test = require('node:test');
const { skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { liveHourlyResources } = require('./hourlyResourcesFixture');
const { testDb, insertRow } = require('./testDb');

// `per_hour` lines are priced by the `hourly-resources` plugin (specs/plugins/plugins-phase-3c-hourly-resources.md rule 11).
liveHourlyResources();

// Regression: selecting a non-hourly resource (per_stay / per_person / per_night /
// per_person_per_night) used to throw "priceType is not defined" in the resource-line builder,
// so the whole quote failed and the resource was absent from price + summary.
// Base stay = 120/night x 3 nights = 360; 2 adults, 0 children/teens → persons = 2.
function createDb() {
  const db = testDb();
  insertRow(db, 'properties', { id: 1, name: 'Maison test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  // price 20, quantity 1, one per type
  insertRow(db, 'resources', { id: 10, name: 'Forfait', quantity: 1, price: 20, priceType: 'per_stay' });
  insertRow(db, 'resources', { id: 11, name: 'Par pers', quantity: 1, price: 20, priceType: 'per_person' });
  insertRow(db, 'resources', { id: 12, name: 'Par nuit', quantity: 1, price: 20, priceType: 'per_night' });
  insertRow(db, 'resources', { id: 13, name: 'Pers/nuit', quantity: 1, price: 20, priceType: 'per_person_per_night' });
  // Hourly-scheduled (bain nordique): day 30 / evening 50 from 20:00, 30-min slots.
  insertRow(db, 'resources', { id: 14, name: 'Bain nordique', quantity: 1, price: 30, priceType: 'per_hour', isComplex: 1, showsPlanningCard: 1, slotDuration: 30, hourlyEveningStart: '20:00', hourlyEveningRate: 50 });
  return db;
}

const BASE = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-13', // 3 nights
  adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [],
};

function resourceTotal(db, resourceId) {
  const quote = calculateReservationQuote({ db, ...BASE, selectedResources: [{ resourceId, quantity: 1 }] });
  assert.ok(!quote.error, `quote errored: ${quote.error}`);
  const line = quote.resourceLines.find((l) => l.resourceId === resourceId);
  return { line, resourcesTotal: quote.resourcesTotal };
}

test('per_stay resource → price x1 (20)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { line, resourcesTotal } = resourceTotal(createDb(), 10);
  assert.equal(line.totalPrice, 20);
  assert.equal(resourcesTotal, 20);
});

test('per_person resource → price x persons (20 x 2 = 40)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { line } = resourceTotal(createDb(), 11);
  assert.equal(line.totalPrice, 40);
});

test('per_night resource → price x nights (20 x 3 = 60)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { line } = resourceTotal(createDb(), 12);
  assert.equal(line.totalPrice, 60);
});

test('per_person_per_night resource → price x persons x nights (20 x 2 x 3 = 120)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { line } = resourceTotal(createDb(), 13);
  assert.equal(line.totalPrice, 120);
  assert.equal(line.billedUnits, 6);
});

// specs/resources/resource-hourly-scheduling.md §3.3 — hourly-scheduled resource priced from the fiche sessions.
test('hourly-scheduled resource → time-banded grid over the sessions', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = createDb();
  const quote = calculateReservationQuote({
    db, ...BASE,
    selectedResources: [{ resourceId: 14, sessions: [
      { date: '2026-07-11', start: '19:00', end: '21:00' }, // 2×15 + 2×25 = 80
      { date: '2026-07-12', start: '14:00', end: '15:00' }, // 30
    ] }],
  });
  assert.ok(!quote.error, `quote errored: ${quote.error}`);
  const line = quote.resourceLines.find((l) => l.resourceId === 14);
  assert.equal(line.totalPrice, 110); // 80 + 30, no free minutes (no property override)
  assert.equal(line.billedUnits, 3);  // 3 h booked
  assert.equal(line.sessions.length, 2);
});

test('hourly-scheduled resource → free first hour deducted once (property freeMinutes)', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = createDb();
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 14, price: 30, freeMinutes: 60 });
  const quote = calculateReservationQuote({
    db, ...BASE,
    selectedResources: [{ resourceId: 14, sessions: [
      { date: '2026-07-11', start: '19:00', end: '21:00' }, // earliest → first hour (19-20 = 30) free
    ] }],
  });
  const line = quote.resourceLines.find((l) => l.resourceId === 14);
  assert.equal(line.totalPrice, 50); // 80 − 30
  assert.equal(line.billedUnits, 1);
});

test('hourly-scheduled resource → an unusable session falls back to quantity pricing, never to nothing', { skip: skipWithout(['hourly-resources']) }, () => {
  // A session the quote cannot read (no date) used to erase the line and its money. A session off the step, the hours or the minimum is no longer
  // unusable: it is priced where it is (specs/resources/resource-hourly-scheduling.md rule 19, stay-session-off-grid-kept). The hours it described were still sold, so they are billed as a
  // bare quantity and re-placed during the arrival SAS
  // (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.1 rule 2).
  const db = createDb();
  const quote = calculateReservationQuote({
    db, ...BASE,
    selectedResources: [{ resourceId: 14, sessions: [{ date: '', start: '19:00', end: '19:30' }] }], // no date
  });
  const line = quote.resourceLines.find((l) => l.resourceId === 14);
  assert.ok(line, 'the line must survive an unusable session');
  assert.equal(line.quantity, 0.5);   // hours derived from the session it could not schedule
  assert.equal(line.totalPrice, 15);  // 0,5 h × 30 €
  assert.equal(line.sessions, undefined, 'nothing is presented as scheduled');
});

test('hourly-scheduled resource → an explicit quantity wins over unusable sessions', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = createDb();
  const quote = calculateReservationQuote({
    db, ...BASE,
    selectedResources: [{ resourceId: 14, quantity: 3, sessions: [{ date: '', start: '19:00', end: '19:30' }] }],
  });
  const line = quote.resourceLines.find((l) => l.resourceId === 14);
  assert.equal(line.quantity, 3);
  assert.equal(line.totalPrice, 90);
});
