// specs/plugins/plugin-removal-resilience.md rule 22 — an hourly-resources plugin erased then reinstalled does not hand out a booking id a sale still cites.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('../../../tests/testDb');
const { migrationsFor } = require('../migrations');

test('after a reinstall the first booking id is above the highest `resource-booking:<id>` a sale still cites', () => {
  const db = testDb();
  insertRow(db, 'resources', { id: 1, name: 'Bain' });
  ['resource-booking:3', 'resource-booking:21', null].forEach((originRef) => insertRow(db, 'standalone_sales', { originRef, soldAt: '2026-11-01' })); // date-literal-ok — fixture row
  migrationsFor(() => 20).forEach((m) => m.up(db));
  const id = db.prepare("INSERT INTO resource_bookings (resourceId, date, startTime, endTime) VALUES (1, '2026-11-02', '10:00', '11:00')").run().lastInsertRowid; // date-literal-ok — fixture row
  assert.equal(id, 22);
});
