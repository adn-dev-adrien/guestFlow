// specs/planning/calendar-property-parity.md rule 36 — a stay is over once its departure SAS is done, whatever the clock says;
// without one, two days after its departure day. The check-out time plays no part.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const calendarModel = require('../domains/calendar/models/calendarModel');
const clientsModel = require('../domains/clients/models/clientsModel');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { stayHasEnded, todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { heldOccupancyRows } = require('../domains/reservations/utils/heldOccupancyRows');

const TODAY = todayIso();
const day = (offset) => addDaysToIsoDate(TODAY, offset);
const FROM = day(-10);
const TO = day(30);
const DONE = `${TODAY} 07:15:00`;

test('rule 36 — a departure SAS done ends the stay at any hour, even with a departure day still ahead', () => {
  assert.equal(stayHasEnded({ endDate: TODAY, departureSasDoneAt: DONE }, TODAY), true);
  assert.equal(stayHasEnded({ endDate: day(3), departureSasDoneAt: DONE }, TODAY), true);
});

test('rule 36 — without a departure SAS the stay is over two days after its departure day, not before', () => {
  const at = (endDate, departureSasDoneAt = null) => stayHasEnded({ endDate, departureSasDoneAt }, TODAY);
  assert.equal(at(day(1)), false, 'a future day');
  assert.equal(at(TODAY), false, 'leaving today');
  assert.equal(at(day(-1)), false, 'left yesterday');
  assert.equal(at(day(-2)), true, 'left two days ago');
  assert.equal(at(day(-9)), true, 'left long ago');
  assert.equal(at(TODAY, ''), false, 'an empty value is no SAS');
  assert.equal(stayHasEnded({ endDate: '', departureSasDoneAt: null }, TODAY), false, 'no departure day');
});

test('rule 36 — the check-out time is ignored', () => {
  assert.equal(stayHasEnded({ endDate: TODAY, checkOutTime: '00:00', departureSasDoneAt: null }, TODAY), false);
  assert.equal(stayHasEnded({ endDate: day(-1), checkOutTime: '23:59', departureSasDoneAt: null }, TODAY), false);
});

db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
db.prepare("INSERT INTO properties (id, name) VALUES (2, 'Estiva')").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
const insertStay = (id, endDate, sasDoneAt) => db.prepare(`
  INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, checkOutTime, platform, adults, finalPrice, totalPrice, departureSasDoneAt)
  VALUES (?, 'reservation', 1, 1, ?, ?, '10:00', 'Airbnb', 2, 300, 300, ?)
`).run(id, day(-6), endDate, sasDoneAt);
insertStay(20, TODAY, DONE);
insertStay(21, TODAY, null);
insertStay(24, day(-1), null);
insertStay(25, day(-2), null);

test('rule 36 — the calendar answers past: true for a SAS done today, false for the same stay without one until day + 2', () => {
  const { stays } = calendarModel.listRange({ from: FROM, to: TO, today: TODAY });
  const past = (id) => stays.find((s) => s.id === id).past;
  assert.equal(past(20), true);
  assert.equal(past(21), false);
  assert.equal(past(24), false);
  assert.equal(past(25), true);
});

test('rule 36 — the client\'s stays list says past by the same rule, without leaking the columns', () => {
  const future = day(5);
  insertStay(22, future, DONE);
  insertStay(23, future, null);
  const rows = clientsModel.listReservationsForClient(1);
  const past = (id) => rows.find((r) => r.id === id).past;
  assert.equal(past(22), true);
  assert.equal(past(23), false);
  assert.equal(past(21), false);
  assert.equal(past(25), true);
  rows.forEach((r) => {
    assert.equal('departureSasDoneAt' in r, false);
    assert.equal('checkOutTime' in r, false);
  });
});

test('rule 36 — a held bar (privatization) follows its holding fiche\'s departure SAS', () => {
  const ID = 'fake-holder';
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  try {
    createContext(ID, { db: null }).stayHolds(({ propertyId }) => (propertyId === null || propertyId === 2 ? [20, 21].map((reservationId) => ({
      propertyId: 2, reservationId, startDate: day(-3), endDate: TODAY, checkInTime: '16:00', checkOutTime: '10:00', occupied: true, label: 'Privatisation',
    })) : []));
    const { stays } = calendarModel.listRange({ from: FROM, to: TO, propertyId: 2, today: TODAY });
    const held = stays.filter((s) => s.held);
    assert.equal(held.find((s) => s.id === 20).past, true);
    assert.equal(held.find((s) => s.id === 21).past, false);
  } finally {
    registry.discard(ID);
    registry.reset();
  }
});

test('rule 36 — the fiche\'s mini planning (occupancy view) tints a held stay once its fiche\'s departure SAS is done, without leaking the column', () => {
  const ID = 'fake-holder-occupancy';
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  try {
    createContext(ID, { db: null }).stayHolds(({ propertyId }) => (propertyId === null || propertyId === 2 ? [20, 21].map((reservationId) => ({
      propertyId: 2, reservationId, startDate: TODAY, endDate: day(30), checkInTime: '16:00', checkOutTime: '10:00', occupied: true, label: 'Privatisation',
    })) : []));
    const rows = heldOccupancyRows(db, { propertyId: 2 });
    assert.equal(rows.find((r) => r.id === 20).past, true);
    assert.equal(rows.find((r) => r.id === 21).past, false);
    rows.forEach((r) => assert.equal('departureSasDoneAt' in r, false));
  } finally {
    registry.discard(ID);
    registry.reset();
  }
});
