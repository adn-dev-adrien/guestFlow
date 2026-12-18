// The `hourly-resources` module (specs/plugins/plugins-phase-3c-hourly-resources.md rules 9–17, 25).

const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const plugin = require('..');
const { createTables, tagEveningSupplements, resetHourlyColumns, bookingsV2, bookingsV5 } = require('../migrations');
const { testDb, property, reservation, insertRow } = require('../../../tests/testDb');

test.afterEach(() => registry.reset());

function freshDb() {
  const db = testDb();
  // Every column the old hand table defaulted is written out: the real defaults are not those (quantity 0, for one).
  const rest = { price: 0, quantity: 1, isComplex: 0, showsPlanningCard: 0, turnoverMinutes: 0, hourlyEveningStart: null, hourlyEveningRate: 0, hourlyExternalDayRate: 0, hourlyExternalEveningRate: 0, heatUpMinutes: 0, heatRetentionMinutes: 0 };
  insertRow(db, 'resources', { ...rest, id: 2, name: 'Bain nordique', priceType: 'per_hour', price: 30, isComplex: 1, showsPlanningCard: 1, turnoverMinutes: 15, hourlyEveningStart: '20:00', hourlyEveningRate: 50, heatUpMinutes: 240 });
  insertRow(db, 'resources', { ...rest, id: 1, name: 'Lit bébé', priceType: 'per_stay' });
  return db;
}

function registered(db = freshDb()) {
  registry.configure({ isActive: () => true, allows: () => true });
  plugin.register(createContext(plugin.id, { db }));
  return registry.get(plugin.id);
}

test('rules 9–12: the module declares its pricing, URLs, reception entries and SAS step', () => {
  const record = registered();
  assert.deepEqual(record.priceLineContributor.priceTypes, ['per_hour']);
  assert.deepEqual(record.mounts.map((m) => m.path), ['/api/resource-bookings', '/public/v1/sessions']);
  assert.deepEqual(record.routes.map((r) => `${r.method} ${r.path}`), [
    'post /api/resources/weekend-window',
    'get /api/resources/:id/free-slots',
    'get /api/resources/:id/equipment-price',
    'get /api/planning/resource-cards',
    'post /api/planning/resource-cards/done',
  ]);
  assert.ok(record.roleAccess.reception.some((m) => m.re.test('/planning/resource-cards/done')));
  assert.ok(record.roleAccess.reception.some((m) => m.re.test('/resource-bookings/planning-events')));
  assert.equal(record.sasProviders.length, 1);
  assert.deepEqual(record.sasCommits.map((h) => h.step), ['resourceScheduling']);
});

test('rule 17 (P16): the erasure warns about the paid external bookings, then lists the rest', () => {
  const db = freshDb();
  createTables(db);
  db.prepare(`INSERT INTO resource_bookings (resourceId, date, startTime, endTime, totalPrice, paid) VALUES
    (2, '2026-10-01', '18:00', '19:00', 50, 1), (2, '2026-10-02', '18:00', '19:00', 90, 1), (2, '2026-10-03', '18:00', '19:00', 50, 0)`).run();
  const lines = registered(db).data.describe(db);
  assert.deepEqual(lines, [
    { label: '2 réservations hors séjour, 140,00 € encaissés, absents de la compta', count: 2, warning: true },
    { label: '1 réservation hors séjour', count: 1 },
    { label: 'les réglages horaires des ressources (créneaux, chauffe, maintien en température, soirée, tarifs extérieurs)', count: 1 },
  ]);
  assert.deepEqual(registry.get(plugin.id).data.tables, ['resource_bookings', 'resource_booking_holds', 'resource_visit_line_marks', 'resource_session_orders', 'hourly_resource_push_log']);
});

test('rule 17: the erasure empties the slot settings; prices and free minutes stay', () => {
  const db = freshDb();
  property(db, { id: 1 });
  db.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (1, 2, 30, 60)').run();
  resetHourlyColumns(db);
  const bath = db.prepare('SELECT * FROM resources WHERE id = 2').get();
  assert.deepEqual(
    [bath.isComplex, bath.showsPlanningCard, bath.turnoverMinutes, bath.hourlyEveningStart, bath.hourlyEveningRate, bath.heatUpMinutes],
    [0, 0, 0, null, 0, 0],
  );
  assert.equal(bath.price, 30);
  assert.equal(bath.priceType, 'per_hour', 'the resource stays sold by the hour, hidden while the plugin is off');
  assert.equal(db.prepare('SELECT freeMinutes FROM property_resource_prices').get().freeMinutes, 60);
});
