// specs/options/option-day-evening-prices.md rules 3, 5 — the clock of an option priced by moment is the bath's: the evening switch to the minute, the weekend window edges and the public
// holidays, the window a session was sold with (not the live one), and the default clock of the only hourly resource.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { createMomentClock, momentOfSession } = require('../plugins/hourly-resources/momentClock');
const { setMomentClock, momentAt } = require('../domains/catalogue/ports/momentClockProvider');

const BATH = { id: 3, priceType: 'per_hour', hourlyEveningStart: '19:00', hourlyWeekendWindow: null };
const at = (date, time, extra = {}) => momentOfSession(BATH, { date, time, ...extra });
// 2026-11-20 is a Friday; the window of a resource with an evening switch runs from Friday 19:00 to Sunday's end, holidays included.
const FRI = '2026-11-20'; // date-literal-ok: pure function input
const SAT = '2026-11-21'; // date-literal-ok: pure function input
const MON = '2026-11-16'; // date-literal-ok: pure function input

test('the evening starts at the switch minute: 18:59 is the day, 19:00 the evening', () => {
  assert.deepEqual(at(MON, '18:59'), { band: 'day', period: 'week' });
  assert.deepEqual(at(MON, '19:00'), { band: 'evening', period: 'week' });
});

test('the weekend window edges: Friday 18:59 is the week, Friday 19:00 the weekend; Saturday is the weekend; Monday is the week', () => {
  assert.equal(at(FRI, '18:59').period, 'week');
  assert.equal(at(FRI, '19:00').period, 'weekend');
  assert.deepEqual(at(SAT, '12:30'), { band: 'day', period: 'weekend' });
  assert.equal(at(MON, '12:30').period, 'week');
});

test('a public holiday is the weekend all day, and so is the evening of its eve', () => {
  assert.equal(at('2026-11-11', '10:00').period, 'weekend', 'Armistice, a Wednesday'); // date-literal-ok: pure function input
  assert.equal(at('2026-11-10', '18:59').period, 'week'); // date-literal-ok: pure function input
  assert.equal(at('2026-11-10', '19:00').period, 'weekend'); // date-literal-ok: pure function input
});

test('rule 5 — a stored session keeps the window it was sold with, whatever the resource\'s window is now', () => {
  const sold = JSON.stringify({ startDay: 6, startTime: '00:00', endDay: 0, endTime: '24:00', holidays: false });
  assert.equal(at(FRI, '20:00').period, 'weekend');
  assert.equal(at(FRI, '20:00', { weekendWindow: sold }).period, 'week');
});

test('a resource with no evening switch has no evening band', () => {
  assert.equal(momentOfSession({ ...BATH, hourlyEveningStart: null }, { date: MON, time: '22:00' }).band, 'day');
});

test('an unreadable time is no moment', () => {
  assert.equal(at(MON, 'soir'), null);
});

test('rule 3 — the default clock is the only hourly resource; several or none: no clock', () => {
  const rows = [BATH];
  const fakeDb = () => ({
    prepare: (sql) => ({
      get: (id) => rows.find((r) => r.id === id) || null,
      all: () => rows,
      sql,
    }),
  });
  const clock = createMomentClock(fakeDb);
  assert.deepEqual(clock.momentOf({ resourceId: null, date: SAT, time: '20:00' }), { band: 'evening', period: 'weekend' });
  rows.push({ ...BATH, id: 4 });
  assert.equal(clock.momentOf({ resourceId: null, date: SAT, time: '20:00' }), null);
  assert.deepEqual(clock.momentOf({ resourceId: 4, date: SAT, time: '20:00' }), { band: 'evening', period: 'weekend' });
  rows.length = 0;
  assert.equal(clock.momentOf({ resourceId: null, date: SAT, time: '20:00' }), null);
});

test('the port answers null with no provider, a provider that is not live, a throwing or a malformed one', () => {
  setMomentClock(null);
  assert.equal(momentAt({ date: SAT, time: '20:00' }), null);
  setMomentClock({ momentOf: () => ({ band: 'evening', period: 'weekend' }) }, { isLive: () => false });
  assert.equal(momentAt({ date: SAT, time: '20:00' }), null);
  setMomentClock({ momentOf: () => { throw new Error('boom'); } });
  assert.equal(momentAt({ date: SAT, time: '20:00' }), null);
  setMomentClock({ momentOf: () => ({ band: 'noon', period: 'weekend' }) });
  assert.equal(momentAt({ date: SAT, time: '20:00' }), null);
  setMomentClock({ momentOf: () => ({ band: 'evening', period: 'weekend' }) });
  assert.deepEqual(momentAt({ date: SAT, time: '20:00' }), { band: 'evening', period: 'weekend' });
  setMomentClock(null);
});

test('rule 3 — a switch at or before the opening is no evening, as for the session itself', () => {
  assert.equal(momentOfSession({ ...BATH, openTime: '19:00', closeTime: '23:00' }, { date: MON, time: '20:00' }).band, 'day');
  assert.equal(momentOfSession({ ...BATH, openTime: '10:00', closeTime: '19:00' }, { date: MON, time: '19:00' }).band, 'day');
  assert.equal(momentOfSession({ ...BATH, openTime: '10:00', closeTime: '23:00' }, { date: MON, time: '19:00' }).band, 'evening');
});
