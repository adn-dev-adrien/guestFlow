// specs/planning/calendar-property-parity.md rule 36 — a stay is over as soon as its departure SAS is done, whatever the clock says.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const calendarModel = require('../models/calendarModel');
const clientsModel = require('../models/clientsModel');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { stayHasEnded, todayIso } = require('../utils/localDate');
const { addDaysToIsoDate } = require('../utils/devisHelpers');
const { heldOccupancyRows } = require('../utils/heldOccupancyRows');

const TODAY = todayIso();
const day = (offset) => addDaysToIsoDate(TODAY, offset);
const FROM = day(-10);
const TO = day(30);
const MORNING = '08:30';
const DONE = `${TODAY} 07:15:00`;

test('rule 36 — a departure SAS done ends the stay before its check-out time, and even on an earlier day of the clock', () => {
  assert.equal(stayHasEnded({ endDate: TODAY, checkOutTime: '10:00', departureSasDoneAt: DONE }, TODAY, MORNING), true);
  assert.equal(stayHasEnded({ endDate: day(3), checkOutTime: '10:00', departureSasDoneAt: DONE }, TODAY, MORNING), true);
});

test('rule 36 — without a departure SAS the verdict is the clock\'s, unchanged', () => {
  const at = (endDate, checkOutTime, nowTime) => stayHasEnded({ endDate, checkOutTime, departureSasDoneAt: null }, TODAY, nowTime);
  assert.equal(at(TODAY, '10:00', MORNING), false, 'before check-out');
  assert.equal(at(TODAY, '10:00', '10:00'), true, 'at check-out');
  assert.equal(at(day(-1), '10:00', MORNING), true, 'a past day');
  assert.equal(at(day(1), '10:00', MORNING), false, 'a future day');
  assert.equal(stayHasEnded({ endDate: TODAY, checkOutTime: '10:00', departureSasDoneAt: '' }, TODAY, MORNING), false, 'an empty value is no SAS');
});

db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
db.prepare("INSERT INTO properties (id, name) VALUES (2, 'Estiva')").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
const insertStay = (id, endDate, sasDoneAt) => db.prepare(`
  INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, checkOutTime, platform, adults, finalPrice, totalPrice, departureSasDoneAt)
  VALUES (?, 'reservation', 1, 1, ?, ?, '10:00', 'Airbnb', 2, 300, 300, ?)
`).run(id, day(-3), endDate, sasDoneAt);
insertStay(20, TODAY, DONE);
insertStay(21, TODAY, null);

test('rule 36 — the calendar answers past: true for a stay whose departure SAS is done before check-out time', () => {
  const { stays } = calendarModel.listRange({ from: FROM, to: TO, today: TODAY, nowTime: MORNING });
  assert.equal(stays.find((s) => s.id === 20).past, true);
  assert.equal(stays.find((s) => s.id === 21).past, false);
});

test('rule 36 — the client\'s stays list says past for a SAS done on a stay still ahead of the clock, without leaking the column', () => {
  const future = addDaysToIsoDate(todayIso(), 5);
  insertStay(22, future, DONE);
  insertStay(23, future, null);
  const rows = clientsModel.listReservationsForClient(1);
  assert.equal(rows.find((r) => r.id === 22).past, true);
  assert.equal(rows.find((r) => r.id === 23).past, false);
  rows.forEach((r) => {
    assert.equal('departureSasDoneAt' in r, false);
    assert.equal('checkOutTime' in r, false);
  });
});

test('rule 36 — a held bar (privatization) follows its holding fiche\'s departure SAS', () => {
  const ID = 'fake-holder';
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  try {
    createContext(ID, { db: null }).stayHolds(({ propertyId }) => (propertyId === null || propertyId === 2 ? [{
      propertyId: 2, reservationId: 20, startDate: day(-3), endDate: TODAY, checkInTime: '16:00', checkOutTime: '10:00', occupied: true, label: 'Privatisation',
    }, {
      propertyId: 2, reservationId: 21, startDate: day(-3), endDate: TODAY, checkInTime: '16:00', checkOutTime: '10:00', occupied: true, label: 'Privatisation',
    }] : []));
    const { stays } = calendarModel.listRange({ from: FROM, to: TO, propertyId: 2, today: TODAY, nowTime: MORNING });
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
  const ahead = addDaysToIsoDate(todayIso(), 30);
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  try {
    createContext(ID, { db: null }).stayHolds(({ propertyId }) => (propertyId === null || propertyId === 2 ? [20, 21].map((reservationId) => ({
      propertyId: 2, reservationId, startDate: todayIso(), endDate: ahead, checkInTime: '16:00', checkOutTime: '10:00', occupied: true, label: 'Privatisation',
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
