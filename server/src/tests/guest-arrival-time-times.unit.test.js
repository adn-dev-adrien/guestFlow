// specs/guest-app/guest-app-arrival-time.md rules 5-8, 21 — the hours the server lists, the neighbour's departure, the arrival day, the guest who is late.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row, earlyLine } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { wallClockToDate } = require('../domains/reservations/utils/stayWindow');

const { earlyId } = seed();
const now = new Date();
const hours = (listing) => listing.times.map((entry) => entry.time);

test('rule 5 — included hours run from the default arrival to the latest, early ones from the threshold, every 30 minutes', () => {
  const id = stay();
  const listing = atc.times(id, now);
  assert.equal(listing.status, 200);
  assert.deepEqual([listing.defaultCheckIn, listing.latestCheckIn, listing.earlyThreshold, listing.current], ['16:00', '20:00', '10:00', '16:00']);
  assert.equal(hours(listing)[0], '10:00', 'the threshold hour is offered');
  assert.equal(hours(listing).at(-1), '20:00');
  assert.equal(hours(listing).length, 21);
  const states = Object.fromEntries(listing.times.map((entry) => [entry.time, entry.state]));
  assert.deepEqual([states['15:30'], states['16:00'], states['20:00']], ['early', 'included', 'included']);
  const threshold = listing.times.find((entry) => entry.time === '10:00');
  assert.equal(threshold.surchargeCents, 12000, 'the threshold hour costs the full night');
  assert.equal(listing.times.find((entry) => entry.time === '14:00').surchargeCents, 4000);
  assert.equal(listing.availableFrom, null);
});

test('rule 5 — no early hour when the lodging\'s early option is off; the latest arrival is the lodging\'s own setting', () => {
  const id = stay();
  db.prepare('UPDATE options SET autoEnabled = 0 WHERE id = ?').run(earlyId);
  db.prepare("UPDATE properties SET latestCheckIn = '18:30' WHERE id = 9701").run();
  const listing = atc.times(id, now);
  assert.deepEqual([hours(listing)[0], hours(listing).at(-1), listing.earlyThreshold], ['16:00', '18:30', null]);
  db.prepare('UPDATE options SET autoEnabled = 1 WHERE id = ?').run(earlyId);
  db.prepare("UPDATE properties SET latestCheckIn = '20:00' WHERE id = 9701").run();
});

test('rule 7 — the previous departure plus the cleaning removes the hours before it, and the sheet names when the lodging is free', () => {
  const id = stay();
  const { startDate } = row(id);
  db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime, checkOutTime)
    VALUES (9701, 9701, ?, ?, 'direct', 2, 100, 100, 'reservation', '16:00', '11:00')`).run(addDaysToIsoDate(startDate, -2), startDate);
  const listing = atc.times(id, now);
  assert.equal(hours(listing)[0], '14:00', '11:00 departure + 3 h cleaning');
  assert.equal(listing.availableFrom, '14:00');
  const refused = atc.apply(id, { time: '13:30', payment: 'note', now });
  assert.deepEqual([refused.status, refused.body.code], [409, 'TIME_UNAVAILABLE']);
  assert.equal(atc.apply(id, { time: '14:00', payment: 'note', now }).status, 200);
});

test('rule 7 — an hour at or before 10:00 takes the night before: listed only when that night is free', () => {
  const id = stay();
  const { startDate } = row(id);
  db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime, checkOutTime)
    VALUES (9701, 9701, ?, ?, 'direct', 2, 100, 100, 'reservation', '16:00', '07:00')`).run(addDaysToIsoDate(startDate, -3), startDate);
  assert.equal(hours(atc.times(id, now))[0], '10:30', '10:00 would take the night before, already sold');
});

test('rule 8 — on the arrival day an hour already past is not offered', () => {
  const id = stay({ startDate: todayIso(), propertyId: 9702 });
  const listing = atc.times(id, wallClockToDate(todayIso(), '12:10'));
  assert.ok(hours(listing).every((time) => time > '12:10'), JSON.stringify(hours(listing)));
  assert.equal(hours(listing)[0], '12:30');
});

test('rule 8 — the day after the arrival day nothing is offered', () => {
  const id = stay({ startDate: todayIso(), propertyId: 9703 });
  const tomorrow = new Date(Date.now() + 36 * 3600 * 1000);
  const listing = atc.times(id, tomorrow);
  assert.deepEqual([listing.times, listing.closed], [[], 'ARRIVAL_PASSED']);
});

test('rule 8 — a guest who is late (their hour has passed, arrival not validated) still gives a later hour, free; an earlier one is no longer offered', () => {
  const id = stay({ startDate: todayIso(), propertyId: 9704 });
  const evening = wallClockToDate(todayIso(), '17:10');
  const listing = atc.times(id, evening);
  const offered = listing.times.filter((entry) => !entry.current).map((entry) => entry.time);
  assert.ok(offered.length > 0 && offered.every((time) => time > '17:10'));
  assert.deepEqual(listing.times.filter((entry) => entry.current).map((entry) => entry.time), ['16:00'], 'the fiche\'s own hour stays confirmable, as the current one');
  assert.ok(listing.times.every((entry) => entry.state === 'included' && entry.surchargeCents === 0));
  const quoted = atc.quote(id, { time: '19:00', now: evening });
  assert.deepEqual([quoted.status, quoted.totalCents], [200, 0], JSON.stringify(quoted));
  const done = atc.apply(id, { time: '19:00', payment: 'none', now: evening });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(row(id).checkInTime, '19:00');
  assert.equal(earlyLine(id, earlyId), undefined);
  assert.equal(atc.apply(id, { time: '17:00', payment: 'none', now: evening }).body.code, 'TIME_UNAVAILABLE');
});
