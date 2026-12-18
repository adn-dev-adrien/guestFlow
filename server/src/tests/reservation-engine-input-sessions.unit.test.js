// A replay keeps the hours placed (specs/plugins/plugins-phase-3c-hourly-resources.md rule 5).
//
// `buildReservationEngineInput` re-prices a stored stay for finance, the contribution capture and the
// Neat runner. It left the sessions out, so a replayed bath lost `scheduledHours` and read
// « À planifier » however many hours were placed. The amount was right either way: a sold line is the
// locked snapshot's.

const test = require('node:test');
const { skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const { buildReservationEngineInput } = require('../domains/reservations/utils/reservationEngineInput');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { liveHourlyResources } = require('./hourlyResourcesFixture');
const { testDb, insertRow, property, reservation } = require('./testDb');

liveHourlyResources();

function seedDb() {
  const db = testDb({ plugins: ['hourly-resources'] });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Gîte test', maxGuests: 10, depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '16:00', defaultCheckOut: '10:00',
    touristTaxPerDayPerPerson: 1.10, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0,
    touristTaxFixedAmount: 0, basePriceIncludedGuests: 0, extraGuestPrice: 0, depositEnabled: 1,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  // Bain nordique: 30 €/h, 50 €/h from 20:00, 1-hour slots.
  insertRow(db, 'resources', {
    id: 14, name: 'Bain nordique', quantity: 1, price: 30, priceType: 'per_hour', isComplex: 1, showsPlanningCard: 1, slotDuration: 60,
    hourlyEveningStart: '20:00', hourlyEveningRate: 50, openTime: '12:00', closeTime: '22:00', minimumUsageMinutes: 60,
  });
  reservation(db, {
    id: 1, propertyId: 1, startDate: '2027-03-08', endDate: '2027-03-11', checkInTime: '16:00', checkOutTime: '10:00',
    adults: 2, children: 0, teens: 0, babies: 0, finalPrice: 360,
  });
  return db;
}

const replay = (db) => calculateReservationQuote(
  buildReservationEngineInput(db, db.prepare('SELECT * FROM reservations WHERE id = 1').get()),
);

test('rule 5: a replayed bath keeps its sessions and the hours placed, at its sold amount', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = seedDb();
  insertRow(db, 'reservation_resources', {
    reservationId: 1, resourceId: 14, quantity: 2, unitPrice: 30, billedUnits: 2, priceType: 'per_hour', totalPrice: 60,
    sessions: JSON.stringify([
      { date: '2027-03-09', start: '17:00', end: '18:00' },
      { date: '2027-03-09', start: '20:00', end: '21:00' },
    ]),
  });
  const line = replay(db).resourceLines.find((l) => Number(l.resourceId) === 14);
  assert.equal(line.scheduledHours, 2);
  assert.equal(line.sessions.length, 2);
  assert.equal(line.totalPrice, 60, 'the evening is the SAS supplement, never the replayed line');
  assert.equal(line.detail, undefined);
  db.close();
});

test('rule 5: a replayed bath with no session placed still reads « À planifier »', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = seedDb();
  insertRow(db, 'reservation_resources', { reservationId: 1, resourceId: 14, quantity: 2, unitPrice: 30, billedUnits: 2, priceType: 'per_hour', totalPrice: 60, sessions: null });
  const line = replay(db).resourceLines.find((l) => Number(l.resourceId) === 14);
  assert.equal(line.scheduledHours, 0);
  assert.equal(line.detail, 'À planifier');
  assert.equal(line.totalPrice, 60);
  db.close();
});
