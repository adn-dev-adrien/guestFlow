// Planning-card options in the public flow (specs/site/public-planning-options.md): with
// `planningCardAsQuantity`, the client's quantity is billed as the occurrence count
// (quantity × (perPerson ? persons : 1) × unitPrice) and the line is left unscheduled; without the
// flag (admin), a planning-card option still requires scheduled occurrences.

const test = require('node:test');
const { skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { liveHourlyResources } = require('./hourlyResourcesFixture');
const { testDb, insertRow } = require('./testDb');

// `per_hour` lines are priced by the `hourly-resources` plugin (specs/plugins/plugins-phase-3c-hourly-resources.md rule 11).
liveHourlyResources();

function seedDb() {
  const db = testDb();
  insertRow(db, 'properties', { id: 1, name: 'Gîte test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  // Planning-card option « Petit déjeuner » 8 €, per_person_per_night (perPerson = true).
  insertRow(db, 'options', { id: 6, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 8, showsPlanningCard: 1 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 6 });
  // Planning-card option « Location salle » 45 €, per_stay (per group, perPerson = false).
  insertRow(db, 'options', { id: 7, title: 'Location salle', priceType: 'per_stay', price: 45, showsPlanningCard: 1 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 7 });
  return db;
}

const STAY = { propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-13', adults: 2, children: 0, teens: 0, babies: 0 };

function quote(db, over) {
  return calculateReservationQuote({ db, ...STAY, ...over });
}

// specs/site/site-meal-portions.md rule 1 — the quantity counts PORTIONS since 2026-09-22; it used to
// count séances and get multiplied by the party.
test('public flow: per-person planning option billed quantity × unitPrice (portions)', () => {
  const q = quote(seedDb(), { selectedOptions: [{ optionId: 6, quantity: 2 }], planningCardAsQuantity: true });
  const line = q.optionLines.find((l) => l.optionId === 6);
  assert.ok(line, 'the planning-card option is billed, not dropped');
  assert.equal(line.quantity, 2);
  assert.equal(line.billedUnits, 2); // 2 petits déjeuners, pas 2 séances × 2 personnes
  assert.equal(line.totalPrice, 16); // 2 × 8 €
  assert.deepEqual(line.cardOccurrences, [], 'left unscheduled');
  assert.equal(line.toBeScheduled, true);
});

test('public flow: per-group (per_stay) planning option billed quantity × unitPrice (no persons)', () => {
  const q = quote(seedDb(), { selectedOptions: [{ optionId: 7, quantity: 3 }], planningCardAsQuantity: true });
  const line = q.optionLines.find((l) => l.optionId === 7);
  assert.equal(line.billedUnits, 3); // 3 × 1 (per group)
  assert.equal(line.totalPrice, 135); // 3 × 45 €
});

test('public flow: quantity 0 → no line', () => {
  const q = quote(seedDb(), { selectedOptions: [{ optionId: 6, quantity: 0 }], planningCardAsQuantity: true });
  assert.equal(q.optionLines.find((l) => l.optionId === 6), undefined);
});

// specs/options/unscheduled-card-option.md rule 1 — this used to assert the opposite («  still dropped »),
// and that drop is precisely what erased a breakfast the guest had paid for on the first save of any
// reservation born on the website.
test('admin flow (flag off): a planning-card option with NO occurrences keeps its line', () => {
  const q = quote(seedDb(), { selectedOptions: [{ optionId: 6, quantity: 2 }] }); // no planningCardAsQuantity, no cardOccurrences
  const line = q.optionLines.find((l) => l.optionId === 6);
  assert.ok(line, 'the option is taken — only its switch removes it');
  assert.equal(line.toBeScheduled, true);
  assert.deepEqual(line.cardOccurrences, []);
  assert.equal(line.billedUnits, 2); // portions, not séances × persons
  assert.equal(line.totalPrice, 16);
});

test('admin flow (flag off): a planning-card option WITH occurrences prices by occurrence count', () => {
  const q = quote(seedDb(), { selectedOptions: [{ optionId: 6, quantity: 1, cardOccurrences: [{ date: '2026-07-11', time: '09:00' }, { date: '2026-07-12', time: '09:00' }] }] });
  const line = q.optionLines.find((l) => l.optionId === 6);
  assert.equal(line.billedUnits, 4); // 2 occurrences × 2 persons
  assert.equal(line.totalPrice, 32);
});

// ---- Hourly-scheduled RESOURCES in the public flow (specs/site/wp-booking-widget-redesign.md §3.10) ----
// The site sells N hours as a bare quantity; the host schedules the sessions later.
// Since specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.1 rules 1-3 the ADMIN fiche behaves
// the same way — selling by the hour is the default everywhere and `planningCardAsQuantity` no longer
// gates the resource branch. Sessions, when present and valid, still win.

function seedHourlyResource(db) {
  insertRow(db, 'resources', { id: 3, name: 'Bain nordique', quantity: 1, price: 30, priceType: 'per_hour', showsPlanningCard: 1, hourlyEveningStart: '20:00', hourlyEveningRate: 50 });
  return db;
}

test('public flow: hourly-scheduled resource billed by quantity (= hours) when unscheduled', { skip: skipWithout(['hourly-resources']) }, () => {
  const q = quote(seedHourlyResource(seedDb()), { selectedResources: [{ resourceId: 3, quantity: 2 }], planningCardAsQuantity: true });
  const line = q.resourceLines.find((l) => l.resourceId === 3);
  assert.ok(line, 'the hourly resource is billed from the bare quantity, not dropped');
  assert.equal(line.quantity, 2);
  assert.equal(line.totalPrice, 60); // 2 h × 30 € (day rate)
  assert.equal(q.resourcesTotal, 60);
});

test('public flow: hourly-scheduled resource quantity 0 → no line', { skip: skipWithout(['hourly-resources']) }, () => {
  const q = quote(seedHourlyResource(seedDb()), { selectedResources: [{ resourceId: 3, quantity: 0 }], planningCardAsQuantity: true });
  assert.equal(q.resourceLines.find((l) => l.resourceId === 3), undefined);
});

test('public flow: sessions still win over the bare quantity when provided', { skip: skipWithout(['hourly-resources']) }, () => {
  const q = quote(seedHourlyResource(seedDb()), {
    selectedResources: [{ resourceId: 3, quantity: 5, sessions: [{ date: '2026-07-11', start: '20:00', end: '22:00' }] }],
    planningCardAsQuantity: true,
  });
  const line = q.resourceLines.find((l) => l.resourceId === 3);
  assert.equal(line.totalPrice, 100); // 2 h × 50 € evening grid — not 5 × 30
  assert.equal(line.quantity, 2);     // HOURS scheduled, not the session count (§3.1 rule 7)
});

test('admin flow (flag off): an hourly-scheduled resource with NO sessions is billed by quantity', { skip: skipWithout(['hourly-resources']) }, () => {
  // Regression guard for the reported bug: enabling the Bain nordique on a devis used to return NO
  // line at all, so the resource vanished from the summary and from the total
  // (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §1 defect 1).
  const q = quote(seedHourlyResource(seedDb()), { selectedResources: [{ resourceId: 3, quantity: 2 }] });
  const line = q.resourceLines.find((l) => l.resourceId === 3);
  assert.ok(line, 'an enabled hourly resource must never be dropped from the quote');
  assert.equal(line.quantity, 2);
  assert.equal(line.totalPrice, 60); // 2 h × 30 € day rate — scheduled later, in the arrival SAS
  assert.equal(q.resourcesTotal, 60);
});

test('the resource line no longer depends on planningCardAsQuantity', { skip: skipWithout(['hourly-resources']) }, () => {
  const args = { selectedResources: [{ resourceId: 3, quantity: 2 }] };
  const withFlag = quote(seedHourlyResource(seedDb()), { ...args, planningCardAsQuantity: true });
  const withoutFlag = quote(seedHourlyResource(seedDb()), args);
  assert.deepEqual(
    withFlag.resourceLines.find((l) => l.resourceId === 3),
    withoutFlag.resourceLines.find((l) => l.resourceId === 3),
  );
});
