// specs/tech/reservations-backend-mvc.md rule 13 (past reading of 2026-11-02) on the resource bookings — the preview,
// the create and the update take a real day from today − 5 years to today + 5 years (400, nothing written);
// an edited booking keeps its stored day whatever it is.
const test = require('node:test');
const assert = require('node:assert/strict');

const resourceBookingsModel = require('../bookingsModel');
const { horizonStart, horizonEnd, PAST_HORIZON_MESSAGE, HORIZON_MESSAGE } = require('../../../shared/stayDates');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { testDb, client, insertRow } = require('../../../tests/testDb');

const S = horizonStart();
const H = horizonEnd();
const before = addDaysToIsoDate(S, -1);
const after = addDaysToIsoDate(H, 1);

function fresh({ now } = {}) {
  const db = testDb({ plugins: ['hourly-resources'] });
  client(db, { id: 900, firstName: 'Alex', lastName: 'Passant', email: 'alex.passant@example.test' });
  // The opening hours the old hand table defaulted to, written out: the real defaults are not these.
  const resourceId = insertRow(db, 'resources', { name: 'Spa', price: 60, priceType: 'per_hour', quantity: 1, turnoverMinutes: 0, minimumUsageMinutes: 0, slotDuration: 60, isComplex: 0, openTime: '08:00', closeTime: '22:00', openDays: '[0,1,2,3,4,5,6]', showsPlanningCard: 0, hourlyEveningRate: 0, hourlyExternalDayRate: 0, hourlyExternalEveningRate: 0 });
  return { db, model: resourceBookingsModel.create(db, now ? { now } : {}), resourceId };
}

const slot = { startTime: '10:00', endTime: '11:00' };
const bookings = (db) => db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n;

test('the preview and the create take today − 5 years and today + 5 years, refuse one day outside', () => {
  const { db, model, resourceId } = fresh();
  for (const [date, error] of [[before, PAST_HORIZON_MESSAGE], [after, HORIZON_MESSAGE], [`${S.slice(0, 4)}-02-30`, 'Date invalide.']]) {
    assert.deepEqual(model.priceBooking({ resourceId, date, ...slot }), { error, status: 400 });
    assert.deepEqual(model.createBooking({ clientId: 900, resourceId, date, ...slot }), { error, status: 400 });
  }
  assert.equal(bookings(db), 0);
  for (const date of [S, H]) {
    assert.equal(model.priceBooking({ resourceId, date, ...slot }).error, undefined);
    assert.equal(model.createBooking({ clientId: 900, resourceId, date, ...slot }).ok, true);
  }
});

test('an edited booking keeps its stored day; moving it outside the window is refused', () => {
  // The clock sits before the stored booking: a session whose ignition time has passed is not moved (resource-ignition-task rule 9).
  const { db, model, resourceId } = fresh({ now: () => new Date(`${before}T00:00:00Z`) });
  const id = Number(db.prepare("INSERT INTO resource_bookings (resourceId, clientId, date, startTime, endTime) VALUES (?, 900, ?, '10:00', '11:00')").run(resourceId, before).lastInsertRowid);
  assert.equal(model.update(id, { notes: 'Relu' }).ok, true);
  assert.equal(model.priceBooking({ resourceId, bookingId: id, date: before, ...slot }).error, undefined);
  assert.deepEqual(model.update(id, { date: addDaysToIsoDate(before, -1) }), { error: PAST_HORIZON_MESSAGE, status: 400 });
  assert.equal(db.prepare('SELECT date FROM resource_bookings WHERE id = ?').get(id).date, before);
  assert.equal(model.update(id, { date: S }).ok, true);
});
