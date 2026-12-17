// specs/reservations/domain-privatization.md rule 11 (SDK 2.41.0) — a hold that closes a resource to everybody but one stay lets that stay through:
// the guest app, the fiche and the SAS ask with `forReservationId`; every other consumer still sees the slot taken.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['hourly-resources'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const occupancyModel = require('../occupancyModel');
  const { todayIso } = require('../../../shared/localDate');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

  const ID = 'fake-event-holder';
  const DAY = addDaysToIsoDate(todayIso(), 20);
  const hold = (exemptReservationId) => ({
    date: DAY, start: '00:00', end: '23:59', reservationId: null, label: 'Privatisation', exemptReservationId,
  });

  function setup(exempt) {
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    createContext(ID, { db: null }).resourceHolds(() => [hold(exempt)]);
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, resourceId INTEGER, reservationId INTEGER, date TEXT, startTime TEXT, endTime TEXT);
      CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER, sessions TEXT);
      CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT);
      CREATE TABLE resource_booking_holds (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT, resourceId INTEGER, date TEXT, startTime TEXT, endTime TEXT, expiresAt TEXT, reservationId INTEGER, releasedAt TEXT, createdAt TEXT);`);
    shimReadViews(db);
    return occupancyModel.create(db);
  }

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 11 — the event\'s own stay sees the resource free, every other stay and the outside see it taken', () => {
    const occupancy = setup(700);
    const range = { resourceId: 1, from: DAY, to: DAY };
    assert.equal(occupancy.listRange(range).length, 1, 'outside bookings, the site and other stays: taken');
    assert.equal(occupancy.listRange({ ...range, forReservationId: 701 }).length, 1, 'another stay: taken');
    assert.equal(occupancy.listRange({ ...range, forReservationId: 700 }).length, 0, 'the event: free');
    assert.equal(occupancy.listForStay({ resourceId: 1, startDate: DAY, endDate: DAY, forReservationId: 700 }).length, 0);
    assert.equal(occupancy.countConflicts({ resourceId: 1, date: DAY, startTime: '10:00', endTime: '11:00' }), 1);
    assert.equal(occupancy.countConflicts({ resourceId: 1, date: DAY, startTime: '10:00', endTime: '11:00', forReservationId: 700 }), 0);
  });

  test('a hold with no exemption blocks every stay, as before', () => {
    const occupancy = setup(null);
    assert.equal(occupancy.listRange({ resourceId: 1, from: DAY, to: DAY, forReservationId: 700 }).length, 1);
  });
}
