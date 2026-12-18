const test = require('node:test');
const assert = require('node:assert/strict');

const resourceBookingsModel = require('../bookingsModel');
const resourceOccupancyModel = require('../occupancyModel');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { testDb, client, property, reservation, insertRow } = require('../../../tests/testDb');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it, so the date window never drops them. */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

// specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.5 — a resource is occupied by standalone
// bookings AND by the sessions placed on reservations. `countConflicts` used to read only the former,
// so a standalone booking could be created right on top of a guest's nordic-bath session (§1 defect 4).

function seed({ resource = {}, sessions = [], kind = 'reservation' } = {}) {
  const db = testDb({ plugins: ['hourly-resources'] });
  client(db, { id: 900, firstName: 'Alex', lastName: 'Passant', email: 'alex.passant@example.test' });
  const propertyId = property(db, { id: 1, name: 'Ombre' });
  const clientId = client(db, { id: 1, firstName: 'Camille', lastName: 'Dupont' });
  // What the old hand table defaulted to, written out: the real defaults are not these.
  const resourceId = insertRow(db, 'resources', {
    priceType: 'per_hour', showsPlanningCard: 1, openTime: '08:00', closeTime: '22:00', openDays: '[0,1,2,3,4,5,6]', minimumUsageMinutes: 60,
    hourlyExternalDayRate: 30, hourlyExternalEveningRate: 30, hourlyExternalWeekendDayRate: 30, hourlyExternalWeekendEveningRate: 30,
    name: 'Bain nordique', quantity: 1, price: 30, turnoverMinutes: 15, slotDuration: 60, ...resource,
  });

  reservation(db, { id: 700, kind, clientId, propertyId });
  if (sessions.length) {
    db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (700, ?, ?, ?)')
      .run(resourceId, sessions.length, JSON.stringify(sessions));
  }
  return { db, resourceId, model: resourceBookingsModel.create(db), occupancy: resourceOccupancyModel.create(db) };
}

const GUEST_SESSION = [{ date: inDays(-52), start: '14:00', end: '15:00' }];

// ── The regression that matters ────────────────────────────────────────────────────────────────────

test('REGRESSION: a guest session blocks a standalone booking on the same slot', () => {
  const { model, resourceId } = seed({ sessions: GUEST_SESSION });
  const result = model.createBooking({
    clientId: 900, resourceId, date: inDays(-52), startTime: '14:00', endTime: '15:00', propertyId: 1,
  });
  assert.equal(result.status, 409);
  assert.match(result.error, /non disponible/i);
});

test('REGRESSION: the turnover buffer around a guest session also blocks', () => {
  const { model, resourceId } = seed({ sessions: GUEST_SESSION });
  // Ends exactly when the session starts — 15 min of reset are still owed.
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '13:00', endTime: '14:00' }).status, 409);
  // Starts exactly when it ends — same.
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '15:00', endTime: '16:00' }).status, 409);
  // Clear of the buffer on both sides.
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '16:00', endTime: '17:00' }).ok, true);
});

test('a standalone booking still blocks another standalone booking (unchanged)', () => {
  const { model, resourceId } = seed();
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '14:00', endTime: '15:00' }).ok, true);
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '14:00', endTime: '15:00' }).status, 409);
});

test('a guest session on ANOTHER day leaves the slot free', () => {
  const { model, resourceId } = seed({ sessions: GUEST_SESSION });
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-51), startTime: '14:00', endTime: '15:00' }).ok, true);
});

test('capacity 2 admits the standalone booking beside one guest session, refuses the third use', () => {
  const { model, resourceId } = seed({ resource: { quantity: 2, turnoverMinutes: 0 }, sessions: GUEST_SESSION });
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '14:00', endTime: '15:00' }).ok, true);
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '14:00', endTime: '15:00' }).status, 409);
});

test('a session carried by a DEVIS reserves nothing — a quote holds no slot', () => {
  const { model, resourceId } = seed({ sessions: GUEST_SESSION, kind: 'devis' });
  assert.equal(model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '14:00', endTime: '15:00' }).ok, true);
});

// ── The slot judgement does not depend on the day it is asked (specs/tech/server-test-isolation.md rule 25, RR2-2c) ──

// date-literal-ok: the clock is pinned on each day by mock.timers, nothing compares them with the real today
for (const [label, pinned] of [['a Saturday', '2026-11-14T12:00:00'], ['11 November (a public holiday)', '2026-11-11T12:00:00']]) {
  test(`a guest session blocks a standalone booking on ${label}, with the clock pinned on that day`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(pinned).getTime() });
    const day = todayIso();
    const { model, resourceId } = seed({ sessions: [{ date: day, start: '14:00', end: '15:00' }] });
    assert.equal(model.createBooking({ clientId: 900, resourceId, date: day, startTime: '14:00', endTime: '15:00', propertyId: 1 }).status, 409);
    assert.equal(model.createBooking({ clientId: 900, resourceId, date: day, startTime: '15:00', endTime: '16:00' }).status, 409);
    assert.equal(model.createBooking({ clientId: 900, resourceId, date: day, startTime: '16:00', endTime: '17:00' }).ok, true);
  });
}

// ── The unified reader ─────────────────────────────────────────────────────────────────────────────

test('listRange: returns bookings and sessions together, each tagged by kind', () => {
  const { model, occupancy, resourceId } = seed({ sessions: GUEST_SESSION });
  model.createBooking({ clientId: 900, resourceId, date: inDays(-52), startTime: '17:00', endTime: '18:00' });

  const rows = occupancy.listRange({ resourceId, from: inDays(-52), to: inDays(-52) });
  assert.deepEqual(rows.map((r) => [r.start, r.kind]), [['14:00', 'session'], ['17:00', 'booking']]);
  assert.equal(rows.find((r) => r.kind === 'session').reservationId, 700);
});

test('listRange: carries no client identity', () => {
  const { db, model, occupancy, resourceId } = seed({ sessions: GUEST_SESSION });
  model.createBooking({ resourceId, date: inDays(-52), startTime: '17:00', endTime: '18:00', clientId: 900 });

  const serialized = JSON.stringify(occupancy.listRange({ resourceId, from: inDays(-52), to: inDays(-52) }));
  assert.ok(!serialized.includes('Camille'));
  assert.ok(!serialized.includes('Dupont'));
  assert.ok(!serialized.includes('Client extérieur'));
});

test('listRange: excludeReservationId drops the booking being edited, so it never blocks itself', () => {
  const { occupancy, resourceId } = seed({ sessions: GUEST_SESSION });
  assert.equal(occupancy.listRange({ resourceId, from: inDays(-52), to: inDays(-52) }).length, 1);
  assert.equal(
    occupancy.listRange({ resourceId, from: inDays(-52), to: inDays(-52), excludeReservationId: 700 }).length,
    0,
  );
});

test('listForStay: reaches one day back so a late-evening use can still be seen', () => {
  const { occupancy, resourceId } = seed({ sessions: [{ date: inDays(-53), start: '21:00', end: '22:00' }] });
  const rows = occupancy.listForStay({ resourceId, startDate: inDays(-52), endDate: inDays(-50) });
  assert.deepEqual(rows.map((r) => r.date), [inDays(-53)]);
});

test('listRange: malformed session JSON is ignored, never thrown', () => {
  const { db, occupancy, resourceId } = seed();
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (700, ?, 1, ?)')
    .run(resourceId, 'not json at all');
  assert.deepEqual(occupancy.listRange({ resourceId, from: inDays(-52), to: inDays(-52) }), []);
});

// ── The planning list (§3.5 rule 29) ───────────────────────────────────────────────────────────────

test('listForResource merges bookings and sessions, tagged, ordered, for the planning page', () => {
  const { db, model, resourceId } = seed({ sessions: GUEST_SESSION });
  db.prepare("UPDATE properties SET name = 'Aventura lodge' WHERE id = 1").run();
  model.createBooking({ resourceId, date: inDays(-52), startTime: '17:00', endTime: '18:00', clientId: 900 });

  const rows = model.listForResource({ resourceId, date: inDays(-52) });
  assert.deepEqual(rows.map((r) => [r.startTime, r.kind]), [['14:00', 'session'], ['17:00', 'booking']]);

  // Unlike the SAS picker, the OPERATOR's planning names the guest — same as the booking beside it.
  const session = rows.find((r) => r.kind === 'session');
  assert.equal(session.displayName, 'Camille Dupont');
  assert.equal(session.propertyName, 'Aventura lodge');
  assert.equal(session.reservationId, 700);
});

test('listForResource scopes sessions to the requested week', () => {
  const { model, resourceId } = seed({
    sessions: [
      { date: inDays(-52), start: '14:00', end: '15:00' },
      { date: inDays(-34), start: '14:00', end: '15:00' },
    ],
  });
  const rows = model.listForResource({ resourceId, weekStart: inDays(-57) });
  assert.deepEqual(rows.map((r) => r.date), [inDays(-52)]);
});
