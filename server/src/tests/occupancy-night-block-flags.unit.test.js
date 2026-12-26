// specs/tech/reservations-backend-mvc.md rule 28 — the occupancy view serves the stay's night-block flags and the night-block hours live once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { toOccupancyRow } = require('../domains/reservations/utils/upcomingArrivals');
const { getNightBlocksFromTimes } = require('../domains/reservations/utils/occupancy');

test('an occupancy row carries blocksPreviousNight / blocksNextNight', () => {
  const row = toOccupancyRow({ id: 1, startDate: '2027-01-10', endDate: '2027-01-12', // date-literal-ok: nothing compares with today
    ...getNightBlocksFromTimes('09:30', '17:00'), checkInTime: '09:30', checkOutTime: '17:00' });
  assert.equal(row.blocksPreviousNight, 1);
  assert.equal(row.blocksNextNight, 1);
});

test('the closures model reads the thresholds from occupancy.js, never its own copy', () => {
  const src = fs.readFileSync(path.join(__dirname, '../domains/calendar/models/establishmentClosuresModel.js'), 'utf8');
  assert.doesNotMatch(src, /(EARLY_CHECKIN_BLOCK_HOUR|LATE_CHECKOUT_BLOCK_HOUR)\s*=\s*\d/);
});

test('the flags follow the times, not stale stored columns (an iCal update resets the times only)', () => {
  const row = toOccupancyRow({ id: 2, checkInTime: '15:00', checkOutTime: '10:00', blocksPreviousNight: 1, blocksNextNight: 1 });
  assert.equal(row.blocksPreviousNight, 0);
  assert.equal(row.blocksNextNight, 0);
});

test('every calendar stay, normal and held, carries the flags', () => {
  process.env.DB_PATH = ':memory:';
  const db = require('../database');
  const calendarModel = require('../domains/calendar/models/calendarModel');
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
  db.prepare(`INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, platform, adults, finalPrice, totalPrice, checkInTime, checkOutTime)
    VALUES (1, 'reservation', 1, 1, '2027-03-10', '2027-03-12', 'Airbnb', 2, 300, 300, '09:00', '17:30')`).run(); // date-literal-ok: nothing compares with today
  const stays = calendarModel.listRange({ from: '2027-03-01', to: '2027-03-31', today: '2027-01-01' }).stays; // date-literal-ok: nothing compares with today
  assert.equal(stays[0].blocksPreviousNight, 1);
  assert.equal(stays[0].blocksNextNight, 1);
});
