// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — a guest-order history line and the demo stay are written through SDK
// services bound to the caller's handle: the same rows the raw SQL wrote, nothing left behind by the demo's rollback.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sdk = require('../../sdk');
const { buildDemoPricing } = require('../demoPricing');
const { shimReadViews } = require('../../../tests/readViewsFixture');

function database() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT, email TEXT);
    CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER, pricePerNight REAL);
    INSERT INTO pricing_rules VALUES (1, 7, 120);
    CREATE TABLE reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER, clientId INTEGER, startDate TEXT, endDate TEXT, adults INTEGER, children INTEGER, teens INTEGER,
      babies INTEGER, platform TEXT, totalPrice REAL, discountPercent REAL, finalPrice REAL, depositAmount REAL, balanceAmount REAL, depositDisabled INTEGER,
      touristTaxTotal REAL, kind TEXT, checkInDone INTEGER, checkInTime TEXT, checkOutTime TEXT, singleBeds INTEGER, doubleBeds INTEGER, babyBeds INTEGER,
      endOfStayComplementPaid INTEGER, cautionAmount REAL, balanceDueDate TEXT, balancePaid INTEGER, reservationNumber TEXT
    );
    CREATE TABLE reservation_nights (reservationId INTEGER, date TEXT, seasonLabel TEXT, pricingMode TEXT, price REAL);
    CREATE TABLE reservation_history (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, eventType TEXT, changedFields TEXT);
  `);
  return db;
}

test('rule 7: addHistory stores the changes as the JSON the raw INSERT stored', () => {
  const db = database();
  const changes = [{ field: 'guestOrderAmended', label: 'Commande client modifiée', from: null, to: 'texte' }];
  sdk.core.reservations.addHistory(db, 4, 'update', changes);
  assert.deepEqual(db.prepare('SELECT reservationId, eventType, changedFields FROM reservation_history').get(), { reservationId: 4, eventType: 'update', changedFields: JSON.stringify(changes) });
});

test('rule 7: the demo stay is written with its client and nights, seen by the callback, then rolled back', () => {
  const db = database();
  const demo = buildDemoPricing({ db: () => db, sale: () => ({}) });
  const stay = {
    propertyId: 7, startDate: '2026-12-20', endDate: '2026-12-23', adults: 2, platform: 'direct', clientFirstName: 'Démo', clientLastName: 'Client', // date-literal-ok: fixture data written and read back, never compared with today
  };
  const seen = demo.onStay(stay, new Date('2026-12-21T10:00:00Z'), (id) => ({ // date-literal-ok: fixture data written and read back, never compared with today
    reservation: db.prepare('SELECT propertyId, startDate, endDate, adults, platform, kind, checkInDone, checkInTime, checkOutTime, balancePaid, depositDisabled FROM reservations WHERE id = ?').get(id),
    client: db.prepare('SELECT firstName, lastName, email FROM clients WHERE id = (SELECT clientId FROM reservations WHERE id = ?)').get(id),
    nights: db.prepare('SELECT date, price, seasonLabel, pricingMode FROM reservation_nights WHERE reservationId = ? ORDER BY date').all(id),
  }));
  assert.deepEqual(seen.reservation, {
    propertyId: 7, startDate: '2026-12-20', endDate: '2026-12-23', adults: 2, platform: 'direct', kind: 'reservation', checkInDone: 1, checkInTime: '15:00', checkOutTime: '11:00', balancePaid: 1, depositDisabled: 1, // date-literal-ok: fixture data written and read back, never compared with today
  });
  assert.deepEqual(seen.client, { firstName: 'Démo', lastName: 'Client', email: 'demo@example.invalid' });
  assert.deepEqual(seen.nights.map((n) => [n.date, n.price, n.seasonLabel, n.pricingMode]), [['2026-12-20', 120, 'Base', 'night'], ['2026-12-21', 120, 'Base', 'night'], ['2026-12-22', 120, 'Base', 'night']]); // date-literal-ok: fixture data written and read back, never compared with today
  for (const table of ['reservations', 'clients', 'reservation_nights']) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, `${table} is rolled back`);
});
