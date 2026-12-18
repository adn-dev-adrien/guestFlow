// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — a guest-order history line and the demo stay are written through SDK
// services bound to the caller's handle: the same rows the raw SQL wrote, nothing left behind by the demo's rollback.

const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../../sdk');
const { buildDemoPricing } = require('../demoPricing');
const { testDb, property, insertRow } = require('../../../tests/testDb');

function database() {
  const db = testDb();
  property(db, { id: 7 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 7, pricePerNight: 120 });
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
