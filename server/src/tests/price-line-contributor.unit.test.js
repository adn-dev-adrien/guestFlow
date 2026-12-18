// The price-line contributor (specs/plugins/plugins-phase-3c-hourly-resources.md rules 1–4, 18, 26, 29).

const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const priceLineContributors = require('../domains/catalogue/utils/priceLineContributors');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

function pricingDb() {
  const db = testDb();
  insertRow(db, 'properties', { id: 1, name: 'Maison test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  insertRow(db, 'resources', { id: 14, name: 'Sauna', quantity: 1, price: 30, priceType: 'per_hour' });
  insertRow(db, 'resources', { id: 15, name: 'Vélo', quantity: 2, price: 10, priceType: 'per_night', isComplex: 1 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 15, price: 10, freeMinutes: 60 });
  return db;
}

const STAY = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-13',
  adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [],
};
const lineOf = (quote, id) => quote.resourceLines.find((l) => Number(l.resourceId) === id);

// The `hourly` family of a plugin whose contributor is `contributor`: it answers what the contributor answers.
const familyOf = (contributor) => ({
  id: 'hourly',
  configSchema: [],
  validate: () => [],
  describe: () => ({ label: '', detail: '' }),
  price: (config, request, ctx) => contributor.priceLine({
    resource: config.resource, selected: request.selected, sold: request.sold, startDate: request.startDate, endDate: request.endDate, nights: ctx.nights, persons: ctx.persons,
  }),
});

// A plugin declaring a contributor and its family, live unless told otherwise.
function declare(contributor, { live = true, id = 'hourly-resources' } = {}) {
  registry.reset();
  registry.configure({ isActive: () => live, allows: () => true });
  const declared = { id, priceTypes: ['per_hour'], ...contributor };
  const context = createContext(id, {});
  context.priceLineContributor(declared);
  context.articleFamily('hourly', familyOf(declared));
}

test.afterEach(() => registry.reset());

test('rule 1: a contributor lacking a member is refused at registration', () => {
  registry.reset();
  assert.throws(() => createContext('hourly-resources', {}).priceLineContributor({ id: 'x', priceTypes: ['per_hour'] }), /lacks "priceLine"/);
});

test('rule 1: one contributor per price type — a second plugin fails its registration', () => {
  declare({ priceLine: () => null });
  assert.throws(
    () => createContext('other', {}).priceLineContributor({ id: 'other', priceTypes: ['per_hour'], priceLine: () => null }),
    /already priced by hourly-resources/,
  );
});

test('rules 1–2: an unsold line takes the amounts; `extra` is closed', () => {
  declare({
    priceLine: () => ({
      quantity: 2, unitPrice: 40, billedUnits: 2, totalPrice: 80,
      extra: { sessions: [], scheduledHours: 2, detail: 'x', totalPrice: 1 },
    }),
  });
  const line = lineOf(calculateReservationQuote({ db: pricingDb(), ...STAY, selectedResources: [{ resourceId: 14, quantity: 2 }] }), 14);
  assert.equal(line.totalPrice, 80);
  assert.equal(line.scheduledHours, 2);
  assert.equal(line.detail, 'x');
  assert.equal(line.originalTotalPrice, 80, 'an extra key never reaches the line');
});

test('rule 3: a sold line goes through the lock with its sold hours, whatever the plugin prices', () => {
  declare({ priceLine: () => ({ quantity: 1, unitPrice: 50, billedUnits: 1, totalPrice: 50, extra: { scheduledHours: 1 } }) });
  const quote = calculateReservationQuote({
    db: pricingDb(), ...STAY,
    lockedResourceLines: [{ resourceId: 14, quantity: 3, unitPrice: 30, billedUnits: 3, priceType: 'per_hour', totalPrice: 90, offered: 0 }],
    selectedResources: [{ resourceId: 14, quantity: 3 }],
  });
  const line = lineOf(quote, 14);
  assert.equal(line.quantity, 3, 'never fewer hours than sold');
  assert.equal(line.totalPrice, 90);
  assert.equal(line.scheduledHours, 1);
});

test('rule 1: a throwing contributor leaves the line to the engine, and the quote stands', () => {
  declare({ priceLine: () => { throw new Error('boom'); } });
  const line = lineOf(calculateReservationQuote({ db: pricingDb(), ...STAY, selectedResources: [{ resourceId: 14, quantity: 2 }] }), 14);
  assert.equal(line.totalPrice, 60, '2 h × 30 € as a plain quantity');
});

test('rule 2: the contributor of an inactive plugin is never called, and per_hour is not offered', () => {
  let called = false;
  declare({ priceLine: () => { called = true; return null; } }, { live: false });
  calculateReservationQuote({ db: pricingDb(), ...STAY, selectedResources: [{ resourceId: 14, quantity: 2 }] });
  assert.equal(called, false);
  assert.equal(priceLineContributors.offered('per_hour'), false);
  assert.equal(priceLineContributors.offered('per_stay'), true, 'a core price type is always offered');
});

test('rule 4: slot settings and a free hour on another price type keep its multiplier and its stock', () => {
  registry.reset();
  const line = lineOf(calculateReservationQuote({ db: pricingDb(), ...STAY, selectedResources: [{ resourceId: 15, quantity: 1 }] }), 15);
  assert.equal(line.billedUnits, 3, '1 bike × 3 nights, no hour deducted');
  assert.equal(line.totalPrice, 30);
});

test('rules 18, 29: without a live plugin, a sold line keeps the sessions it carries, at its locked amount', () => {
  registry.reset();
  const sessions = [{ date: '2026-07-11', start: '20:00', end: '21:00' }];
  const line = lineOf(calculateReservationQuote({
    db: pricingDb(), ...STAY,
    lockedResourceLines: [{ resourceId: 14, quantity: 3, unitPrice: 30, billedUnits: 3, priceType: 'per_hour', totalPrice: 90, offered: 0 }],
    selectedResources: [{ resourceId: 14, quantity: 3, sessions }],
  }), 14);
  assert.equal(line.totalPrice, 90);
  assert.deepEqual(line.sessions, sessions);
});

test('rule 26: a new customer, the plugin not installed, sells nothing by the hour', () => {
  registry.reset();
  registry.configure({ isActive: () => false, allows: () => true });
  assert.equal(priceLineContributors.offered('per_hour'), false);
  assert.equal(priceLineContributors.offered('per_night'), true);
});
