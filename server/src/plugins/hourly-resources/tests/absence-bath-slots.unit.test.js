// specs/pricing/hourly-absences.md rules 5-6 and every edge case of §3, warm and cold: heat-up 5 h, absence 18:00-23:00.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { buildDays, validateBlock, toAbsMinutes } = require('../availability');

const DAY = '2026-12-25'; // date-literal-ok: pure functions, no clock
const NEXT = '2026-12-26'; // date-literal-ok: pure functions, no clock
const resource = (over = {}) => ({
  slotDuration: 60, minimumUsageMinutes: 60, openTime: '00:00', closeTime: '24:00', heatUpMinutes: 300, heatRetentionMinutes: 0, ...over,
});
const absences = [{ startAt: `${DAY}T18:00`, endAt: `${DAY}T23:00` }];
const NOT_BEFORE = toAbsMinutes('2026-12-20', '00:00'); // date-literal-ok: pure functions, no clock

const ask = (date, start, end, over = {}) => validateBlock({
  resource: resource(over.resource), block: { date, start, end }, notBefore: NOT_BEFORE, absences, ...over.args,
});

test('edge: 14:00-16:00 cold is offered — lit at 09:00, over before the absence', () => {
  assert.equal(ask(DAY, '14:00', '16:00').ok, true);
});

test('edge: 17:00-19:00 is refused (rule 5), and so is a session overlapping by its end only', () => {
  assert.deepEqual(ask(DAY, '17:00', '19:00'), { ok: false, reason: 'absent' });
  assert.deepEqual(ask(DAY, '22:00', '24:00'), { ok: false, reason: 'absent' });
});

test('edge: 23:00-24:00 cold is refused — lit at 18:00 (rule 6)', () => {
  assert.deepEqual(ask(DAY, '23:00', '24:00'), { ok: false, reason: 'absent' });
});

test('edge: the next day 03:00 cold is refused (lit at 22:00), 04:00 is not (lit at 23:00)', () => {
  assert.deepEqual(ask(NEXT, '03:00', '04:00'), { ok: false, reason: 'absent' });
  assert.equal(ask(NEXT, '04:00', '05:00').ok, true);
});

test('edge: absence 18:00-20:00, session 22:00 cold is offered — lit at 17:00, before leaving', () => {
  const short = [{ startAt: `${DAY}T18:00`, endAt: `${DAY}T20:00` }];
  assert.equal(ask(DAY, '22:00', '23:00', { args: { absences: short } }).ok, true);
});

test('a session ending at the absence start is offered, and one starting at its end too when it needs no ignition inside it', () => {
  assert.equal(ask(DAY, '17:00', '18:00').ok, true);
  assert.equal(ask(DAY, '23:00', '24:00', { resource: { heatUpMinutes: 0 } }).ok, true);
});

test('rule 6 — a warm bath needs no ignition: only the overlap refuses it', () => {
  const retention = { heatRetentionMinutes: 600 };
  const occupancy = [{ date: DAY, start: '16:00', end: '17:00' }];
  assert.equal(ask(DAY, '23:00', '24:00', { resource: retention, args: { occupancy } }).ok, true, 'warm: no ignition in the absence');
  assert.deepEqual(ask(DAY, '19:00', '20:00', { resource: retention, args: { occupancy } }), { ok: false, reason: 'absent' }, 'warm, still overlapping');
});

test('a resource already heating for the moved session is judged on the overlap alone', () => {
  assert.equal(ask(DAY, '23:00', '24:00', { args: { ignitionAsked: false } }).ok, true);
  assert.deepEqual(ask(DAY, '22:00', '23:00', { args: { ignitionAsked: false } }), { ok: false, reason: 'absent' });
});

test('a session’s own hold is never refused by an absence', () => {
  assert.equal(ask(DAY, '19:00', '20:00', { args: { heldStart: true } }).ok, true);
});

test('a real reason is not hidden, and an absent slot is never free', () => {
  const occupancy = [{ date: DAY, start: '19:00', end: '20:00' }];
  assert.equal(ask(DAY, '19:00', '20:00', { args: { occupancy } }).reason, 'taken');
  assert.equal(ask(DAY, '19:00', '20:00', { args: { notBefore: toAbsMinutes(NEXT, '00:00') } }).reason, 'past');
  const [day] = buildDays({
    resource: resource({ heatUpMinutes: 0 }), stayDates: [DAY], notBefore: NOT_BEFORE, absences,
  });
  const state = (start) => day.slots.find((slot) => slot.start === start).state;
  assert.equal(state('17:00'), 'free');
  assert.equal(state('18:00'), 'absent');
  assert.equal(state('22:00'), 'absent');
  assert.equal(state('23:00'), 'free');
});

test('an absence over midnight and several days is one span', () => {
  const long = [{ startAt: `${DAY}T22:00`, endAt: '2026-12-28T09:00' }]; // date-literal-ok: pure functions, no clock
  const cold = { heatUpMinutes: 120 };
  assert.equal(ask(NEXT, '12:00', '13:00', { resource: cold, args: { absences: long } }).reason, 'absent');
  assert.equal(ask('2026-12-28', '10:00', '11:00', { resource: cold, args: { absences: long } }).reason, 'absent'); // date-literal-ok: lit at 08:00
  assert.equal(ask('2026-12-28', '11:00', '12:00', { resource: cold, args: { absences: long } }).ok, true); // date-literal-ok: lit at 09:00
});
