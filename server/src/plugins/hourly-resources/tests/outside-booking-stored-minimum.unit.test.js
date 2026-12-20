// specs/resources/resource-supplements-total-server-side.md rule 23 (reading 2026-12-09, loop Dec2 hourly-resources-b1) — the stored start/end pair of an outside booking is exempt
// from the minimum duration exactly as it is from « end after start »: a booking sold below a minimum the operator later raised can still be saved (notes, offered minutes,
// tariff refresh) and previewed as stored; a MOVED booking is judged by today's settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const bookingsModel = require('../bookingsModel');
const { FAR_YEAR } = require('../../../tests/farYearFixture');
const { testDb, client, insertRow } = require('../../../tests/testDb');

const DATE = `${FAR_YEAR}-06-01`;

function raised() {
  const db = testDb({ plugins: ['hourly-resources'] });
  client(db, { id: 900, firstName: 'Alex', lastName: 'Passant', email: 'alex.passant@example.test' });
  // The opening hours and rates the old hand table defaulted to, written out: the real defaults are not these.
  const resourceId = insertRow(db, 'resources', {
    name: 'Bain', quantity: 1, price: 30, priceType: 'per_hour', turnoverMinutes: 0, minimumUsageMinutes: 60, slotDuration: 60, isComplex: 0,
    openTime: '08:00', closeTime: '22:00', openDays: '[0,1,2,3,4,5,6]', showsPlanningCard: 0, hourlyEveningRate: 0, hourlyExternalDayRate: 30, hourlyExternalEveningRate: 0,
  });
  const model = bookingsModel.create(db);
  const created = model.createBooking({ resourceId, date: DATE, startTime: '18:00', endTime: '19:00', clientId: 900 });
  assert.ok(created.id, JSON.stringify(created));
  db.prepare('UPDATE resources SET minimumUsageMinutes = 120 WHERE id = ?').run(resourceId);
  return { model, resourceId, id: created.id };
}

test('rule 23 — a stored booking below the raised minimum still saves its notes', () => {
  const { model, id } = raised();
  const updated = model.update(id, { notes: 'code portail' });
  assert.equal(updated.error, undefined, JSON.stringify(updated));
});

test('rule 23 — the preview of the unchanged stored slot answers its price, not the minimum', () => {
  const { model, resourceId, id } = raised();
  const preview = model.priceBooking({ resourceId, bookingId: id, date: DATE, startTime: '18:00', endTime: '19:00' });
  assert.equal(preview.error, undefined, JSON.stringify(preview));
  assert.equal(preview.total, 30);
});

test('rule 23 — offered minutes on the stored slot save', () => {
  const { model, id } = raised();
  const updated = model.update(id, { offeredMinutes: 15 });
  assert.equal(updated.error, undefined, JSON.stringify(updated));
});

test('rule 23 — a MOVED or lengthened-short booking is still judged by today\'s minimum', () => {
  const { model, resourceId, id } = raised();
  const moved = model.update(id, { startTime: '19:00', endTime: '20:00' });
  assert.equal(moved.status, 400);
  assert.match(moved.error, /Durée minimale 120 min/);
  const created = model.createBooking({ resourceId, date: DATE, startTime: '10:00', endTime: '11:00', clientId: 900 });
  assert.equal(created.status, 400);
});

// Reading 2026-12-09 (loop Dec2 round 2, hourly-resources-c2) — the stored pair means the same DAY too.
test('rule 23 — moved to another day at the same hours is judged by today\'s minimum', () => {
  const { model, resourceId, id } = raised();
  const next = `${FAR_YEAR}-06-02`;
  const preview = model.priceBooking({ resourceId, bookingId: id, date: next, startTime: '18:00', endTime: '19:00' });
  assert.equal(preview.status, 400, JSON.stringify(preview));
  const moved = model.update(id, { date: next });
  assert.equal(moved.status, 400);
  assert.match(moved.error, /Durée minimale 120 min/);
});
