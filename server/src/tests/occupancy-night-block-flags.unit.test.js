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
