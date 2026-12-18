// specs/payments/caution-live-from-property.md — the caution amount a reservation displays is LIVE from the
// property's current `defaultCautionAmount` until the caution is received, then FROZEN to the amount
// actually collected. These tests cover the pure resolver + the `list()` read path. The freeze-on-receipt
// write is covered by sas-commit.unit.test.js (commitArrivalSas), and markPayment mirrors that same SQL.

const test = require('node:test');
const assert = require('node:assert/strict');

const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { testDb, property, client, reservation } = require('./testDb');
const { resolveEffectiveCaution } = reservationsModel.__test;

test('resolveEffectiveCaution: live from property while not received, frozen once received', () => {
  // Not received → the property's current default, ignoring the stored snapshot.
  assert.equal(resolveEffectiveCaution({ cautionReceived: 0, cautionAmount: 300, propertyDefaultCautionAmount: 500 }), 500);
  // Received → the frozen collected amount, even when the property default differs.
  assert.equal(resolveEffectiveCaution({ cautionReceived: 1, cautionAmount: 300, propertyDefaultCautionAmount: 500 }), 300);
  // Missing values → 0, never NaN/undefined.
  assert.equal(resolveEffectiveCaution({}), 0);
  assert.equal(resolveEffectiveCaution(null), 0);
});

function fresh() {
  const db = testDb();
  property(db, { id: 1, name: 'Gite', defaultCautionAmount: 700 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  // Two reservations on the same property, both carrying a STALE stored snapshot of 500.
  // #1 not received → should display the live property default (700). #2 received → frozen 500.
  reservation(db, { id: 1, propertyId: 1, clientId: 1, startDate: '2026-07-10', endDate: '2026-07-13', cautionAmount: 500, cautionReceived: 0 });
  reservation(db, { id: 2, propertyId: 1, clientId: 1, startDate: '2026-08-10', endDate: '2026-08-13', cautionAmount: 500, cautionReceived: 1 });
  return { db, model: reservationsModel.create(db) };
}

test('list(): caution is live from the property when not received, frozen when received', () => {
  const { model } = fresh();
  const byId = new Map(model.list().map((r) => [r.id, r]));
  assert.equal(byId.get(1).cautionAmount, 700, 'not received → live property default, not the stale 500');
  assert.equal(byId.get(2).cautionAmount, 500, 'received → frozen collected amount');
});

test('list(): raising the property default updates every not-yet-received reservation at once', () => {
  const { db, model } = fresh();
  // Operator changes the property caution in Settings after the reservations already exist.
  db.prepare('UPDATE properties SET defaultCautionAmount = 900 WHERE id = 1').run();
  const byId = new Map(model.list().map((r) => [r.id, r]));
  assert.equal(byId.get(1).cautionAmount, 900, 'not received → now reflects the new property default');
  assert.equal(byId.get(2).cautionAmount, 500, 'received → still frozen at the collected amount');
});
